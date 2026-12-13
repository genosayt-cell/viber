import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { Router } from 'express';
import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  liveChatMessages,
  liveStreamLikes,
  liveStreams,
  mediaItems,
  notifications,
  subscriptions,
  uploadedAssets,
  userBlocks,
  users,
} from '../db/schema.ts';
import { ensureSeeded, ensureUploadDirs } from '../db/seed.ts';
import { recordAdminAudit } from '../lib/local-auth.ts';
import {
  optionalAuth,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../middleware/auth.ts';
import {
  broadcastChatDeleted,
  broadcastStreamEnded,
  broadcastStreamLikes,
} from '../lib/ws-live.ts';

const router = Router();

const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');
ensureUploadDirs();

const replayStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.join(UPLOADS_ROOT, 'video');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.webm';
    const safeExt = ['.webm', '.mp4', '.mov'].includes(ext) ? ext : '.webm';
    cb(null, `live_replay_${Date.now()}_${crypto.randomBytes(5).toString('hex')}${safeExt}`);
  },
});

const replayUpload = multer({
  storage: replayStorage,
  limits: { fileSize: 150 * 1024 * 1024 },
});

function sanitizeMediaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/stream/') || trimmed.startsWith('/src/assets/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

// Public directory of active Live Streams and recorded Live Replays (never returns streamKey)
router.get('/live', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const rows = await db
      .select({
        id: liveStreams.id,
        creatorId: liveStreams.creatorId,
        title: liveStreams.title,
        description: liveStreams.description,
        category: liveStreams.category,
        thumbnailUrl: liveStreams.thumbnailUrl,
        streamMode: liveStreams.streamMode,
        adaptiveQualities: liveStreams.adaptiveQualities,
        status: liveStreams.status,
        viewerCount: liveStreams.viewerCount,
        peakViewers: liveStreams.peakViewers,
        likesCount: liveStreams.likesCount,
        recordingUrl: liveStreams.recordingUrl,
        replayMediaId: liveStreams.replayMediaId,
        startedAt: liveStreams.startedAt,
        endedAt: liveStreams.endedAt,
        creatorName: users.displayName,
        creatorUsername: users.username,
        creatorAvatar: users.avatarUrl,
        creatorVerified: users.isVerified,
      })
      .from(liveStreams)
      .innerJoin(users, eq(liveStreams.creatorId, users.id))
      .orderBy(desc(liveStreams.startedAt))
      .limit(40);

    const activeStreams = rows.filter((r) => r.status === 'live');
    const replays = rows.filter((r) => r.status === 'ended');

    // Also return caller's own active/recent streams with private streamKey if authenticated
    let myStreamKeyById: Record<number, string> = {};
    if (req.dbUser) {
      const own = await db
        .select({ id: liveStreams.id, streamKey: liveStreams.streamKey })
        .from(liveStreams)
        .where(eq(liveStreams.creatorId, req.dbUser.id));
      for (const s of own) {
        myStreamKeyById[s.id] = s.streamKey;
      }
    }

    res.json({
      activeStreams,
      replays,
      myStreamKeys: myStreamKeyById,
    });
  } catch (error) {
    console.error('Failed to list live streams:', error);
    res.status(500).json({ error: 'Failed to load live streams.' });
  }
});

