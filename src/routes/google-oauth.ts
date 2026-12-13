import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { count, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { notifications, platformSettings, users } from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import {
  createSession,
  isRequestHttps,
  parseCookies,
  setSessionCookie,
} from '../lib/local-auth.ts';

const router = Router();

const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_SCOPE = 'openid email profile';
const GOOGLE_FETCH_TIMEOUT_MS = 10_000;
const STATE_COOKIE_NAME = 'google_oauth_state_nonce';
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const ADMIN_EMAILS = new Set(
  ['genosayt@gmail.com', process.env['ADMIN_EMAIL'] || '']
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

interface PendingGoogleState {
  nonceHash: string;
  codeVerifier: string;
  returnTo: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __googleOAuthPendingStates?: Map<string, PendingGoogleState>;
};

const pendingStates = (globalStore.__googleOAuthPendingStates ??= new Map());

function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getGoogleRedirectUri(): string {
  return `${getAppUrl()}/auth/google/callback`;
}

function sanitizeReturnTo(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 200 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\')
  ) {
    return '/';
  }
  return trimmed;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mapFriendlyOAuthError(rawError: string | undefined): string {
  const code = (rawError || '').trim().toLowerCase();
  if (code === 'access_denied') {
    return 'Google sign-in was cancelled.';
  }
  if (code === 'redirect_uri_mismatch') {
    return `Redirect URI mismatch. Add ${getGoogleRedirectUri()} to your Google Cloud OAuth client.`;
  }
  if (code === 'invalid_client' || code === 'unauthorized_client') {
    return 'Google OAuth client credentials appear invalid. Check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Settings > Secrets.';
  }
  if (code === 'invalid_grant') {
    return 'Your Google sign-in code expired or was already used. Please try again.';
  }
  if (code === 'temporarily_unavailable' || code === 'server_error') {
    return 'Google authentication is temporarily unavailable. Please try again shortly.';
  }
  return rawError && rawError.length <= 160 && !/[<>]/.test(rawError)
    ? rawError
    : 'Google sign-in could not be completed. Please try again.';
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

function createOAuthState(
  codeVerifier: string,
  returnTo: string,
): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    returnTo,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { valid: boolean; codeVerifier?: string; returnTo: string } {
  if (!incomingState || !cookieNonce) return { valid: false, returnTo: '/' };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false, returnTo: '/' };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false, returnTo: entry.returnTo || '/' };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return { valid: false, returnTo: '/' };
  }
  return {
    valid: true,
    codeVerifier: entry.codeVerifier,
    returnTo: sanitizeReturnTo(entry.returnTo),
  };
}

