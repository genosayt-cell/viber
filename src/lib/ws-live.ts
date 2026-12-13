import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import {
  parseCookies,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from './local-auth.ts';
import { db } from '../db/index.ts';
import {
  liveChatMessages,
  liveStreams,
  userBlocks,
} from '../db/schema.ts';

interface LiveClientMeta {
  ws: WebSocket;
  clientId: string;
  streamId: number | null;
  userId: number | null;
  displayName: string;
  avatarUrl: string;
  isBroadcaster: boolean;
  isAdmin: boolean;
  quality: '1080p' | '720p' | '360p';
}

const rooms = new Map<number, Set<LiveClientMeta>>();
const clients = new Map<WebSocket, LiveClientMeta>();

function safeSend(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getRoomViewerCount(streamId: number): number {
  const room = rooms.get(streamId);
  if (!room) return 0;
  let viewers = 0;
  for (const c of room) {
    if (!c.isBroadcaster) {
      viewers += 1;
    }
  }
  return viewers;
}

async function syncRoomViewerCount(streamId: number) {
  const viewerCount = getRoomViewerCount(streamId);
  try {
    const [existing] = await db
      .select({ peakViewers: liveStreams.peakViewers })
      .from(liveStreams)
      .where(eq(liveStreams.id, streamId))
      .limit(1);
    if (existing) {
      const nextPeak = Math.max(existing.peakViewers, viewerCount);
      await db
        .update(liveStreams)
        .set({ viewerCount, peakViewers: nextPeak })
        .where(eq(liveStreams.id, streamId));
    }
  } catch (err) {
    console.error('Failed to sync live viewer count:', err);
  }

  const room = rooms.get(streamId);
  if (room) {
    for (const c of room) {
      safeSend(c.ws, {
        type: 'viewer_count',
        streamId,
        viewerCount,
      });
    }
  }
}

export function broadcastStreamEnded(
  streamId: number,
  reason: string,
  recordingUrl = '',
  replayMediaId: number | null = null,
) {
  const room = rooms.get(streamId);
  if (!room) return;
  for (const c of room) {
    safeSend(c.ws, {
      type: 'stream_ended',
      streamId,
      reason,
      recordingUrl,
      replayMediaId,
      viewerCount: 0,
    });
  }
}

export function broadcastStreamLikes(streamId: number, likesCount: number) {
  const room = rooms.get(streamId);
  if (!room) return;
  for (const c of room) {
    safeSend(c.ws, {
      type: 'likes_updated',
      streamId,
      likesCount,
    });
  }
}

export function broadcastChatDeleted(streamId: number, messageId: number) {
  const room = rooms.get(streamId);
  if (!room) return;
  for (const c of room) {
    safeSend(c.ws, {
      type: 'chat_deleted',
      streamId,
      messageId,
    });
  }
}

export function initLiveWebSocketServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', async (ws, req) => {
    const meta: LiveClientMeta = {
      ws,
      clientId: Math.random().toString(36).slice(2, 12),
      streamId: null,
      userId: null,
      displayName: 'Guest Viewer',
      avatarUrl: '',
      isBroadcaster: false,
      isAdmin: false,
      quality: '720p',
    };
    clients.set(ws, meta);

    // Authenticate WebSocket connection from HttpOnly local session cookie
    try {
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME];
      if (cookieToken) {
        const dbUser = await verifySessionToken(cookieToken);
        if (dbUser && !dbUser.isSuspended) {
          meta.userId = dbUser.id;
          meta.displayName = dbUser.displayName;
          meta.avatarUrl = dbUser.avatarUrl;
          meta.isAdmin = dbUser.role === 'admin';
        }
      }
    } catch {
      // Fall back to guest viewer
    }

    ws.on('message', async (raw) => {
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 512 * 1024) {
          safeSend(ws, { type: 'error', error: 'Payload exceeds limit.' });
          return;
        }
        const msg = JSON.parse(text) as Record<string, unknown>;
        const msgType = typeof msg.type === 'string' ? msg.type : '';

        if (msgType === 'ping') {
          safeSend(ws, { type: 'pong' });
          return;
        }

        if (msgType === 'join_stream') {
          const streamId = Number(msg.streamId);
          if (!Number.isInteger(streamId) || streamId <= 0) {
            safeSend(ws, { type: 'error', error: 'Invalid live stream ID.' });
            return;
          }

          if (meta.streamId !== null && meta.streamId !== streamId) {
            const oldRoom = rooms.get(meta.streamId);
            oldRoom?.delete(meta);
            void syncRoomViewerCount(meta.streamId);
          }

          if (!meta.userId && typeof msg.token === 'string' && msg.token.trim()) {
            const dbUser = await verifySessionToken(msg.token.trim());
            if (dbUser && !dbUser.isSuspended) {
              meta.userId = dbUser.id;
              meta.displayName = dbUser.displayName;
              meta.avatarUrl = dbUser.avatarUrl;
              meta.isAdmin = dbUser.role === 'admin';
            }
          }

          const [stream] = await db
            .select()
            .from(liveStreams)
            .where(eq(liveStreams.id, streamId))
            .limit(1);

          if (!stream) {
            safeSend(ws, { type: 'error', error: 'Live stream not found.' });
            return;
          }

          const wantsBroadcast = msg.role === 'broadcaster';
          const providedKey = typeof msg.streamKey === 'string' ? msg.streamKey : '';
          meta.isBroadcaster =
            wantsBroadcast &&
            ((meta.userId !== null && meta.userId === stream.creatorId) ||
              (providedKey !== '' && providedKey === stream.streamKey));

          meta.streamId = streamId;
          if (!rooms.has(streamId)) {
            rooms.set(streamId, new Set());
          }
          rooms.get(streamId)!.add(meta);

          let blockedIds: number[] = [];
          if (meta.userId) {
            const blocks = await db
              .select({ blockedUserId: userBlocks.blockedUserId })
              .from(userBlocks)
              .where(eq(userBlocks.blockerId, meta.userId));
            blockedIds = blocks.map((b) => b.blockedUserId);
          }

          const history = await db
            .select()
            .from(liveChatMessages)
            .where(
              blockedIds.length > 0
                ? and(
                    eq(liveChatMessages.streamId, streamId),
                    eq(liveChatMessages.isDeleted, false),
                    notInArray(liveChatMessages.userId, blockedIds),
                  )
                : and(
                    eq(liveChatMessages.streamId, streamId),
                    eq(liveChatMessages.isDeleted, false),
                  ),
            )
            .orderBy(desc(liveChatMessages.createdAt))
            .limit(60);

          await syncRoomViewerCount(streamId);

          safeSend(ws, {
            type: 'joined',
            streamId,
            isBroadcaster: meta.isBroadcaster,
            status: stream.status,
            likesCount: stream.likesCount,
            viewerCount: getRoomViewerCount(streamId),
            messages: history.reverse(),
          });
          return;
        }

        if (msgType === 'set_quality') {
          if (msg.quality === '1080p' || msg.quality === '720p' || msg.quality === '360p') {
            meta.quality = msg.quality;
          }
          return;
        }

        if (msgType === 'chat_message') {
          if (!meta.streamId) return;
          if (!meta.userId) {
            safeSend(ws, { type: 'error', error: 'Sign in to send live chat messages.' });
            return;
          }
          const body = typeof msg.body === 'string' ? msg.body.trim().slice(0, 400) : '';
          if (!body) return;

          const [stream] = await db
            .select()
            .from(liveStreams)
            .where(eq(liveStreams.id, meta.streamId))
            .limit(1);
          if (!stream || stream.status !== 'live') {
            safeSend(ws, { type: 'error', error: 'Live chat is closed because this broadcast has ended.' });
            return;
          }

          const [creatorBlocked] = await db
            .select()
            .from(userBlocks)
            .where(
              and(
                eq(userBlocks.blockerId, stream.creatorId),
                eq(userBlocks.blockedUserId, meta.userId),
              ),
            )
            .limit(1);
          if (creatorBlocked) {
            safeSend(ws, { type: 'error', error: 'You are blocked from chatting in this channel.' });
            return;
          }

          const [savedMsg] = await db
            .insert(liveChatMessages)
            .values({
              streamId: meta.streamId,
              userId: meta.userId,
              senderName: meta.displayName,
              senderAvatar: meta.avatarUrl,
              body,
            })
            .returning();

          const room = rooms.get(meta.streamId);
          if (room) {
            const viewerUserIds = Array.from(room)
              .map((c) => c.userId)
              .filter((id): id is number => id !== null);
            let blockers = new Set<number>();
            if (viewerUserIds.length > 0) {
              const blockRows = await db
                .select({ blockerId: userBlocks.blockerId })
                .from(userBlocks)
                .where(
                  and(
                    eq(userBlocks.blockedUserId, meta.userId),
                    inArray(userBlocks.blockerId, viewerUserIds),
                  ),
                );
              blockers = new Set(blockRows.map((r) => r.blockerId));
            }

            for (const client of room) {
              if (client.userId && blockers.has(client.userId)) continue;
              safeSend(client.ws, {
                type: 'chat_message',
                streamId: meta.streamId,
                message: savedMsg,
              });
            }
          }
          return;
        }

        if (msgType === 'media_frame') {
          if (!meta.streamId || !meta.isBroadcaster) return;
          const frameData = typeof msg.frameData === 'string' ? msg.frameData : '';
          if (!frameData.startsWith('data:image/')) return;
          const room = rooms.get(meta.streamId);
          if (!room) return;
          for (const client of room) {
            if (client === meta) continue;
            safeSend(client.ws, {
              type: 'media_frame',
              streamId: meta.streamId,
              frameData,
              quality: typeof msg.quality === 'string' ? msg.quality : '720p',
            });
          }
          return;
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    ws.on('close', () => {
      const m = clients.get(ws);
      clients.delete(ws);
      if (m && m.streamId !== null) {
        const room = rooms.get(m.streamId);
        room?.delete(m);
        if (room && room.size === 0) {
          rooms.delete(m.streamId);
        }
        void syncRoomViewerCount(m.streamId);
      }
    });
  });

  return wss;
}