// Single Live Stream Room metadata (streamKey returned strictly to owner or admin)
router.get('/live/:id', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const streamId = Number(req.params['id']);
    if (!Number.isInteger(streamId) || streamId <= 0) {
      res.status(400).json({ error: 'Invalid stream ID.' });
      return;
    }

    const [row] = await db
      .select({
        id: liveStreams.id,
        creatorId: liveStreams.creatorId,
        title: liveStreams.title,
        description: liveStreams.description,
        category: liveStreams.category,
        thumbnailUrl: liveStreams.thumbnailUrl,
        streamKey: liveStreams.streamKey,
        streamMode: liveStreams.streamMode,
        adaptiveQualities: liveStreams.adaptiveQualities,
        status: liveStreams.status,
        viewerCount: liveStreams.viewerCount,
        peakViewers: liveStreams.peakViewers,
        likesCount: liveStreams.likesCount,
        recordingUrl: liveStreams.recordingUrl,
        replayMediaId: liveStreams.replayMediaId,
        startedAt: liveStreams.startedAt,
        endedAt: liveStreams.endedAt,
        creatorName: users.displayName,
        creatorUsername: users.username,
        creatorAvatar: users.avatarUrl,
        creatorVerified: users.isVerified,
      })
      .from(liveStreams)
      .innerJoin(users, eq(liveStreams.creatorId, users.id))
      .where(eq(liveStreams.id, streamId))
      .limit(1);

    if (!row) {
      res.status(404).json({ error: 'Live stream not found.' });
      return;
    }

    const [subCount] = await db
      .select({ total: count() })
      .from(subscriptions)
      .where(eq(subscriptions.creatorId, row.creatorId));

    let isSubscribed = false;
    let userLiked = false;
    if (req.dbUser) {
      const [sub] = await db
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.subscriberId, req.dbUser.id),
            eq(subscriptions.creatorId, row.creatorId),
          ),
        )
        .limit(1);
      isSubscribed = Boolean(sub);

      const [like] = await db
        .select()
        .from(liveStreamLikes)
        .where(
          and(
            eq(liveStreamLikes.streamId, streamId),
            eq(liveStreamLikes.userId, req.dbUser.id),
          ),
        )
        .limit(1);
      userLiked = Boolean(like);
    }

    const isOwnerOrAdmin =
      req.dbUser && (req.dbUser.id === row.creatorId || req.dbUser.role === 'admin');

    const { streamKey, ...publicStream } = row;
    res.json({
      stream: {
        ...publicStream,
        ...(isOwnerOrAdmin ? { streamKey } : {}),
        creatorFollowersCount: subCount?.total ?? 0,
        isSubscribed,
        userLiked,
      },
    });
  } catch (error) {
    console.error('Failed to load live stream:', error);
    res.status(500).json({ error: 'Failed to load live stream.' });
  }
});

// Creator Go Live (starts broadcast, generates secure private stream key, notifies subscribers)
router.post('/live/start', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const body = req.body as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : '';
    const category =
      typeof body.category === 'string' && body.category.trim()
        ? body.category.trim().slice(0, 60)
        : 'Live Performances';
    const thumbnailUrl =
      typeof body.thumbnailUrl === 'string' && sanitizeMediaUrl(body.thumbnailUrl)
        ? sanitizeMediaUrl(body.thumbnailUrl)
        : '/src/assets/images/thumb_live_session_1797005894435.jpg';
    const streamMode =
      body.streamMode === 'rtmp_ingest' ? 'rtmp_ingest' : 'browser_webcam';

    if (!title) {
      res.status(400).json({ error: 'Live stream title is required.' });
      return;
    }

    const streamKey = `vb_live_${crypto.randomBytes(18).toString('hex')}`;

    const [created] = await db
      .insert(liveStreams)
      .values({
        creatorId: user.id,
        title,
        description,
        category,
        thumbnailUrl,
        streamKey,
        streamMode,
        adaptiveQualities: '1080p,720p,360p',
        status: 'live',
      })
      .returning();

    // Send live notification to all channel subscribers
    const subs = await db
      .select({ subscriberId: subscriptions.subscriberId })
      .from(subscriptions)
      .where(eq(subscriptions.creatorId, user.id));

    if (subs.length > 0) {
      await db.insert(notifications).values(
        subs.map((s) => ({
          userId: s.subscriberId,
          actorId: user.id,
          type: 'live',
          title: `${user.displayName} is LIVE now`,
          message: title,
          linkRoute: `live:${created.id}`,
        })),
      );
    }

    res.status(201).json({
      stream: {
        ...created,
        creatorName: user.displayName,
        creatorUsername: user.username,
        creatorAvatar: user.avatarUrl,
        creatorVerified: user.isVerified,
      },
    });
  } catch (error) {
    console.error('Start live stream failed:', error);
    res.status(500).json({ error: 'Failed to start live stream.' });
  }
});