function setStateCookie(req: Request, res: Response, nonce: string): void {
  const https = isRequestHttps(req);
  const flags = [
    `${STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}`,
    'Path=/auth/google/callback',
    'HttpOnly',
    'Max-Age=600',
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (https) flags.push('Secure');
  res.append('Set-Cookie', flags.join('; '));
}

function clearStateCookie(req: Request, res: Response): void {
  const https = isRequestHttps(req);
  const flags = [
    `${STATE_COOKIE_NAME}=`,
    'Path=/auth/google/callback',
    'HttpOnly',
    'Max-Age=0',
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (https) flags.push('Secure');
  res.append('Set-Cookie', flags.join('; '));
}

function buildFallbackRedirectUrl(
  returnTo: string,
  success: boolean,
  errorMessage?: string,
): string {
  const safePath = sanitizeReturnTo(returnTo);
  if (success) return safePath;
  const separator = safePath.includes('?') ? '&' : '?';
  return `${safePath}${separator}google_auth_error=${encodeURIComponent(
    errorMessage || 'Google authentication failed.',
  )}`;
}

function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
  returnTo = '/',
): string {
  const safeReturnTo = sanitizeReturnTo(returnTo);
  const friendlyError = success ? undefined : mapFriendlyOAuthError(errorMessage);
  const fallbackTarget = buildFallbackRedirectUrl(safeReturnTo, success, friendlyError);
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: friendlyError };

  const safeMsgJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeRedirectJson = JSON.stringify(fallbackTarget).replace(/</g, '\\u003c');
  const heading = success ? 'Sign-In Complete' : 'Google Sign-In Error';
  const statusText = success
    ? 'Google sign-in successful. Returning you to VIBER...'
    : escapeHtml(friendlyError || 'Google sign-in could not be completed.');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>VIBER Google Sign-In</title>
  </head>
  <body style="font-family: system-ui, -apple-system, sans-serif; background: #09090c; color: #f4f4f5; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center;">
    <main style="max-width: 380px; width: 100%; background: #111115; border: 1px solid rgba(255,255,255,0.12); border-radius: 14px; padding: 28px;">
      <h1 style="margin: 0 0 10px; font-size: 18px; font-weight: 700;">${heading}</h1>
      <p style="margin: 0 0 18px; font-size: 13px; line-height: 1.5; color: #a1a1aa;">${statusText}</p>
      <a href="${escapeHtml(fallbackTarget)}" style="display: inline-block; padding: 10px 18px; border-radius: 8px; background: #dc2626; color: #fff; font-size: 13px; font-weight: 600; text-decoration: none;">Return to VIBER</a>
    </main>
    <script>
      (function () {
        var msg = ${safeMsgJson};
        var fallbackUrl = ${safeRedirectJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
            window.close();
            return;
          }
        } catch (_err) {
          // Cross-origin opener error falls through to redirect
        }
        window.location.replace(fallbackUrl);
      })();
    </script>
  </body>
