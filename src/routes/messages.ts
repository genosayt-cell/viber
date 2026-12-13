import { Router } from 'express';
import { and, desc, eq, ne, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  directMessages,
  notifications,
  userBlocks,
  users,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';

const router = Router();

// List active users/creators available to message (excludes suspended & self)
router.get('/messages/recipients', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const myId = req.dbUser!.id;
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        accountType: users.accountType,
        isVerified: users.isVerified,
      })
      .from(users)
      .where(and(ne(users.id, myId), eq(users.isSuspended, false)))
      .orderBy(desc(users.createdAt))
      .limit(40);

    res.json({ recipients: rows });
  } catch (error) {
    console.error('List message recipients failed:', error);
    res.status(500).json({ error: 'Failed to load recipients.' });
  }
});

// List conversation threads for the signed-in user
router.get('/messages/threads', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const myId = req.dbUser!.id;

    const allMsgs = await db
      .select()
      .from(directMessages)
      .where(or(eq(directMessages.senderId, myId), eq(directMessages.recipientId, myId)))
      .orderBy(desc(directMessages.createdAt))
      .limit(400);

    if (allMsgs.length === 0) {
      res.json({ threads: [] });
      return;
    }

    const partnerMap = new Map<
      number,
      {
        partnerId: number;
        lastMessage: string;
        lastMessageAt: Date;
        lastSenderId: number;
        unreadCount: number;
      }
    >();

    for (const msg of allMsgs) {
      const partnerId = msg.senderId === myId ? msg.recipientId : msg.senderId;
      const existing = partnerMap.get(partnerId);
      const isUnreadIncoming = msg.recipientId === myId && !msg.isRead;
      if (!existing) {
        partnerMap.set(partnerId, {
          partnerId,
          lastMessage: msg.body,
          lastMessageAt: msg.createdAt,
          lastSenderId: msg.senderId,
          unreadCount: isUnreadIncoming ? 1 : 0,
        });
      } else if (isUnreadIncoming) {
        existing.unreadCount += 1;
      }
    }

    const partnerIds = Array.from(partnerMap.keys());
    const partnerUsers = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        accountType: users.accountType,
        isVerified: users.isVerified,
      })
      .from(users)
      .where(eq(users.isSuspended, false));

    const userLookup = new Map(partnerUsers.map((u) => [u.id, u]));

    const threads = partnerIds
      .map((pid) => {
        const meta = partnerMap.get(pid)!;
        const partner = userLookup.get(pid);
        if (!partner) return null;
        return {
          partnerId: pid,
          partnerName: partner.displayName,
          partnerUsername: partner.username,
          partnerAvatar: partner.avatarUrl,
          partnerVerified: partner.isVerified,
          partnerAccountType: partner.accountType,
          lastMessage: meta.lastMessage,
          lastMessageAt: meta.lastMessageAt,
          lastSenderId: meta.lastSenderId,
          unreadCount: meta.unreadCount,
        };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);

    res.json({ threads });
  } catch (error) {
    console.error('Load message threads failed:', error);
    res.status(500).json({ error: 'Failed to load direct messages.' });
  }
});

// Load conversation history with a specific user & mark incoming messages read
router.get('/messages/with/:userId', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const myId = req.dbUser!.id;
    const partnerId = Number(req.params['userId']);
    if (!Number.isInteger(partnerId) || partnerId <= 0 || partnerId === myId) {
      res.status(400).json({ error: 'Invalid conversation user ID.' });
      return;
    }

    const [partner] = await db
      .select({
        id: users.id,
        uid: users.uid,
        username: users.username,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        accountType: users.accountType,
        isVerified: users.isVerified,
        isSuspended: users.isSuspended,
      })
      .from(users)
      .where(eq(users.id, partnerId))
      .limit(1);

    if (!partner || partner.isSuspended) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    await db
      .update(directMessages)
      .set({ isRead: true })
      .where(
        and(
          eq(directMessages.senderId, partnerId),
          eq(directMessages.recipientId, myId),
          eq(directMessages.isRead, false),
        ),
      );

    const messages = await db
      .select()
      .from(directMessages)
      .where(
        or(
          and(eq(directMessages.senderId, myId), eq(directMessages.recipientId, partnerId)),
          and(eq(directMessages.senderId, partnerId), eq(directMessages.recipientId, myId)),
        ),
      )
      .orderBy(directMessages.createdAt)
      .limit(200);

    res.json({ partner, messages });
  } catch (error) {
    console.error('Load direct messages failed:', error);
    res.status(500).json({ error: 'Failed to load conversation.' });
  }
});

// Send a direct message
router.post('/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const sender = req.dbUser!;
    const body = req.body as {
      recipientId?: number;
      body?: string;
      mediaItemId?: number | null;
    };

    const recipientId = Number(body.recipientId);
    const text = typeof body.body === 'string' ? body.body.trim().slice(0, 2000) : '';
    const mediaItemId =
      typeof body.mediaItemId === 'number' && body.mediaItemId > 0
        ? body.mediaItemId
        : null;

    if (!Number.isInteger(recipientId) || recipientId <= 0 || recipientId === sender.id) {
      res.status(400).json({ error: 'Valid recipient user is required.' });
      return;
    }
    if (!text) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }

    const [recipient] = await db
      .select({ id: users.id, uid: users.uid, isSuspended: users.isSuspended })
      .from(users)
      .where(eq(users.id, recipientId))
      .limit(1);
    if (!recipient || recipient.isSuspended) {
      res.status(404).json({ error: 'Recipient account not found.' });
      return;
    }

    const blocks = await db
      .select()
      .from(userBlocks)
      .where(
        or(
          and(eq(userBlocks.blockerId, recipientId), eq(userBlocks.blockedUserId, sender.id)),
          and(eq(userBlocks.blockerId, sender.id), eq(userBlocks.blockedUserId, recipientId)),
        ),
      )
      .limit(1);

    if (blocks.length > 0) {
      res.status(403).json({ error: 'Direct messaging is blocked between these accounts.' });
      return;
    }

    const [created] = await db
      .insert(directMessages)
      .values({
        senderId: sender.id,
        recipientId,
        body: text,
        mediaItemId,
        isRead: false,
      })
      .returning();

    await db.insert(notifications).values({
      userId: recipientId,
      actorId: sender.id,
      type: 'message',
      title: `New message from ${sender.displayName}`,
      message: text.slice(0, 140),
      linkRoute: 'messages',
    });

    res.status(201).json({ message: created, recipientUid: recipient.uid });
  } catch (error) {
    console.error('Send direct message failed:', error);
    res.status(500).json({ error: 'Failed to send message.' });
  }
});

// Mark messages from a specific user as read
router.post('/messages/:userId/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const partnerId = Number(req.params['userId']);
    if (!Number.isInteger(partnerId) || partnerId <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    await db
      .update(directMessages)
      .set({ isRead: true })
      .where(
        and(
          eq(directMessages.senderId, partnerId),
          eq(directMessages.recipientId, req.dbUser!.id),
          eq(directMessages.isRead, false),
        ),
      );

    res.json({ ok: true });
  } catch (error) {
    console.error('Mark messages read failed:', error);
    res.status(500).json({ error: 'Failed to mark messages as read.' });
  }
});

export default router;