// End Live Stream and optionally upload live recording for permanent VOD replay
router.post('/live/:id/end', requireAuth, (req: AuthRequest, res) => {
  replayUpload.single('recording')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message || 'Recording upload failed.' });
        return;
      }
      const streamId = Number(req.params['id']);
      if (!Number.isInteger(streamId) || streamId <= 0) {
        res.status(400).json({ error: 'Invalid stream ID.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(liveStreams)
        .where(eq(liveStreams.id, streamId))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Live stream not found.' });
        return;
      }
      if (existing.creatorId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'Only the stream creator or an admin can end this broadcast.' });
        return;
      }

      let recordingUrl = existing.recordingUrl;
      let replayMediaId = existing.replayMediaId;

      if (req.file) {
        recordingUrl = `/api/stream/video/${req.file.filename}`;
        const durationSeconds = Math.max(1, Number((req.body as Record<string, unknown>)?.durationSeconds) || 0);
        try {
          await db.insert(uploadedAssets).values({
            userId: existing.creatorId,
            folder: 'video',
            filename: req.file.filename,
            originalName: req.file.originalname || req.file.filename,
            url: recordingUrl,
            mimeType: req.file.mimetype || 'video/webm',
            format: path.extname(req.file.filename).replace('.', '').toUpperCase() || 'WEBM',
            sizeBytes: req.file.size,
            purpose: 'live_replay',
            durationSeconds,
          });
        } catch (assetErr) {
          console.warn('Could not index live replay asset:', assetErr);
        }
        const [replayMedia] = await db
          .insert(mediaItems)
          .values({
            creatorId: existing.creatorId,
            mediaType: 'video',
            title: `${existing.title} (Live Replay)`,
            description: existing.description || 'Recorded live broadcast on VIBER.',
            category: existing.category || 'Live Performances',
            genre: 'Live Replay',
            artistName: req.dbUser!.displayName,
            releaseDate: new Date().toISOString().slice(0, 10),
            mediaUrl: recordingUrl,
            thumbnailUrl: existing.thumbnailUrl,
            durationSeconds,
            moderationStatus: 'approved',
            isAdEnabled: Boolean(req.dbUser!.monetizationEligible),
          })
          .returning();
        replayMediaId = replayMedia.id;
      }

      const [updated] = await db
        .update(liveStreams)
        .set({
          status: 'ended',
          viewerCount: 0,
          recordingUrl,
          replayMediaId,
          endedAt: new Date(),
        })
        .where(eq(liveStreams.id, streamId))
        .returning();

      broadcastStreamEnded(streamId, 'Broadcast ended by creator', recordingUrl, replayMediaId);

      res.json({ stream: updated });
    } catch (error) {
      console.error('End live stream failed:', error);
      res.status(500).json({ error: 'Failed to end live stream.' });
    }
  });
});