</html>`;
}

function makeGoogleUsername(email: string, displayName: string): string {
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

function isGoogleConfigured(): boolean {
  return Boolean(
    process.env['GOOGLE_CLIENT_ID']?.trim() &&
      process.env['GOOGLE_CLIENT_SECRET']?.trim(),
  );
}

// Check whether Google Sign-In credentials are configured on the server
router.get('/api/auth/google/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    configured: isGoogleConfigured(),
    redirectUri: getGoogleRedirectUri(),
  });
});

// Mint Google Authorization URL with PKCE + browser-bound CSRF state cookie
router.get('/api/auth/google/url', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const clientId = process.env['GOOGLE_CLIENT_ID']?.trim();
  const clientSecret = process.env['GOOGLE_CLIENT_SECRET']?.trim();
  const redirectUri = getGoogleRedirectUri();

  if (!clientId || !clientSecret) {
    res.status(400).json({
      configured: false,
      redirectUri,
      error:
        'Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Settings > Secrets.',
    });
    return;
  }

  const returnTo = sanitizeReturnTo(req.query['returnTo']);
  const { codeVerifier, codeChallenge } = createPkcePair();
  const { state, nonce } = createOAuthState(codeVerifier, returnTo);
  setStateCookie(req, res, nonce);

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPE,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  res.json({
    configured: true,
    redirectUri,
    url: `${GOOGLE_AUTHORIZE_URL}?${params.toString()}`,
  });
});

// Google OAuth callback handler (handles both /auth/google/callback and trailing slash)
router.get(['/auth/google/callback', '/auth/google/callback/'], async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const oauthError =
    typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const cookies = parseCookies(req.headers.cookie);
  const stateNonce = cookies[STATE_COOKIE_NAME];

  clearStateCookie(req, res);

  const stateCheck = consumeOAuthState(state, stateNonce);
  const returnTo = stateCheck.returnTo;

  if (oauthError) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, oauthError, returnTo));
    return;
  }

  if (!code || !stateCheck.valid || !stateCheck.codeVerifier) {
    res
      .status(400)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          'Invalid or expired Google sign-in session. Please try again.',
          returnTo,
        ),
      );
    return;
  }

  const clientId = process.env['GOOGLE_CLIENT_ID']?.trim() || '';
  const clientSecret = process.env['GOOGLE_CLIENT_SECRET']?.trim() || '';
  if (!clientId || !clientSecret) {
    res
      .status(500)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          'Google OAuth credentials are missing on the server.',
          returnTo,
        ),
      );
    return;
  }

  try {
    await ensureSeeded();

    const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: stateCheck.codeVerifier,
        redirect_uri: getGoogleRedirectUri(),
      }),
      signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
    });

    const tokenData = (await tokenResp.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      const tokenErr = tokenData.error || tokenData.error_description || 'Token exchange failed.';
      throw new Error(tokenErr);
    }

    const userInfoResp = await fetch(GOOGLE_USERINFO_URL, {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(GOOGLE_FETCH_TIMEOUT_MS),
    });

    const profile = (await userInfoResp.json().catch(() => ({}))) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!userInfoResp.ok || !profile.sub || !profile.email || profile.email_verified !== true) {
      throw new Error('Could not retrieve a verified email address from Google.');
    }

    const email = profile.email.trim().toLowerCase();
    const displayName = (profile.name || email.split('@')[0] || 'Creator')
      .trim()
      .slice(0, 80);
    const avatarUrl =
      typeof profile.picture === 'string' && profile.picture.startsWith('https://')
        ? profile.picture.slice(0, 500)
        : '';

    // Case-insensitive match so existing local accounts always link safely
    const [existing] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);

    let activeUser = existing;

    if (activeUser) {
      if (activeUser.isSuspended) {
        res
          .status(403)
          .type('html')
          .send(
            renderOAuthCallbackHtml(
              false,
              'This account has been suspended by an administrator.',
              returnTo,
            ),
          );
        return;
      }

      const isOwner = ADMIN_EMAILS.has(email);
      const [updated] = await db
        .update(users)
        .set({
          emailVerified: true,
          lastLoginAt: new Date(),
          displayName: activeUser.displayName || displayName,
          avatarUrl: activeUser.avatarUrl || avatarUrl,
          role: isOwner ? 'admin' : activeUser.role,
          isVerified: isOwner ? true : activeUser.isVerified,
        })
        .where(eq(users.id, activeUser.id))
        .returning();
      activeUser = updated;
    } else {
      const allowRegs = (await getSetting('allow_new_registrations', 'true')) !== 'false';
      const [totalRow] = await db.select({ total: count() }).from(users);
      const totalUsers = Number(totalRow?.total ?? 0);

      if (!allowRegs && totalUsers > 0) {
        res
          .status(403)
          .type('html')
          .send(
            renderOAuthCallbackHtml(
              false,
              'New user registrations are currently paused by an administrator.',
              returnTo,
            ),
          );
        return;
      }

      let username = makeGoogleUsername(email, displayName);
      const [taken] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, username))
        .limit(1);
      if (taken) {
        username = makeGoogleUsername(email, 'creator');
      }

      const isAdminEmail = ADMIN_EMAILS.has(email) || totalUsers === 0;
      const uid = `google_${profile.sub.slice(0, 48)}`;

      const [created] = await db
        .insert(users)
        .values({
          uid,
          email,
          passwordHash: '',
          emailVerified: true,
          username,
          displayName,
          avatarUrl,
          accountType: 'creator',
          role: isAdminEmail ? 'admin' : 'user',
          isVerified: isAdminEmail,
          lastLoginAt: new Date(),
        })
        .returning();

      activeUser = created;

      await db.insert(notifications).values({
        userId: created.id,
        type: 'system',
        title: 'Welcome to VIBER',
        message:
          'Your Google account is connected to VIBER. Customize your channel or start uploading tracks and videos.',
        linkRoute: 'settings',
      });
    }

    const rawToken = await createSession(
      activeUser.id,
      String(req.headers['user-agent'] || ''),
    );
    setSessionCookie(req, res, rawToken);

    res.type('html').send(renderOAuthCallbackHtml(true, undefined, returnTo));
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Failed to sign in with Google.';
    console.error('Google OAuth callback error:', errMsg);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, errMsg, returnTo));
  }
});

export default router;
