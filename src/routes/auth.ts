import crypto from 'crypto';
import { Router } from 'express';
import { and, count, desc, eq, gt, isNull } from 'drizzle-orm';
import { getApp, getApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { db } from '../db/index.ts';
import {
  directMessages,
  notifications,
  passwordResetTokens,
  platformSettings,
  subscriptions,
  supportTickets,
  users,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import {
  clearSessionCookie,
  createSession,
  hashPassword,
  hashToken,
  parseCookies,
  recordAdminAudit,
  revokeSessionByToken,
  revokeUserSessions,
  sanitizeUser,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  verifyPassword,
} from '../lib/local-auth.ts';
import { passesCsrfCheck, requireAuth, type AuthRequest } from '../middleware/auth.ts';

function getFirebaseAdminAuthInstance() {
  const projectId = firebaseConfig?.projectId;
  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not configured.');
  }
  const adminApp = getApps().length
    ? getApp()
    : initializeAdminApp({ projectId });
  return getAdminAuth(adminApp);
}

const router = Router();
const ADMIN_EMAILS = new Set(
  ['genosayt@gmail.com', process.env['ADMIN_EMAIL'] || '']
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

function makeSafeUsername(email: string, displayName: string): string {
  const baseSource = displayName || email.split('@')[0] || 'creator';
  const slug = baseSource
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${slug || 'creator'}_${suffix}`;
}

async function getSetting(key: string, fallback: string): Promise<string> {
  const rows = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return rows[0]?.value ?? fallback;
}

// Get current signed-in user + counts
router.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const user = req.dbUser!;

    const [[subCount], [followingCount], [unreadNotif], [unreadMsgs]] = await Promise.all([
      db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.creatorId, user.id)),
      db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.subscriberId, user.id)),
      db
        .select({ total: count() })
        .from(notifications)
        .where(and(eq(notifications.userId, user.id), eq(notifications.isRead, false))),
      db
        .select({ total: count() })
        .from(directMessages)
        .where(and(eq(directMessages.recipientId, user.id), eq(directMessages.isRead, false))),
    ]);

    res.json({
      user: {
        ...sanitizeUser(user),
        followersCount: Number(subCount?.total ?? 0),
        followingCount: Number(followingCount?.total ?? 0),
        unreadNotifications: Number(unreadNotif?.total ?? 0),
        unreadMessages: Number(unreadMsgs?.total ?? 0),
      },
    });
  } catch (error) {
    console.error('Failed to fetch user profile:', error);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

// Verify Firebase Auth ID token (Google Sign-In or Email/Password) and establish VIBER session
router.post('/auth/firebase-session', async (req, res) => {
  try {
    await ensureSeeded();

    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const body = req.body as {
      idToken?: string;
      displayName?: string;
      username?: string;
      accountType?: string;
      password?: string;
    };
    const idToken =
      bearerToken || (typeof body.idToken === 'string' ? body.idToken.trim() : '');

    if (!idToken) {
      res.status(401).json({ error: 'Firebase ID token is required.' });
      return;
    }

    let decoded;
    try {
      const adminAuth = getFirebaseAdminAuthInstance();
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch (verifyErr) {
      console.error('Firebase ID token verification failed:', verifyErr);
      res.status(401).json({ error: 'Invalid or expired Firebase authentication token.' });
      return;
    }

    const email = (decoded.email || '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Firebase account does not include an email address.' });
      return;
    }

    const firebaseUid = decoded.uid;
    const isAdminEmail = ADMIN_EMAILS.has(email);
    const decodedName =
      typeof decoded.name === 'string' && decoded.name.trim()
        ? decoded.name.trim().slice(0, 80)
        : '';
    const requestedDisplayName =
      typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 80)
        : decodedName || email.split('@')[0] || 'Creator';
    const accountType =
      body.accountType === 'artist' ||
      body.accountType === 'creator' ||
      body.accountType === 'listener'
        ? body.accountType
        : 'creator';
    const pictureUrl =
      typeof decoded.picture === 'string' && decoded.picture.startsWith('https://')
        ? decoded.picture.slice(0, 500)
        : '';

    let [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.uid, firebaseUid))
      .limit(1);

    if (!existingUser) {
      [existingUser] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
    }

    let activeUser = existingUser;

    if (activeUser) {
      if (activeUser.isSuspended) {
        res.status(403).json({ error: 'This account has been suspended by an administrator.' });
        return;
      }

      const updateFields: Partial<typeof users.$inferInsert> = {
        lastLoginAt: new Date(),
        emailVerified: Boolean(activeUser.emailVerified || decoded.email_verified),
      };

      if (
        !activeUser.uid ||
        activeUser.uid.startsWith('viber_') ||
        activeUser.uid.startsWith('local_') ||
        activeUser.uid.startsWith('admin_')
      ) {
        updateFields.uid = firebaseUid;
      }
      if (!activeUser.avatarUrl && pictureUrl) {
        updateFields.avatarUrl = pictureUrl;
      }
      if (isAdminEmail && (activeUser.role !== 'admin' || !activeUser.isVerified)) {
        updateFields.role = 'admin';
        updateFields.isVerified = true;
      }

      const [updated] = await db
        .update(users)
        .set(updateFields)
        .where(eq(users.id, activeUser.id))
        .returning();
      activeUser = updated;
    } else {
      const allowRegs = (await getSetting('allow_new_registrations', 'true')) !== 'false';
      const [totalUsersRow] = await db.select({ total: count() }).from(users);
      const totalUsers = Number(totalUsersRow?.total ?? 0);
      if (!allowRegs && totalUsers > 0 && !isAdminEmail) {
        res.status(403).json({
          error: 'New user registrations are currently paused by a platform administrator.',
        });
        return;
      }

      const requestedUsername =
        typeof body.username === 'string' && body.username.trim()
          ? body.username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 28)
          : '';
      let username = requestedUsername || makeSafeUsername(email, requestedDisplayName);
      const [usernameCheck] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, username))
        .limit(1);
      if (usernameCheck) {
        username = makeSafeUsername(email, requestedDisplayName);
      }

      const passwordHash =
        typeof body.password === 'string' && body.password.length >= 8
          ? await hashPassword(body.password)
          : '';

      const grantAdmin = isAdminEmail || totalUsers === 0;
      const [created] = await db
        .insert(users)
        .values({
          uid: firebaseUid,
          email,
          passwordHash,
          emailVerified: Boolean(decoded.email_verified),
          username,
          displayName: requestedDisplayName,
          avatarUrl: pictureUrl,
          accountType,
          role: grantAdmin ? 'admin' : 'user',
          isVerified: grantAdmin,
          lastLoginAt: new Date(),
        })
        .returning();
      activeUser = created;

      await db.insert(notifications).values({
        userId: created.id,
        type: 'system',
        title: 'Welcome to VIBER',
        message:
          'Your Firebase-connected VIBER account is active. Start uploading videos, music, and customizing your studio.',
        linkRoute: 'settings',
      });
    }

    const [[subCount], [followingCount], [unreadNotif], [unreadMsgs]] = await Promise.all([
      db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.creatorId, activeUser.id)),
      db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.subscriberId, activeUser.id)),
      db
        .select({ total: count() })
        .from(notifications)
        .where(and(eq(notifications.userId, activeUser.id), eq(notifications.isRead, false))),
      db
        .select({ total: count() })
        .from(directMessages)
        .where(and(eq(directMessages.recipientId, activeUser.id), eq(directMessages.isRead, false))),
    ]);

    const rawToken = await createSession(activeUser.id, String(req.headers['user-agent'] || ''));
    setSessionCookie(req, res, rawToken);

    res.json({
      user: {
        ...sanitizeUser(activeUser),
        followersCount: Number(subCount?.total ?? 0),
        followingCount: Number(followingCount?.total ?? 0),
        unreadNotifications: Number(unreadNotif?.total ?? 0),
        unreadMessages: Number(unreadMsgs?.total ?? 0),
      },
    });
  } catch (error) {
    console.error('Firebase session exchange failed:', error);
    res.status(500).json({ error: 'Failed to authenticate Firebase session.' });
  }
});

// Register new local user account
router.post('/auth/register', async (req, res) => {
  try {
    await ensureSeeded();

    const body = req.body as {
      email?: string;
      password?: string;
      displayName?: string;
      username?: string;
      accountType?: string;
    };

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const displayName =
      typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : '';
    const accountType =
      body.accountType === 'artist' ||
      body.accountType === 'creator' ||
      body.accountType === 'listener'
        ? body.accountType
        : 'creator';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (!displayName) {
      res.status(400).json({ error: 'Artist or creator display name is required.' });
      return;
    }

    const allowRegs = (await getSetting('allow_new_registrations', 'true')) !== 'false';
    const [existingByEmail] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existingByEmail) {
      if (!existingByEmail.passwordHash) {
        res.status(409).json({
          needsPasswordSetup: true,
          error:
            'This account already exists without a local password. Use "Set Initial Password" to claim it.',
        });
        return;
      }
      res.status(409).json({ error: 'An account with that email already exists.' });
      return;
    }

    const [totalUsersRow] = await db.select({ total: count() }).from(users);
    const totalUsers = Number(totalUsersRow?.total ?? 0);
    if (!allowRegs && totalUsers > 0) {
      res.status(403).json({
        error: 'New user registrations are currently paused by a platform administrator.',
      });
      return;
    }

    const requestedUsername =
      typeof body.username === 'string' && body.username.trim()
        ? body.username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 28)
        : '';

    let username = requestedUsername || makeSafeUsername(email, displayName);
    const [usernameCheck] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    if (usernameCheck) {
      if (requestedUsername) {
        res.status(409).json({ error: 'That @username handle is already taken.' });
        return;
      }
      username = makeSafeUsername(email, displayName);
    }

    const passwordHash = await hashPassword(password);
    const uid = `viber_${crypto.randomBytes(12).toString('hex')}`;
    const isAdminEmail = ADMIN_EMAILS.has(email) || totalUsers === 0;

    const [created] = await db
      .insert(users)
      .values({
        uid,
        email,
        passwordHash,
        emailVerified: true,
        username,
        displayName,
        accountType,
        role: isAdminEmail ? 'admin' : 'user',
        isVerified: isAdminEmail,
        lastLoginAt: new Date(),
      })
      .returning();

    await db.insert(notifications).values({
      userId: created.id,
      type: 'system',
      title: 'Welcome to VIBER',
      message: 'Your local account is active. Customize your profile, upload tracks/videos, or explore creators.',
      linkRoute: 'settings',
    });

    const rawToken = await createSession(created.id, String(req.headers['user-agent'] || ''));
    setSessionCookie(req, res, rawToken);

    res.status(201).json({
      user: {
        ...sanitizeUser(created),
        followersCount: 0,
        followingCount: 0,
        unreadNotifications: 1,
        unreadMessages: 0,
      },
    });
  } catch (error) {
    console.error('Registration failed:', error);
    res.status(500).json({ error: 'Failed to create account.' });
  }
});

// Sign in with email and password
router.post('/auth/login', async (req, res) => {
  try {
    await ensureSeeded();
    const body = req.body as { email?: string; password?: string };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (user.isSuspended) {
      res.status(403).json({ error: 'This account has been suspended by an administrator.' });
      return;
    }

    if (!user.passwordHash) {
      res.status(409).json({
        needsPasswordSetup: true,
        error:
          'This migrated account does not have a local password yet. Choose "Set Initial Password" to configure your password.',
      });
      return;
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const [updated] = await db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();

    const rawToken = await createSession(updated.id, String(req.headers['user-agent'] || ''));
    setSessionCookie(req, res, rawToken);

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Login failed:', error);
    res.status(500).json({ error: 'Failed to sign in.' });
  }
});

// One-time local password setup for migrated passwordless accounts (locked once passwordHash is set)
router.post('/auth/claim-admin', async (req, res) => {
  try {
    await ensureSeeded();
    const body = req.body as {
      email?: string;
      password?: string;
      passcode?: string;
    };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || password.length < 8) {
      res.status(400).json({
        error: 'Valid email and a password of at least 8 characters are required.',
      });
      return;
    }

    const configuredPasscode = process.env['ADMIN_PASSCODE']?.trim();
    if (configuredPasscode && body.passcode !== configuredPasscode) {
      res.status(403).json({ error: 'Invalid administrator setup passcode.' });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user || user.passwordHash !== '') {
      res.status(403).json({
        error: 'Initial password setup is only available for unclaimed passwordless accounts.',
      });
      return;
    }

    const passwordHash = await hashPassword(password);
    const [updated] = await db
      .update(users)
      .set({
        passwordHash,
        emailVerified: true,
        lastLoginAt: new Date(),
      })
      .where(and(eq(users.id, user.id), eq(users.passwordHash, '')))
      .returning();

    if (!updated) {
      res.status(409).json({ error: 'Account was already claimed.' });
      return;
    }

    await recordAdminAudit({
      adminUserId: updated.id,
      action: 'claim_local_password',
      targetType: 'user',
      targetId: updated.id,
      summary: `Set initial local password for ${updated.email}`,
      ipAddress: String(req.ip || ''),
    });

    const rawToken = await createSession(updated.id, String(req.headers['user-agent'] || ''));
    setSessionCookie(req, res, rawToken);

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Claim local account failed:', error);
    res.status(500).json({ error: 'Failed to set initial password.' });
  }
});

// Sign out & revoke session
router.post('/auth/logout', async (req: AuthRequest, res) => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';

    if (!bearerToken && cookieToken && !passesCsrfCheck(req)) {
      res.status(403).json({ error: 'Cross-site request validation failed.' });
      return;
    }

    const rawToken = bearerToken || cookieToken;
    if (rawToken) {
      await revokeSessionByToken(rawToken);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout error:', error);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }
});

// Change password while signed in
router.post('/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const body = req.body as { currentPassword?: string; newPassword?: string };
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    if (user.passwordHash) {
      const valid = await verifyPassword(currentPassword, user.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
    }

    const newHash = await hashPassword(newPassword);
    await db
      .update(users)
      .set({ passwordHash: newHash })
      .where(eq(users.id, user.id));

    await revokeUserSessions(user.id);
    const rawToken = await createSession(user.id, String(req.headers['user-agent'] || ''));
    setSessionCookie(req, res, rawToken);

    res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (error) {
    console.error('Change password failed:', error);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

// Verify email status locally
router.post('/auth/verify-email', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const [updated] = await db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.id, user.id))
      .returning();
    res.json({ ok: true, user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Email verification failed:', error);
    res.status(500).json({ error: 'Failed to verify email.' });
  }
});

// Forgot password: logs secure reset request & creates support alert without leaking tokens
router.post('/auth/forgot-password', async (req, res) => {
  try {
    await ensureSeeded();
    const body = req.body as { email?: string };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ error: 'Email address is required.' });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (user) {
      const rawResetToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = hashToken(rawResetToken);
      await db.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      });

      await db.insert(supportTickets).values({
        userId: user.id,
        userEmail: user.email,
        subject: `Password reset request (${user.email})`,
        description: `User requested a local password reset from the Sign In dialog.`,
        category: 'Accounts',
        priority: 'normal',
        status: 'open',
        createdByAi: false,
      });

      const admins = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, 'admin'));
      if (admins.length > 0) {
        await db.insert(notifications).values(
          admins.map((a) => ({
            userId: a.id,
            actorId: user.id,
            type: 'system',
            title: 'Password Reset Requested',
            message: `${user.email} requested a local password reset.`,
            linkRoute: 'admin',
          })),
        );
      }
    }

    res.json({
      ok: true,
      message:
        'If an account matches that email, a password reset request has been recorded for administrator verification.',
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Could not process password reset request.' });
  }
});

// Complete password reset using a valid reset token
router.post('/auth/reset-password', async (req, res) => {
  try {
    const body = req.body as { token?: string; newPassword?: string };
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!token || newPassword.length < 8) {
      res.status(400).json({
        error: 'Valid reset token and new password (8+ characters) are required.',
      });
      return;
    }

    const tokenHash = hashToken(token);
    const now = new Date();
    const [row] = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, now),
        ),
      )
      .orderBy(desc(passwordResetTokens.createdAt))
      .limit(1);

    if (!row) {
      res.status(400).json({ error: 'Invalid or expired reset token.' });
      return;
    }

    const passwordHash = await hashPassword(newPassword);
    await db
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, row.userId));
    await db
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(eq(passwordResetTokens.id, row.id));
    await revokeUserSessions(row.userId);

    res.json({ ok: true, message: 'Password reset complete. You can now sign in.' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

export default router;