// Like / Unlike a Live Stream
router.post('/live/:id/like', requireAuth, async (req: AuthRequest, res) => {
  try {
    const streamId = Number(req.params['id']);
    const userId = req.dbUser!.id;
    const [stream] = await db
      .select()
      .from(liveStreams)
      .where(eq(liveStreams.id, streamId))
      .limit(1);
    if (!stream) {
      res.status(404).json({ error: 'Stream not found.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(liveStreamLikes)
      .where(and(eq(liveStreamLikes.streamId, streamId), eq(liveStreamLikes.userId, userId)))
      .limit(1);

    let liked = false;
    let nextLikes = stream.likesCount;

    if (existing) {
      await db.delete(liveStreamLikes).where(eq(liveStreamLikes.id, existing.id));
      nextLikes = Math.max(0, stream.likesCount - 1);
      liked = false;
    } else {
      await db.insert(liveStreamLikes).values({ streamId, userId });
      nextLikes = stream.likesCount + 1;
      liked = true;
    }

    await db
      .update(liveStreams)
      .set({ likesCount: nextLikes })
      .where(eq(liveStreams.id, streamId));

    broadcastStreamLikes(streamId, nextLikes);
    res.json({ liked, likesCount: nextLikes });
  } catch (error) {
    console.error('Live stream like failed:', error);
    res.status(500).json({ error: 'Failed to update live like.' });
  }
});

// Delete / moderate a live chat message (broadcaster or admin)
router.delete('/live/:id/chat/:msgId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const streamId = Number(req.params['id']);
    const msgId = Number(req.params['msgId']);
    const [stream] = await db
      .select()
      .from(liveStreams)
      .where(eq(liveStreams.id, streamId))
      .limit(1);
    if (!stream) {
      res.status(404).json({ error: 'Stream not found.' });
      return;
    }
    if (stream.creatorId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
      res.status(403).json({ error: 'Only the host or an administrator can moderate live chat.' });
      return;
    }
    await db
      .update(liveChatMessages)
      .set({ isDeleted: true })
      .where(and(eq(liveChatMessages.id, msgId), eq(liveChatMessages.streamId, streamId)));

    broadcastChatDeleted(streamId, msgId);
    res.json({ deleted: true });
  } catch (error) {
    console.error('Live chat moderation failed:', error);
    res.status(500).json({ error: 'Failed to remove live chat message.' });
  }
});

// User Blocking (Report & Block)
router.get('/users/blocks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        id: userBlocks.id,
        blockedUserId: userBlocks.blockedUserId,
        reason: userBlocks.reason,
        createdAt: userBlocks.createdAt,
        displayName: users.displayName,
        username: users.username,
      })
      .from(userBlocks)
      .innerJoin(users, eq(userBlocks.blockedUserId, users.id))
      .where(eq(userBlocks.blockerId, req.dbUser!.id));
    res.json({ blocks: rows });
  } catch (error) {
    console.error('Load blocked users failed:', error);
    res.status(500).json({ error: 'Failed to load blocked users.' });
  }
});

router.post('/users/block', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body as { blockedUserId?: number; reason?: string };
    const blockedUserId = Number(body.blockedUserId);
    if (!Number.isInteger(blockedUserId) || blockedUserId <= 0 || blockedUserId === req.dbUser!.id) {
      res.status(400).json({ error: 'Invalid user ID to block.' });
      return;
    }
    await db
      .insert(userBlocks)
      .values({
        blockerId: req.dbUser!.id,
        blockedUserId,
        reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '',
      })
      .onConflictDoNothing();
    res.status(201).json({ blocked: true, blockedUserId });
  } catch (error) {
    console.error('Block user failed:', error);
    res.status(500).json({ error: 'Failed to block user.' });
  }
});

router.delete('/users/block/:blockedUserId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const blockedUserId = Number(req.params['blockedUserId']);
    await db
      .delete(userBlocks)
      .where(
        and(
          eq(userBlocks.blockerId, req.dbUser!.id),
          eq(userBlocks.blockedUserId, blockedUserId),
        ),
      );
    res.json({ unblocked: true });
  } catch (error) {
    console.error('Unblock user failed:', error);
    res.status(500).json({ error: 'Failed to unblock user.' });
  }
});

// Admin Moderation for Live Streams
router.post('/admin/live/:id/moderate', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const streamId = Number(req.params['id']);
    const body = req.body as { action?: 'end' | 'suspend'; reason?: string };
    const nextStatus = body.action === 'suspend' ? 'suspended' : 'ended';
    const [updated] = await db
      .update(liveStreams)
      .set({
        status: nextStatus,
        viewerCount: 0,
        endedAt: new Date(),
      })
      .where(eq(liveStreams.id, streamId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Live stream not found.' });
      return;
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'moderate_live_stream',
      targetType: 'live_stream',
      targetId: streamId,
      summary: `Moderated live stream #${streamId}: ${nextStatus}`,
      ipAddress: String(req.ip || ''),
    });
    broadcastStreamEnded(
      streamId,
      body.reason?.trim() || `Stream ${nextStatus} by platform administrator`,
      updated.recordingUrl,
      updated.replayMediaId,
    );
    res.json({ stream: updated });
  } catch (error) {
    console.error('Admin live stream moderation failed:', error);
    res.status(500).json({ error: 'Failed to moderate live stream.' });
  }
});

export default router;
