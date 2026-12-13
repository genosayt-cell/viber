import express from 'express';
import http from 'http';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { and, count, desc, eq, like, or, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import {
  adCampaigns,
  comments,
  connectedAccounts,
  distributionTargets,
  mediaItems,
  mediaReactions,
  musicReleases,
  notifications,
  platformIntegrations,
  platformSettings,
  playlistItems,
  playlists,
  reports,
  revenueLedger,
  subscriptions,
  uploadedAssets,
  users,
  watchHistory,
  withdrawalRequests,
} from './src/db/schema.ts';
import { ensureSeeded, ensureUploadDirs } from './src/db/seed.ts';
import { recordAdminAudit, sanitizeUser } from './src/lib/local-auth.ts';
import {
  optionalAuth,
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';
import aiSupportRouter from './src/routes/ai-support.ts';
import authRouter from './src/routes/auth.ts';
import googleOAuthRouter from './src/routes/google-oauth.ts';
import liveStreamingRouter from './src/routes/live-streaming.ts';
import messagesRouter from './src/routes/messages.ts';
import monetizationBoostRouter from './src/routes/monetization-boost.ts';
import superAdminRouter from './src/routes/super-admin.ts';
import thumbnailsRouter from './src/routes/thumbnails.ts';
import { initLiveWebSocketServer } from './src/lib/ws-live.ts';
import {
  probeVideoMetadata,
  resolveLocalUploadPath,
  runAutoThumbnailPipeline,
} from './src/lib/thumbnail-generator.ts';

dotenv.config();

const DISTRIBUTION_PLATFORMS = [
  'YouTube',
  'YouTube Music',
  'TikTok',
  'Facebook',
  'Instagram',
  'Spotify',
  'Apple Music',
  'Audiomack',
] as const;

const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');
ensureUploadDirs();

const ALLOWED_EXT_FOLDERS: Record<string, 'audio' | 'video' | 'images'> = {
  '.mp3': 'audio',
  '.wav': 'audio',
  '.ogg': 'audio',
  '.m4a': 'audio',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.jpg': 'images',
  '.jpeg': 'images',
  '.png': 'images',
  '.webp': 'images',
};

const storage = multer.diskStorage({
  destination: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const folder = ALLOWED_EXT_FOLDERS[ext];
    if (!folder) {
      cb(new Error('Unsupported file format.'), '');
      return;
    }
    const targetDir = path.join(UPLOADS_ROOT, folder);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    cb(null, targetDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 150 * 1024 * 1024, // 150MB max upload
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT_FOLDERS[ext]) {
      cb(new Error('Only MP3, WAV, MP4, WebM, MOV, JPG, PNG, and WebP files are allowed.'));
      return;
    }
    cb(null, true);
  },
});

function sanitizeHttpUrl(urlStr: string): string {
  const trimmed = urlStr.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/stream/') || trimmed.startsWith('/src/assets/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function getDistributorEnvSupport(platform: string): {
  apiConfigured: boolean;
  providerName: string;
} {
  const keyMap: Record<string, { envKey: string; provider: string }> = {
    YouTube: { envKey: 'YOUTUBE_DATA_API_KEY', provider: 'YouTube Data API v3' },
    'YouTube Music': { envKey: 'YOUTUBE_DATA_API_KEY', provider: 'YouTube Partner DDEX' },
    TikTok: { envKey: 'TIKTOK_MUSIC_API_KEY', provider: 'TikTok Commercial Music API' },
    Facebook: { envKey: 'META_RIGHTS_API_KEY', provider: 'Meta Rights Manager' },
    Instagram: { envKey: 'META_RIGHTS_API_KEY', provider: 'Meta Audio Library API' },
    Spotify: { envKey: 'SPOTIFY_DISTRIBUTOR_API_KEY', provider: 'Authorized DDEX / Spotify Partner' },
    'Apple Music': { envKey: 'APPLE_MUSIC_DISTRIBUTOR_KEY', provider: 'Apple Music Delivery API' },
    Audiomack: { envKey: 'AUDIOMACK_API_KEY', provider: 'Audiomack Creator API' },
  };
  const cfg = keyMap[platform] ?? { envKey: 'DISTRIBUTOR_API_KEY', provider: 'Distributor API' };
  const apiConfigured = Boolean(process.env[cfg.envKey] && process.env[cfg.envKey]!.trim().length > 0);
  return { apiConfigured, providerName: cfg.provider };
}

async function getSettingValue(key: string, fallback: string): Promise<string> {
  const rows = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return rows[0]?.value ?? fallback;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const appUrl = process.env['APP_URL'];
    if (origin && (origin === appUrl || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With, x-viber-session');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '4mb' }));

  // Mount Local Auth, Google OAuth, Direct Messages, VIBER AI Support, Live Streaming, Monetization/Boost & Super Admin routes
  app.use(googleOAuthRouter);
  app.use('/api', authRouter);
  app.use('/api', messagesRouter);
  app.use('/api', aiSupportRouter);
  app.use('/api', liveStreamingRouter);
  app.use('/api', monetizationBoostRouter);
  app.use('/api', superAdminRouter);
  app.use('/api', thumbnailsRouter);

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'viber-platform' });
  });

  // HTTP Range Streaming for uploaded audio, video, and cover images
  app.get('/api/stream/:folder/:filename', (req, res) => {
    const folder = String(req.params['folder'] ?? '');
    const filename = String(req.params['filename'] ?? '');
    if (!['audio', 'video', 'images'].includes(folder)) {
      res.status(400).json({ error: 'Invalid media folder.' });
      return;
    }

    const baseDir = path.resolve(UPLOADS_ROOT, folder);
    const resolvedPath = path.resolve(baseDir, filename);
    if (!resolvedPath.startsWith(baseDir + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (!fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.m4a': 'audio/mp4',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
    };
    const contentType = mimeMap[ext] ?? 'application/octet-stream';
    const stat = fs.statSync(resolvedPath);
    const fileSize = stat.size;
    const isDownload = req.query['download'] === '1' || req.query['download'] === 'true';
    const safeDownloadName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const range = req.headers.range;

    if (range && !isDownload && (folder === 'audio' || folder === 'video')) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0] || '0', 10);
      const end = parts[1] ? parseInt(parts[1], 10) : Math.min(start + 1024 * 1024 - 1, fileSize - 1);
      if (Number.isNaN(start) || start >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      const safeEnd = Math.min(end, fileSize - 1);
      const chunkSize = safeEnd - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${safeEnd}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
      });
      fs.createReadStream(resolvedPath, { start, end: safeEnd }).pipe(res);
      return;
    }

    const headers: Record<string, string | number> = {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': isDownload ? 'no-store' : 'public, max-age=3600',
    };
    if (isDownload) {
      headers['Content-Disposition'] = `attachment; filename="${safeDownloadName}"`;
    }
    res.writeHead(200, headers);
    fs.createReadStream(resolvedPath).pipe(res);
  });

  // Authenticated Multipart File Upload (persisted to local disk + indexed in local DB)
  app.post('/api/upload/file', requireAuth, (req: AuthRequest, res) => {
    upload.single('file')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'File upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file provided.' });
        return;
      }
      const ext = path.extname(req.file.originalname).toLowerCase();
      const folder = ALLOWED_EXT_FOLDERS[ext] ?? 'images';
      const url = `/api/stream/${folder}/${req.file.filename}`;
      let durationSeconds = 0;
      let width = 0;
      let height = 0;
      if (folder === 'video') {
        const probe = await probeVideoMetadata(req.file.path);
        durationSeconds = probe.durationSeconds;
        width = probe.width;
        height = probe.height;
      }

      const rawPurpose =
        typeof (req.body as { purpose?: string } | undefined)?.purpose === 'string'
          ? (req.body as { purpose: string }).purpose.trim().slice(0, 40)
          : typeof req.query['purpose'] === 'string'
            ? req.query['purpose'].trim().slice(0, 40)
            : folder === 'video'
              ? 'video'
              : folder === 'audio'
                ? 'music'
                : 'image';

      let assetId: number | null = null;
      try {
        const [asset] = await db
          .insert(uploadedAssets)
          .values({
            userId: req.dbUser!.id,
            folder,
            filename: req.file.filename,
            originalName: req.file.originalname.slice(0, 200),
            url,
            mimeType: req.file.mimetype || '',
            format: ext.replace('.', '').toUpperCase(),
            sizeBytes: req.file.size,
            purpose: rawPurpose || 'general',
            width,
            height,
            durationSeconds,
          })
          .returning();
        assetId = asset.id;
      } catch (dbErr) {
        console.warn('Could not index uploaded asset row:', dbErr);
      }

      res.status(201).json({
        assetId,
        url,
        folder,
        filename: req.file.filename,
        originalName: req.file.originalname,
        format: ext.replace('.', '').toUpperCase(),
        sizeBytes: req.file.size,
        isVideo: folder === 'video',
        durationSeconds,
        width,
        height,
      });
    });
  });

  app.get('/api/assets/mine', requireAuth, async (req: AuthRequest, res) => {
    try {
      const assets = await db
        .select()
        .from(uploadedAssets)
        .where(eq(uploadedAssets.userId, req.dbUser!.id))
        .orderBy(desc(uploadedAssets.createdAt))
        .limit(100);
      res.json({ assets });
    } catch (error) {
      console.error('List user assets failed:', error);
      res.status(500).json({ error: 'Failed to load uploaded assets.' });
    }
  });

  app.delete('/api/assets/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const assetId = Number(req.params['id']);
      if (!Number.isInteger(assetId) || assetId <= 0) {
        res.status(400).json({ error: 'Invalid asset ID.' });
        return;
      }
      const [asset] = await db
        .select()
        .from(uploadedAssets)
        .where(eq(uploadedAssets.id, assetId))
        .limit(1);
      if (!asset) {
        res.status(404).json({ error: 'Asset not found.' });
        return;
      }
      if (asset.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'Not authorized to remove this uploaded file.' });
        return;
      }
      const resolvedPath = path.resolve(UPLOADS_ROOT, asset.folder, asset.filename);
      if (resolvedPath.startsWith(UPLOADS_ROOT + path.sep) && fs.existsSync(resolvedPath)) {
        fs.unlinkSync(resolvedPath);
      }
      await db.delete(uploadedAssets).where(eq(uploadedAssets.id, assetId));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete asset failed:', error);
      res.status(500).json({ error: 'Failed to delete uploaded asset.' });
    }
  });

  app.patch('/api/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const body = req.body as Record<string, unknown>;
      const displayName =
        typeof body.displayName === 'string' && body.displayName.trim()
          ? body.displayName.trim().slice(0, 80)
          : user.displayName;
      const usernameRaw =
        typeof body.username === 'string' && body.username.trim()
          ? body.username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 28)
          : user.username;
      const bio =
        typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : user.bio;
      const accountType =
        body.accountType === 'artist' ||
        body.accountType === 'creator' ||
        body.accountType === 'listener'
          ? body.accountType
          : user.accountType;
      const avatarUrl =
        typeof body.avatarUrl === 'string'
          ? sanitizeHttpUrl(body.avatarUrl) || user.avatarUrl
          : user.avatarUrl;
      const coverUrl =
        typeof body.coverUrl === 'string'
          ? sanitizeHttpUrl(body.coverUrl) || user.coverUrl
          : user.coverUrl;
      const payoutMethod =
        typeof body.payoutMethod === 'string'
          ? body.payoutMethod.trim().slice(0, 120)
          : user.payoutMethod;
      const country =
        typeof body.country === 'string' && /^[A-Za-z]{2}$/.test(body.country.trim())
          ? body.country.trim().toUpperCase()
          : user.country;

      const updated = await db
        .update(users)
        .set({
          displayName,
          username: usernameRaw || user.username,
          bio,
          accountType,
          avatarUrl,
          coverUrl,
          payoutMethod,
          country,
        })
        .where(eq(users.id, user.id))
        .returning();

      res.json({ user: sanitizeUser(updated[0]) });
    } catch (error) {
      console.error('Profile update failed:', error);
      res.status(400).json({ error: 'Could not update profile. Username may already be taken.' });
    }
  });

  // Public creators & channel profile
  app.get('/api/creators', async (_req, res) => {
    try {
      await ensureSeeded();
      const rows = await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          bio: users.bio,
          avatarUrl: users.avatarUrl,
          coverUrl: users.coverUrl,
          accountType: users.accountType,
          isVerified: users.isVerified,
        })
        .from(users)
        .where(eq(users.isSuspended, false))
        .orderBy(desc(users.createdAt))
        .limit(24);
      res.json({ creators: rows });
    } catch (error) {
      console.error('Failed to list creators:', error);
      res.status(500).json({ error: 'Failed to load creators.' });
    }
  });

  app.get('/api/channels/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const channelId = Number(req.params['id']);
      if (!Number.isInteger(channelId) || channelId <= 0) {
        res.status(400).json({ error: 'Invalid channel ID.' });
        return;
      }

      const [channel] = await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          bio: users.bio,
          avatarUrl: users.avatarUrl,
          coverUrl: users.coverUrl,
          accountType: users.accountType,
          isVerified: users.isVerified,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, channelId))
        .limit(1);

      if (!channel) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }

      const [subCount] = await db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.creatorId, channelId));

      let isSubscribed = false;
      if (req.dbUser) {
        const subRows = await db
          .select()
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.subscriberId, req.dbUser.id),
              eq(subscriptions.creatorId, channelId),
            ),
          )
          .limit(1);
        isSubscribed = subRows.length > 0;
      }

      const items = await db
        .select()
        .from(mediaItems)
        .where(
          and(
            eq(mediaItems.creatorId, channelId),
            eq(mediaItems.moderationStatus, 'approved'),
          ),
        )
        .orderBy(desc(mediaItems.createdAt));

      res.json({
        channel: {
          ...channel,
          followersCount: subCount?.total ?? 0,
          isSubscribed,
        },
        media: items,
      });
    } catch (error) {
      console.error('Channel fetch failed:', error);
      res.status(500).json({ error: 'Failed to load channel.' });
    }
  });

  // Media catalog, search, trending, recommended
  app.get('/api/media', optionalAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const mediaType = typeof req.query['type'] === 'string' ? req.query['type'] : '';
      const category = typeof req.query['category'] === 'string' ? req.query['category'] : '';
      const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
      const sort = typeof req.query['sort'] === 'string' ? req.query['sort'] : 'recent';
      const creatorIdParam = Number(req.query['creatorId']);
      const includeOwn = req.query['mine'] === 'true' && req.dbUser;

      const conditions = [];
      if (includeOwn && req.dbUser) {
        conditions.push(eq(mediaItems.creatorId, req.dbUser.id));
      } else {
        conditions.push(eq(mediaItems.moderationStatus, 'approved'));
      }

      if (mediaType && ['video', 'short', 'music'].includes(mediaType)) {
        conditions.push(eq(mediaItems.mediaType, mediaType));
      }
      if (category && category !== 'All') {
        conditions.push(
          or(eq(mediaItems.category, category), eq(mediaItems.genre, category)),
        );
      }
      if (Number.isInteger(creatorIdParam) && creatorIdParam > 0) {
        conditions.push(eq(mediaItems.creatorId, creatorIdParam));
      }
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            like(mediaItems.title, pattern),
            like(mediaItems.description, pattern),
            like(mediaItems.artistName, pattern),
            like(mediaItems.genre, pattern),
            like(mediaItems.category, pattern),
          ),
        );
      }

      const orderClause =
        sort === 'trending' || sort === 'top'
          ? desc(sql`${mediaItems.viewsCount} + ${mediaItems.likesCount} * 4`)
          : desc(mediaItems.createdAt);

      const rows = await db
        .select({
          id: mediaItems.id,
          creatorId: mediaItems.creatorId,
          mediaType: mediaItems.mediaType,
          title: mediaItems.title,
          description: mediaItems.description,
          category: mediaItems.category,
          genre: mediaItems.genre,
          artistName: mediaItems.artistName,
          featuringArtists: mediaItems.featuringArtists,
          releaseDate: mediaItems.releaseDate,
          mediaUrl: mediaItems.mediaUrl,
          audioUrl: mediaItems.audioUrl,
          thumbnailUrl: mediaItems.thumbnailUrl,
          thumbnailMobileUrl: mediaItems.thumbnailMobileUrl,
          durationSeconds: mediaItems.durationSeconds,
          viewsCount: mediaItems.viewsCount,
          likesCount: mediaItems.likesCount,
          dislikesCount: mediaItems.dislikesCount,
          moderationStatus: mediaItems.moderationStatus,
          isAdEnabled: mediaItems.isAdEnabled,
          createdAt: mediaItems.createdAt,
          creatorName: users.displayName,
          creatorUsername: users.username,
          creatorAvatar: users.avatarUrl,
          creatorVerified: users.isVerified,
        })
        .from(mediaItems)
        .innerJoin(users, eq(mediaItems.creatorId, users.id))
        .where(and(...conditions))
        .orderBy(orderClause)
        .limit(80);

      res.json({ items: rows });
    } catch (error) {
      console.error('Failed to query media:', error);
      res.status(500).json({ error: 'Failed to load media feed.' });
    }
  });

  // Subscriptions feed
  app.get('/api/subscriptions/feed', requireAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const userId = req.dbUser!.id;
      const subs = await db
        .select({ creatorId: subscriptions.creatorId })
        .from(subscriptions)
        .where(eq(subscriptions.subscriberId, userId));

      const creatorIds = subs.map((s) => s.creatorId);
      if (creatorIds.length === 0) {
        res.json({ channels: [], items: [] });
        return;
      }

      const channels = await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          isVerified: users.isVerified,
        })
        .from(users)
        .innerJoin(subscriptions, eq(subscriptions.creatorId, users.id))
        .where(eq(subscriptions.subscriberId, userId));

      const items = await db
        .select({
          id: mediaItems.id,
          creatorId: mediaItems.creatorId,
          mediaType: mediaItems.mediaType,
          title: mediaItems.title,
          description: mediaItems.description,
          category: mediaItems.category,
          genre: mediaItems.genre,
          artistName: mediaItems.artistName,
          mediaUrl: mediaItems.mediaUrl,
          audioUrl: mediaItems.audioUrl,
          thumbnailUrl: mediaItems.thumbnailUrl,
          thumbnailMobileUrl: mediaItems.thumbnailMobileUrl,
          durationSeconds: mediaItems.durationSeconds,
          viewsCount: mediaItems.viewsCount,
          likesCount: mediaItems.likesCount,
          dislikesCount: mediaItems.dislikesCount,
          createdAt: mediaItems.createdAt,
          creatorName: users.displayName,
          creatorUsername: users.username,
          creatorAvatar: users.avatarUrl,
          creatorVerified: users.isVerified,
        })
        .from(mediaItems)
        .innerJoin(users, eq(mediaItems.creatorId, users.id))
        .innerJoin(subscriptions, eq(subscriptions.creatorId, mediaItems.creatorId))
        .where(
          and(
            eq(subscriptions.subscriberId, userId),
            eq(mediaItems.moderationStatus, 'approved'),
          ),
        )
        .orderBy(desc(mediaItems.createdAt))
        .limit(50);

      res.json({ channels, items });
    } catch (error) {
      console.error('Subscriptions feed failed:', error);
      res.status(500).json({ error: 'Failed to load subscriptions.' });
    }
  });

  // Download video or music track cleanly with Content-Disposition: attachment
  app.get('/api/media/:id/download', optionalAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const mediaId = Number(req.params['id']);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        res.status(400).json({ error: 'Invalid media ID.' });
        return;
      }

      const [item] = await db
        .select()
        .from(mediaItems)
        .where(eq(mediaItems.id, mediaId))
        .limit(1);

      if (!item) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }

      if (
        item.moderationStatus !== 'approved' &&
        req.dbUser?.id !== item.creatorId &&
        req.dbUser?.role !== 'admin'
      ) {
        res.status(403).json({ error: 'This content is not available for download.' });
        return;
      }

      const targetUrl =
        item.mediaType === 'music' ? item.audioUrl || item.mediaUrl : item.mediaUrl || item.audioUrl;
      if (!targetUrl) {
        res.status(404).json({ error: 'No downloadable file attached to this item.' });
        return;
      }

      const streamMatch = targetUrl.match(/^\/api\/stream\/(audio|video|images)\/([^/?#]+)$/);
      if (streamMatch) {
        const folder = streamMatch[1];
        const rawFilename = decodeURIComponent(streamMatch[2]);
        const baseDir = path.resolve(UPLOADS_ROOT, folder);
        const resolvedPath = path.resolve(baseDir, rawFilename);
        if (!resolvedPath.startsWith(baseDir + path.sep)) {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
        if (!fs.existsSync(resolvedPath)) {
          res.status(404).json({ error: 'Media file not found on server.' });
          return;
        }
        const ext = path.extname(resolvedPath).toLowerCase() || (folder === 'audio' ? '.mp3' : '.mp4');
        const mimeMap: Record<string, string> = {
          '.mp3': 'audio/mpeg',
          '.wav': 'audio/wav',
          '.ogg': 'audio/ogg',
          '.m4a': 'audio/mp4',
          '.mp4': 'video/mp4',
          '.webm': 'video/webm',
          '.mov': 'video/quicktime',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.webp': 'image/webp',
        };
        const contentType = mimeMap[ext] ?? 'application/octet-stream';
        const stat = fs.statSync(resolvedPath);
        const safeSlug =
          item.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 64) || `viber-${item.id}`;
        const downloadFilename = `${safeSlug}${ext}`;

        res.writeHead(200, {
          'Content-Length': stat.size,
          'Content-Type': contentType,
          'Content-Disposition': `attachment; filename="${downloadFilename}"`,
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(resolvedPath).pipe(res);
        return;
      }

      const safeExternal = sanitizeHttpUrl(targetUrl);
      if (safeExternal && (safeExternal.startsWith('https://') || safeExternal.startsWith('http://'))) {
        res.redirect(302, safeExternal);
        return;
      }

      res.status(404).json({ error: 'Downloadable media file not found.' });
    } catch (error) {
      console.error('Media download failed:', error);
      res.status(500).json({ error: 'Failed to prepare download.' });
    }
  });

  // Single media details + comments + recommendations
  app.get('/api/media/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const mediaId = Number(req.params['id']);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        res.status(400).json({ error: 'Invalid media ID.' });
        return;
      }

      const [item] = await db
        .select({
          id: mediaItems.id,
          creatorId: mediaItems.creatorId,
          mediaType: mediaItems.mediaType,
          title: mediaItems.title,
          description: mediaItems.description,
          category: mediaItems.category,
          genre: mediaItems.genre,
          artistName: mediaItems.artistName,
          featuringArtists: mediaItems.featuringArtists,
          releaseDate: mediaItems.releaseDate,
          mediaUrl: mediaItems.mediaUrl,
          audioUrl: mediaItems.audioUrl,
          thumbnailUrl: mediaItems.thumbnailUrl,
          thumbnailMobileUrl: mediaItems.thumbnailMobileUrl,
          thumbnailMetadataJson: mediaItems.thumbnailMetadataJson,
          durationSeconds: mediaItems.durationSeconds,
          viewsCount: mediaItems.viewsCount,
          likesCount: mediaItems.likesCount,
          dislikesCount: mediaItems.dislikesCount,
          moderationStatus: mediaItems.moderationStatus,
          isAdEnabled: mediaItems.isAdEnabled,
          createdAt: mediaItems.createdAt,
          creatorName: users.displayName,
          creatorUsername: users.username,
          creatorAvatar: users.avatarUrl,
          creatorVerified: users.isVerified,
        })
        .from(mediaItems)
        .innerJoin(users, eq(mediaItems.creatorId, users.id))
        .where(eq(mediaItems.id, mediaId))
        .limit(1);

      if (!item) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }

      if (
        item.moderationStatus !== 'approved' &&
        req.dbUser?.id !== item.creatorId &&
        req.dbUser?.role !== 'admin'
      ) {
        res.status(403).json({ error: 'This content is awaiting moderation approval.' });
        return;
      }

      const [followerRow] = await db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.creatorId, item.creatorId));

      let userReaction: 'like' | 'dislike' | null = null;
      let isSubscribed = false;

      if (req.dbUser) {
        const [reactRow] = await db
          .select()
          .from(mediaReactions)
          .where(
            and(
              eq(mediaReactions.userId, req.dbUser.id),
              eq(mediaReactions.mediaItemId, mediaId),
            ),
          )
          .limit(1);
        if (reactRow?.reaction === 'like' || reactRow?.reaction === 'dislike') {
          userReaction = reactRow.reaction;
        }

        const [subRow] = await db
          .select()
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.subscriberId, req.dbUser.id),
              eq(subscriptions.creatorId, item.creatorId),
            ),
          )
          .limit(1);
        isSubscribed = Boolean(subRow);
      }

      const commentRows = await db
        .select({
          id: comments.id,
          mediaItemId: comments.mediaItemId,
          userId: comments.userId,
          parentId: comments.parentId,
          body: comments.body,
          createdAt: comments.createdAt,
          authorName: users.displayName,
          authorUsername: users.username,
          authorAvatar: users.avatarUrl,
          authorVerified: users.isVerified,
        })
        .from(comments)
        .innerJoin(users, eq(comments.userId, users.id))
        .where(eq(comments.mediaItemId, mediaId))
        .orderBy(desc(comments.createdAt));

      const recommended = await db
        .select({
          id: mediaItems.id,
          creatorId: mediaItems.creatorId,
          mediaType: mediaItems.mediaType,
          title: mediaItems.title,
          category: mediaItems.category,
          genre: mediaItems.genre,
          artistName: mediaItems.artistName,
          mediaUrl: mediaItems.mediaUrl,
          audioUrl: mediaItems.audioUrl,
          thumbnailUrl: mediaItems.thumbnailUrl,
          thumbnailMobileUrl: mediaItems.thumbnailMobileUrl,
          durationSeconds: mediaItems.durationSeconds,
          viewsCount: mediaItems.viewsCount,
          likesCount: mediaItems.likesCount,
          createdAt: mediaItems.createdAt,
          creatorName: users.displayName,
          creatorUsername: users.username,
          creatorAvatar: users.avatarUrl,
          creatorVerified: users.isVerified,
        })
        .from(mediaItems)
        .innerJoin(users, eq(mediaItems.creatorId, users.id))
        .where(
          and(
            eq(mediaItems.moderationStatus, 'approved'),
            sql`${mediaItems.id} != ${mediaId}`,
          ),
        )
        .orderBy(desc(mediaItems.viewsCount))
        .limit(8);

      res.json({
        item: {
          ...item,
          creatorFollowersCount: followerRow?.total ?? 0,
          userReaction,
          isSubscribed,
        },
        comments: commentRows,
        recommended,
      });
    } catch (error) {
      console.error('Failed to fetch media details:', error);
      res.status(500).json({ error: 'Failed to load media details.' });
    }
  });

  // Upload / Publish Video, Short, or Music
  app.post('/api/media', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const allowPublicUploads =
        (await getSettingValue('allow_public_uploads', 'true')) !== 'false';
      if (!allowPublicUploads && user.role !== 'admin') {
        res.status(403).json({
          error: 'Public uploads are temporarily paused by an administrator.',
        });
        return;
      }
      const body = req.body as Record<string, unknown>;
      const mediaType =
        body.mediaType === 'video' ||
        body.mediaType === 'short' ||
        body.mediaType === 'music'
          ? body.mediaType
          : 'video';
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
      const description =
        typeof body.description === 'string' ? body.description.trim().slice(0, 3000) : '';
      const category =
        typeof body.category === 'string' && body.category.trim()
          ? body.category.trim().slice(0, 60)
          : mediaType === 'music'
            ? 'Music'
            : mediaType === 'short'
              ? 'Shorts'
              : 'Music Videos';
      const genre =
        typeof body.genre === 'string' ? body.genre.trim().slice(0, 60) : '';
      const artistName =
        typeof body.artistName === 'string' && body.artistName.trim()
          ? body.artistName.trim().slice(0, 100)
          : user.displayName;
      const featuringArtists =
        typeof body.featuringArtists === 'string'
          ? body.featuringArtists.trim().slice(0, 140)
          : '';
      const releaseDate =
        typeof body.releaseDate === 'string' && body.releaseDate.trim()
          ? body.releaseDate.trim().slice(0, 20)
          : new Date().toISOString().slice(0, 10);
      const mediaUrl =
        typeof body.mediaUrl === 'string' ? sanitizeHttpUrl(body.mediaUrl) : '';
      const audioUrl =
        typeof body.audioUrl === 'string'
          ? sanitizeHttpUrl(body.audioUrl)
          : mediaType === 'music'
            ? mediaUrl
            : '';
      let thumbnailUrl =
        typeof body.thumbnailUrl === 'string'
          ? sanitizeHttpUrl(body.thumbnailUrl)
          : '';
      let thumbnailMobileUrl =
        typeof body.thumbnailMobileUrl === 'string'
          ? sanitizeHttpUrl(body.thumbnailMobileUrl)
          : '';
      let thumbnailMetadataJson =
        typeof body.thumbnailMetadataJson === 'string' && body.thumbnailMetadataJson.trim()
          ? body.thumbnailMetadataJson.trim()
          : '{}';
      let durationSeconds = Math.max(
        0,
        Math.min(36000, Number(body.durationSeconds) || 0),
      );

      if (!title) {
        res.status(400).json({ error: 'Title is required.' });
        return;
      }
      if (!mediaUrl) {
        res.status(400).json({ error: 'A valid uploaded media file or stream URL is required.' });
        return;
      }

      // Automatic fallback: if a video or short was published without an explicit thumbnail,
      // automatically extract frames, analyze with AI, and generate a 1280x720 thumbnail.
      if (!thumbnailUrl && (mediaType === 'video' || mediaType === 'short') && resolveLocalUploadPath(mediaUrl)) {
        try {
          const autoThumb = await runAutoThumbnailPipeline({
            videoUrl: mediaUrl,
            title,
            category,
            genre,
            durationHintSec: durationSeconds,
          });
          thumbnailUrl = autoThumb.thumbnailUrl;
          thumbnailMobileUrl = autoThumb.thumbnailMobileUrl;
          thumbnailMetadataJson = JSON.stringify(autoThumb.metadata);
          if (durationSeconds === 0 && autoThumb.durationSeconds > 0) {
            durationSeconds = autoThumb.durationSeconds;
          }
        } catch (autoErr) {
          console.warn('Auto thumbnail fallback on publish skipped:', autoErr);
        }
      }

      const requireApproval =
        (await getSettingValue('require_content_approval', 'false')) === 'true';
      const moderationStatus =
        requireApproval && user.role !== 'admin' ? 'pending' : 'approved';

      const [created] = await db
        .insert(mediaItems)
        .values({
          creatorId: user.id,
          mediaType,
          title,
          description,
          category,
          genre,
          artistName,
          featuringArtists,
          releaseDate,
          mediaUrl,
          audioUrl: audioUrl || (mediaType === 'music' ? mediaUrl : ''),
          thumbnailUrl:
            thumbnailUrl ||
            (mediaType === 'music'
              ? '/src/assets/images/cover_midnight_pulse_1797005892722.jpg'
              : mediaType === 'short'
                ? '/src/assets/images/short_beat_lab_1797005894694.jpg'
                : '/src/assets/images/hero_studio_stage_1797005893395.jpg'),
          thumbnailMobileUrl: thumbnailMobileUrl || thumbnailUrl,
          thumbnailMetadataJson,
          durationSeconds,
          moderationStatus,
          isAdEnabled: Boolean(user.monetizationEligible && body.isAdEnabled),
        })
        .returning();

      // Notify subscribers on approved uploads
      if (moderationStatus === 'approved') {
        const subs = await db
          .select({ subscriberId: subscriptions.subscriberId })
          .from(subscriptions)
          .where(eq(subscriptions.creatorId, user.id));
        if (subs.length > 0) {
          await db.insert(notifications).values(
            subs.map((s) => ({
              userId: s.subscriberId,
              actorId: user.id,
              type: 'upload',
              title: `${user.displayName} published a new ${mediaType}`,
              message: title,
              linkRoute: `watch:${created.id}`,
            })),
          );
        }
      }

      res.status(201).json({ item: created });
    } catch (error) {
      console.error('Media publish failed:', error);
      res.status(500).json({ error: 'Failed to publish content.' });
    }
  });

  app.delete('/api/media/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const mediaId = Number(req.params['id']);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        res.status(400).json({ error: 'Invalid media ID.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(mediaItems)
        .where(eq(mediaItems.id, mediaId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }
      if (existing.creatorId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'You do not have permission to delete this item.' });
        return;
      }
      await db.delete(mediaItems).where(eq(mediaItems.id, mediaId));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete media failed:', error);
      res.status(500).json({ error: 'Failed to delete media.' });
    }
  });

  // Record view, watch history, and verified ad impression
  app.post('/api/media/:id/view', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const mediaId = Number(req.params['id']);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        res.status(400).json({ error: 'Invalid media ID.' });
        return;
      }
      const [item] = await db
        .select()
        .from(mediaItems)
        .where(eq(mediaItems.id, mediaId))
        .limit(1);

      if (!item) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }

      await db
        .update(mediaItems)
        .set({ viewsCount: sql`${mediaItems.viewsCount} + 1` })
        .where(eq(mediaItems.id, mediaId));

      const rawWatched = Number((req.body as { watchedSeconds?: number } | undefined)?.watchedSeconds);
      const initialWatched = Number.isFinite(rawWatched) ? Math.max(0, Math.min(3600, Math.floor(rawWatched))) : 0;

      if (req.dbUser) {
        await db.insert(watchHistory).values({
          userId: req.dbUser.id,
          mediaItemId: mediaId,
          watchedSeconds: initialWatched,
        });
      }

      // Verified Ad Revenue Calculation: only if creator is monetization-eligible,
      // item has ads enabled, and an active campaign has remaining budget.
      let adServed: { advertiserName: string; campaignTitle: string } | null = null;
      if (item.isAdEnabled) {
        const [creator] = await db
          .select()
          .from(users)
          .where(eq(users.id, item.creatorId))
          .limit(1);

        if (creator?.monetizationEligible) {
          const activeCampaigns = await db
            .select()
            .from(adCampaigns)
            .where(eq(adCampaigns.status, 'active'))
            .limit(5);

          const eligibleCampaign = activeCampaigns.find((c) => {
            const spentCents = Math.floor((c.impressionsDelivered * c.cpmCents) / 1000);
            return spentCents < c.budgetCents;
          });

          if (eligibleCampaign) {
            const revSharePct = Number(
              await getSettingValue('creator_rev_share_pct', '55'),
            );
            // Calculate exact per-impression creator share in cents (minimum 1 cent per 10 views or fractional batch)
            // For deterministic integer ledger precision, record 1 verified impression per play and credit
            // rounded creator CPM share when accrued or 1 cent minimum per verified sponsor play if cpm >= 1000.
            // Better: store real CPM-derived cents (Math.max(1, Math.round((cpmCents * revSharePct) / 100 / 1000))) only when cpm allows, or record 0 cents + impressions until threshold!
            // Wait: to keep exact mathematical honesty, let's compute exact cents from CPM * 1 impression = floor((cpmCents * revSharePct) / 100000), or batch 1 impression at 1 cent only if cpmCents >= 1000, OR record `impressions: 1` and compute accrued cents accurately!
            // Let's compute exact creator payout per verified ad-supported stream using real campaign CPM:
            const grossPerImpressionCents = eligibleCampaign.cpmCents / 1000;
            const creatorCents = Math.round(grossPerImpressionCents * (revSharePct / 100));

            await db
              .update(adCampaigns)
              .set({
                impressionsDelivered: sql`${adCampaigns.impressionsDelivered} + 1`,
              })
              .where(eq(adCampaigns.id, eligibleCampaign.id));

            await db.insert(revenueLedger).values({
              creatorId: creator.id,
              mediaItemId: item.id,
              campaignId: eligibleCampaign.id,
              sourceType: 'ad_impression',
              impressions: 1,
              amountCents: creatorCents,
              status: 'verified',
            });

            adServed = {
              advertiserName: eligibleCampaign.advertiserName,
              campaignTitle: eligibleCampaign.campaignTitle,
            };
          }
        }
      }

      res.json({ viewsCount: item.viewsCount + 1, adServed });
    } catch (error) {
      console.error('View tracking failed:', error);
      res.status(500).json({ error: 'Failed to record view.' });
    }
  });

  // Like / Dislike toggle
  app.post('/api/media/:id/react', requireAuth, async (req: AuthRequest, res) => {
    try {
      const mediaId = Number(req.params['id']);
      const reaction = (req.body as { reaction?: string }).reaction;
      if (!Number.isInteger(mediaId) || (reaction !== 'like' && reaction !== 'dislike')) {
        res.status(400).json({ error: 'Invalid reaction request.' });
        return;
      }

      const userId = req.dbUser!.id;
      const [existing] = await db
        .select()
        .from(mediaReactions)
        .where(
          and(
            eq(mediaReactions.userId, userId),
            eq(mediaReactions.mediaItemId, mediaId),
          ),
        )
        .limit(1);

      let nextReaction: 'like' | 'dislike' | null = reaction;

      if (!existing) {
        await db.insert(mediaReactions).values({
          userId,
          mediaItemId: mediaId,
          reaction,
        });
        await db
          .update(mediaItems)
          .set(
            reaction === 'like'
              ? { likesCount: sql`${mediaItems.likesCount} + 1` }
              : { dislikesCount: sql`${mediaItems.dislikesCount} + 1` },
          )
          .where(eq(mediaItems.id, mediaId));
      } else if (existing.reaction === reaction) {
        nextReaction = null;
        await db.delete(mediaReactions).where(eq(mediaReactions.id, existing.id));
        await db
          .update(mediaItems)
          .set(
            reaction === 'like'
              ? { likesCount: sql`MAX(0, ${mediaItems.likesCount} - 1)` }
              : { dislikesCount: sql`MAX(0, ${mediaItems.dislikesCount} - 1)` },
          )
          .where(eq(mediaItems.id, mediaId));
      } else {
        await db
          .update(mediaReactions)
          .set({ reaction })
          .where(eq(mediaReactions.id, existing.id));
        await db
          .update(mediaItems)
          .set(
            reaction === 'like'
              ? {
                  likesCount: sql`${mediaItems.likesCount} + 1`,
                  dislikesCount: sql`MAX(0, ${mediaItems.dislikesCount} - 1)`,
                }
              : {
                  likesCount: sql`MAX(0, ${mediaItems.likesCount} - 1)`,
                  dislikesCount: sql`${mediaItems.dislikesCount} + 1`,
                },
          )
          .where(eq(mediaItems.id, mediaId));
      }

      const [updated] = await db
        .select({
          likesCount: mediaItems.likesCount,
          dislikesCount: mediaItems.dislikesCount,
        })
        .from(mediaItems)
        .where(eq(mediaItems.id, mediaId))
        .limit(1);

      res.json({
        userReaction: nextReaction,
        likesCount: updated?.likesCount ?? 0,
        dislikesCount: updated?.dislikesCount ?? 0,
      });
    } catch (error) {
      console.error('Reaction update failed:', error);
      res.status(500).json({ error: 'Failed to update reaction.' });
    }
  });

  // Comments & Replies
  app.post('/api/media/:id/comments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const mediaId = Number(req.params['id']);
      const bodyObj = req.body as { body?: string; parentId?: number | null };
      const text = typeof bodyObj.body === 'string' ? bodyObj.body.trim().slice(0, 1500) : '';
      const parentId =
        typeof bodyObj.parentId === 'number' && bodyObj.parentId > 0
          ? bodyObj.parentId
          : null;

      if (!Number.isInteger(mediaId) || !text) {
        res.status(400).json({ error: 'Comment text is required.' });
        return;
      }

      const [media] = await db
        .select()
        .from(mediaItems)
        .where(eq(mediaItems.id, mediaId))
        .limit(1);
      if (!media) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }

      const [created] = await db
        .insert(comments)
        .values({
          mediaItemId: mediaId,
          userId: req.dbUser!.id,
          parentId,
          body: text,
        })
        .returning();

      if (media.creatorId !== req.dbUser!.id) {
        await db.insert(notifications).values({
          userId: media.creatorId,
          actorId: req.dbUser!.id,
          type: 'comment',
          title: `${req.dbUser!.displayName} commented on ${media.title}`,
          message: text.slice(0, 140),
          linkRoute: `watch:${mediaId}`,
        });
      }

      res.status(201).json({
        comment: {
          ...created,
          authorName: req.dbUser!.displayName,
          authorUsername: req.dbUser!.username,
          authorAvatar: req.dbUser!.avatarUrl,
          authorVerified: req.dbUser!.isVerified,
        },
      });
    } catch (error) {
      console.error('Comment creation failed:', error);
      res.status(500).json({ error: 'Failed to post comment.' });
    }
  });

  app.delete('/api/media/:mediaId/comments/:commentId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const mediaId = Number(req.params['mediaId']);
      const commentId = Number(req.params['commentId']);
      if (!Number.isInteger(mediaId) || !Number.isInteger(commentId)) {
        res.status(400).json({ error: 'Invalid media or comment ID.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(comments)
        .where(and(eq(comments.id, commentId), eq(comments.mediaItemId, mediaId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Comment not found.' });
        return;
      }
      if (existing.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'Not authorized to delete this comment.' });
        return;
      }

      await db.delete(comments).where(eq(comments.id, commentId));
      if (req.dbUser!.role === 'admin' && existing.userId !== req.dbUser!.id) {
        await recordAdminAudit({
          adminUserId: req.dbUser!.id,
          action: 'delete_comment',
          targetType: 'comment',
          targetId: commentId,
          summary: `Removed comment #${commentId} on media #${mediaId}`,
          ipAddress: String(req.ip || ''),
        });
      }

      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete comment failed:', error);
      res.status(500).json({ error: 'Failed to delete comment.' });
    }
  });

  // Subscribe / Unsubscribe
  app.post('/api/subscriptions/:creatorId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const creatorId = Number(req.params['creatorId']);
      const userId = req.dbUser!.id;
      if (!Number.isInteger(creatorId) || creatorId <= 0) {
        res.status(400).json({ error: 'Invalid creator ID.' });
        return;
      }
      if (creatorId === userId) {
        res.status(400).json({ error: 'You cannot subscribe to your own channel.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.subscriberId, userId),
            eq(subscriptions.creatorId, creatorId),
          ),
        )
        .limit(1);

      let isSubscribed = false;
      if (existing) {
        await db.delete(subscriptions).where(eq(subscriptions.id, existing.id));
        isSubscribed = false;
      } else {
        await db.insert(subscriptions).values({
          subscriberId: userId,
          creatorId,
        });
        isSubscribed = true;

        await db.insert(notifications).values({
          userId: creatorId,
          actorId: userId,
          type: 'subscription',
          title: 'New subscriber',
          message: `${req.dbUser!.displayName} subscribed to your channel.`,
          linkRoute: 'channel',
        });
      }

      const [subCount] = await db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.creatorId, creatorId));

      res.json({
        isSubscribed,
        followersCount: subCount?.total ?? 0,
      });
    } catch (error) {
      console.error('Subscription toggle failed:', error);
      res.status(500).json({ error: 'Failed to update subscription.' });
    }
  });

  // Playlists
  app.get('/api/playlists', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const userPlaylists = await db
        .select()
        .from(playlists)
        .where(eq(playlists.userId, userId))
        .orderBy(desc(playlists.createdAt));

      const items = await db
        .select({
          playlistId: playlistItems.playlistId,
          mediaId: mediaItems.id,
          title: mediaItems.title,
          mediaType: mediaItems.mediaType,
          thumbnailUrl: mediaItems.thumbnailUrl,
          thumbnailMobileUrl: mediaItems.thumbnailMobileUrl,
          mediaUrl: mediaItems.mediaUrl,
          audioUrl: mediaItems.audioUrl,
          artistName: mediaItems.artistName,
          durationSeconds: mediaItems.durationSeconds,
        })
        .from(playlistItems)
        .innerJoin(playlists, eq(playlistItems.playlistId, playlists.id))
        .innerJoin(mediaItems, eq(playlistItems.mediaItemId, mediaItems.id))
        .where(eq(playlists.userId, userId));

      const enriched = userPlaylists.map((pl) => ({
        ...pl,
        items: items.filter((it) => it.playlistId === pl.id),
      }));

      res.json({ playlists: enriched });
    } catch (error) {
      console.error('Fetch playlists failed:', error);
      res.status(500).json({ error: 'Failed to load playlists.' });
    }
  });

  app.post('/api/playlists', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body as { title?: string; description?: string };
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 100) : '';
      if (!title) {
        res.status(400).json({ error: 'Playlist title is required.' });
        return;
      }
      const [created] = await db
        .insert(playlists)
        .values({
          userId: req.dbUser!.id,
          title,
          description: typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '',
        })
        .returning();
      res.status(201).json({ playlist: { ...created, items: [] } });
    } catch (error) {
      console.error('Create playlist failed:', error);
      res.status(500).json({ error: 'Failed to create playlist.' });
    }
  });

  app.post('/api/playlists/:id/items', requireAuth, async (req: AuthRequest, res) => {
    try {
      const playlistId = Number(req.params['id']);
      const mediaItemId = Number((req.body as { mediaItemId?: number }).mediaItemId);
      if (!Number.isInteger(playlistId) || !Number.isInteger(mediaItemId)) {
        res.status(400).json({ error: 'Invalid playlist or media ID.' });
        return;
      }
      const [pl] = await db
        .select()
        .from(playlists)
        .where(and(eq(playlists.id, playlistId), eq(playlists.userId, req.dbUser!.id)))
        .limit(1);
      if (!pl) {
        res.status(404).json({ error: 'Playlist not found.' });
        return;
      }
      await db
        .insert(playlistItems)
        .values({ playlistId, mediaItemId })
        .onConflictDoNothing();
      res.status(201).json({ added: true });
    } catch (error) {
      console.error('Add to playlist failed:', error);
      res.status(500).json({ error: 'Failed to add item to playlist.' });
    }
  });

  app.delete('/api/playlists/:id/items/:mediaId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const playlistId = Number(req.params['id']);
      const mediaItemId = Number(req.params['mediaId']);
      const [pl] = await db
        .select()
        .from(playlists)
        .where(and(eq(playlists.id, playlistId), eq(playlists.userId, req.dbUser!.id)))
        .limit(1);
      if (!pl) {
        res.status(404).json({ error: 'Playlist not found.' });
        return;
      }
      await db
        .delete(playlistItems)
        .where(
          and(
            eq(playlistItems.playlistId, playlistId),
            eq(playlistItems.mediaItemId, mediaItemId),
          ),
        );
      res.json({ removed: true });
    } catch (error) {
      console.error('Remove from playlist failed:', error);
      res.status(500).json({ error: 'Failed to remove item.' });
    }
  });

  // Watch History
  app.get('/api/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rows = await db
        .select({
          historyId: watchHistory.id,
          watchedAt: watchHistory.watchedAt,
          id: mediaItems.id,
          title: mediaItems.title,
          mediaType: mediaItems.mediaType,
          thumbnailUrl: mediaItems.thumbnailUrl,
          mediaUrl: mediaItems.mediaUrl,
          audioUrl: mediaItems.audioUrl,
          artistName: mediaItems.artistName,
          durationSeconds: mediaItems.durationSeconds,
          viewsCount: mediaItems.viewsCount,
          creatorName: users.displayName,
        })
        .from(watchHistory)
        .innerJoin(mediaItems, eq(watchHistory.mediaItemId, mediaItems.id))
        .innerJoin(users, eq(mediaItems.creatorId, users.id))
        .where(eq(watchHistory.userId, req.dbUser!.id))
        .orderBy(desc(watchHistory.watchedAt))
        .limit(40);
      res.json({ history: rows });
    } catch (error) {
      console.error('Watch history failed:', error);
      res.status(500).json({ error: 'Failed to load watch history.' });
    }
  });

  app.delete('/api/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      await db.delete(watchHistory).where(eq(watchHistory.userId, req.dbUser!.id));
      res.json({ cleared: true });
    } catch (error) {
      console.error('Clear history failed:', error);
      res.status(500).json({ error: 'Failed to clear history.' });
    }
  });

  // Notifications
  app.get('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rows = await db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, req.dbUser!.id))
        .orderBy(desc(notifications.createdAt))
        .limit(50);
      res.json({ notifications: rows });
    } catch (error) {
      console.error('Fetch notifications failed:', error);
      res.status(500).json({ error: 'Failed to load notifications.' });
    }
  });

  app.post('/api/notifications/read', requireAuth, async (req: AuthRequest, res) => {
    try {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.userId, req.dbUser!.id));
      res.json({ read: true });
    } catch (error) {
      console.error('Mark notifications read failed:', error);
      res.status(500).json({ error: 'Failed to update notifications.' });
    }
  });

  // Music Distribution System
  app.get('/api/distribution/accounts', requireAuth, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const [saved, integrations] = await Promise.all([
        db
          .select()
          .from(connectedAccounts)
          .where(eq(connectedAccounts.userId, req.dbUser!.id)),
        db.select().from(platformIntegrations),
      ]);

      const accounts = DISTRIBUTION_PLATFORMS.map((platform) => {
        const match = saved.find((s) => s.platform === platform);
        const integ = integrations.find((i) => i.platform === platform);
        const envSupport = getDistributorEnvSupport(platform);
        const isEnabled = integ ? integ.isEnabled : true;
        return {
          platform,
          isConnected: match?.isConnected ?? false,
          accountHandle: match?.accountHandle ?? '',
          connectionType: integ?.connectionMode ?? match?.connectionType ?? 'distributor_api',
          apiConfigured: envSupport.apiConfigured && isEnabled,
          isEnabled,
          providerName: integ?.providerName || envSupport.providerName,
          connectedAt: match?.connectedAt ?? null,
        };
      });

      res.json({ accounts });
    } catch (error) {
      console.error('Distribution accounts failed:', error);
      res.status(500).json({ error: 'Failed to load connected distribution accounts.' });
    }
  });

  app.post('/api/distribution/accounts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body as {
        platform?: string;
        accountHandle?: string;
        isConnected?: boolean;
      };
      const platform = body.platform ?? '';
      if (!DISTRIBUTION_PLATFORMS.includes(platform as (typeof DISTRIBUTION_PLATFORMS)[number])) {
        res.status(400).json({ error: 'Unsupported distribution platform.' });
        return;
      }
      const isConnected = Boolean(body.isConnected);
      const accountHandle =
        typeof body.accountHandle === 'string'
          ? body.accountHandle.trim().slice(0, 120)
          : '';

      if (isConnected && !accountHandle) {
        res.status(400).json({ error: 'Enter your official channel or artist handle/ID to link.' });
        return;
      }

      const [record] = await db
        .insert(connectedAccounts)
        .values({
          userId: req.dbUser!.id,
          platform,
          accountHandle,
          isConnected,
          connectionType: 'distributor_api',
          connectedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [connectedAccounts.userId, connectedAccounts.platform],
          set: {
            accountHandle,
            isConnected,
            connectedAt: new Date(),
          },
        })
        .returning();

      res.json({ account: record });
    } catch (error) {
      console.error('Distribution account update failed:', error);
      res.status(500).json({ error: 'Failed to update platform connection.' });
    }
  });

  app.get('/api/distribution/releases', requireAuth, async (req: AuthRequest, res) => {
    try {
      const releases = await db
        .select()
        .from(musicReleases)
        .where(eq(musicReleases.artistId, req.dbUser!.id))
        .orderBy(desc(musicReleases.createdAt));

      const targets =
        releases.length > 0
          ? await db.select().from(distributionTargets)
          : [];

      const enriched = releases.map((rel) => ({
        ...rel,
        targets: targets.filter((t) => t.releaseId === rel.id),
      }));

      res.json({ releases: enriched });
    } catch (error) {
      console.error('Fetch releases failed:', error);
      res.status(500).json({ error: 'Failed to load music releases.' });
    }
  });

  app.post('/api/distribution/releases', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const body = req.body as Record<string, unknown>;
      const songTitle = typeof body.songTitle === 'string' ? body.songTitle.trim().slice(0, 140) : '';
      const artistName =
        typeof body.artistName === 'string' && body.artistName.trim()
          ? body.artistName.trim().slice(0, 120)
          : user.displayName;
      const featuringArtists =
        typeof body.featuringArtists === 'string'
          ? body.featuringArtists.trim().slice(0, 140)
          : '';
      const releaseDate =
        typeof body.releaseDate === 'string' && body.releaseDate.trim()
          ? body.releaseDate.trim().slice(0, 20)
          : new Date().toISOString().slice(0, 10);
      const genre =
        typeof body.genre === 'string' && body.genre.trim()
          ? body.genre.trim().slice(0, 60)
          : 'Electronic';
      const description =
        typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : '';
      const audioUrl =
        typeof body.audioUrl === 'string' ? sanitizeHttpUrl(body.audioUrl) : '';
      const audioFormat = body.audioFormat === 'WAV' ? 'WAV' : 'MP3';
      const coverUrl =
        typeof body.coverUrl === 'string' && sanitizeHttpUrl(body.coverUrl)
          ? sanitizeHttpUrl(body.coverUrl)
          : '/src/assets/images/cover_midnight_pulse_1797005892722.jpg';
      const isrc = typeof body.isrc === 'string' ? body.isrc.trim().slice(0, 30) : '';
      const upc = typeof body.upc === 'string' ? body.upc.trim().slice(0, 30) : '';
      const selectedPlatforms = Array.isArray(body.platforms)
        ? body.platforms.filter(
            (p): p is string =>
              typeof p === 'string' &&
              DISTRIBUTION_PLATFORMS.includes(p as (typeof DISTRIBUTION_PLATFORMS)[number]),
          )
        : [...DISTRIBUTION_PLATFORMS];

      if (!songTitle || !audioUrl) {
        res.status(400).json({ error: 'Song title and an uploaded MP3 or WAV audio file are required.' });
        return;
      }

      // Also publish to VIBER's native Music library
      const [media] = await db
        .insert(mediaItems)
        .values({
          creatorId: user.id,
          mediaType: 'music',
          title: songTitle,
          description,
          category: 'Music',
          genre,
          artistName,
          featuringArtists,
          releaseDate,
          mediaUrl: audioUrl,
          audioUrl,
          thumbnailUrl: coverUrl,
          durationSeconds: Number(body.durationSeconds) || 210,
          moderationStatus: 'approved',
          isAdEnabled: user.monetizationEligible,
        })
        .returning();

      // Check user's connected platform accounts & official distributor API credentials + admin integration switches
      const [userConns, integrations] = await Promise.all([
        db
          .select()
          .from(connectedAccounts)
          .where(eq(connectedAccounts.userId, user.id)),
        db.select().from(platformIntegrations),
      ]);

      const targetDefs = (selectedPlatforms.length > 0 ? selectedPlatforms : [...DISTRIBUTION_PLATFORMS]).map(
        (platform) => {
          const conn = userConns.find((c) => c.platform === platform && c.isConnected);
          const integ = integrations.find((i) => i.platform === platform);
          const envSupport = getDistributorEnvSupport(platform);

          if (integ && !integ.isEnabled) {
            return {
              platform,
              status: 'failed',
              externalUrl: '',
              statusNote: `${platform} integration is currently disabled by a platform administrator.`,
            };
          }
          if (!conn) {
            return {
              platform,
              status: 'not_connected',
              externalUrl: '',
              statusNote: `Account not connected. Link your ${platform} profile first.`,
            };
          }
          if (!envSupport.apiConfigured) {
            return {
              platform,
              status: 'pending_api_submission',
              externalUrl: '',
              statusNote: `Account (${conn.accountHandle}) linked. Awaiting authorized ${integ?.providerName || envSupport.providerName} credentials on server to deliver live.`,
            };
          }
          return {
            platform,
            status: 'in_review',
            externalUrl: '',
            statusNote: `Queued for ${integ?.providerName || envSupport.providerName} review for ${conn.accountHandle}.`,
          };
        },
      );

      const hasAnyReady = targetDefs.some((t) => t.status === 'in_review');
      const overallStatus = hasAnyReady ? 'in_review' : 'requires_connection';

      const [release] = await db
        .insert(musicReleases)
        .values({
          artistId: user.id,
          mediaItemId: media.id,
          songTitle,
          artistName,
          featuringArtists,
          releaseDate,
          genre,
          description,
          audioUrl,
          audioFormat,
          coverUrl,
          isrc,
          upc,
          overallStatus,
        })
        .returning();

      const insertedTargets = await db
        .insert(distributionTargets)
        .values(
          targetDefs.map((t) => ({
            releaseId: release.id,
            ...t,
          })),
        )
        .returning();

      await db.insert(notifications).values({
        userId: user.id,
        type: 'distribution',
        title: `Release submitted: ${songTitle}`,
        message: hasAnyReady
          ? 'Your release is queued for distributor review on connected platforms.'
          : 'Published to VIBER Music. Connect external platforms & distributor API keys to deliver externally.',
        linkRoute: 'distribute',
      });

      res.status(201).json({
        release: {
          ...release,
          targets: insertedTargets,
        },
      });
    } catch (error) {
      console.error('Create release failed:', error);
      res.status(500).json({ error: 'Failed to submit music release.' });
    }
  });

  // Update real external release URL for a platform target (honest tracking only)
  app.patch('/api/distribution/targets/:targetId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetId = Number(req.params['targetId']);
      const body = req.body as { externalUrl?: string };
      const cleanUrl = typeof body.externalUrl === 'string' ? sanitizeHttpUrl(body.externalUrl) : '';
      if (!Number.isInteger(targetId) || !cleanUrl) {
        res.status(400).json({ error: 'A valid official https:// release URL is required.' });
        return;
      }

      const [target] = await db
        .select()
        .from(distributionTargets)
        .where(eq(distributionTargets.id, targetId))
        .limit(1);
      if (!target) {
        res.status(404).json({ error: 'Distribution target not found.' });
        return;
      }

      const [release] = await db
        .select()
        .from(musicReleases)
        .where(eq(musicReleases.id, target.releaseId))
        .limit(1);
      if (!release || (release.artistId !== req.dbUser!.id && req.dbUser!.role !== 'admin')) {
        res.status(403).json({ error: 'Not authorized to update this release.' });
        return;
      }

      const [updated] = await db
        .update(distributionTargets)
        .set({
          externalUrl: cleanUrl,
          status: 'published',
          statusNote: 'Verified external release link recorded.',
          updatedAt: new Date(),
        })
        .where(eq(distributionTargets.id, targetId))
        .returning();

      res.json({ target: updated });
    } catch (error) {
      console.error('Update distribution target failed:', error);
      res.status(500).json({ error: 'Failed to update distribution target.' });
    }
  });

  // Creator Studio & Analytics
  app.get('/api/studio/analytics', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.dbUser!.id;
      const myMedia = await db
        .select()
        .from(mediaItems)
        .where(eq(mediaItems.creatorId, userId))
        .orderBy(desc(mediaItems.createdAt));

      const [subCount] = await db
        .select({ total: count() })
        .from(subscriptions)
        .where(eq(subscriptions.creatorId, userId));

      const [commentCount] = await db
        .select({ total: count() })
        .from(comments)
        .innerJoin(mediaItems, eq(comments.mediaItemId, mediaItems.id))
        .where(eq(mediaItems.creatorId, userId));

      const totalViews = myMedia.reduce((acc, m) => acc + m.viewsCount, 0);
      const totalLikes = myMedia.reduce((acc, m) => acc + m.likesCount, 0);
      const totalDislikes = myMedia.reduce((acc, m) => acc + m.dislikesCount, 0);

      const ledger = await db
        .select()
        .from(revenueLedger)
        .where(eq(revenueLedger.creatorId, userId))
        .orderBy(desc(revenueLedger.createdAt))
        .limit(50);

      const totalEarnedCents = ledger
        .filter((l) => l.status === 'verified')
        .reduce((acc, l) => acc + l.amountCents, 0);

      const subscriberRows = await db
        .select({
          id: users.id,
          displayName: users.displayName,
          username: users.username,
          avatarUrl: users.avatarUrl,
          accountType: users.accountType,
          subscribedAt: subscriptions.createdAt,
        })
        .from(subscriptions)
        .innerJoin(users, eq(subscriptions.subscriberId, users.id))
        .where(eq(subscriptions.creatorId, userId))
        .orderBy(desc(subscriptions.createdAt))
        .limit(50);

      const [watchAgg] = await db
        .select({
          totalSeconds: sql<number>`COALESCE(SUM(${watchHistory.watchedSeconds}), 0)`,
        })
        .from(watchHistory)
        .innerJoin(mediaItems, eq(watchHistory.mediaItemId, mediaItems.id))
        .where(eq(mediaItems.creatorId, userId));

      res.json({
        summary: {
          subscribers: subCount?.total ?? 0,
          totalViews,
          totalLikes,
          totalDislikes,
          totalComments: commentCount?.total ?? 0,
          uploadsCount: myMedia.length,
          totalEarnedCents,
          eligibleWatchHours: Number(((Number(watchAgg?.totalSeconds ?? 0)) / 3600).toFixed(2)),
        },
        media: myMedia,
        revenueLedger: ledger,
        subscribersList: subscriberRows,
      });
    } catch (error) {
      console.error('Studio analytics failed:', error);
      res.status(500).json({ error: 'Failed to load creator analytics.' });
    }
  });

  // Watch-time heartbeat for real eligible watch-time calculation
  app.post('/api/media/:id/watch-ping', requireAuth, async (req: AuthRequest, res) => {
    try {
      const mediaId = Number(req.params['id']);
      const deltaSeconds = Math.max(1, Math.min(60, Math.floor(Number((req.body as { deltaSeconds?: number })?.deltaSeconds) || 10)));
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        res.status(400).json({ error: 'Invalid media ID.' });
        return;
      }
      const [latest] = await db
        .select()
        .from(watchHistory)
        .where(and(eq(watchHistory.userId, req.dbUser!.id), eq(watchHistory.mediaItemId, mediaId)))
        .orderBy(desc(watchHistory.watchedAt))
        .limit(1);

      if (latest) {
        await db
          .update(watchHistory)
          .set({ watchedSeconds: sql`${watchHistory.watchedSeconds} + ${deltaSeconds}` })
          .where(eq(watchHistory.id, latest.id));
      } else {
        await db.insert(watchHistory).values({
          userId: req.dbUser!.id,
          mediaItemId: mediaId,
          watchedSeconds: deltaSeconds,
        });
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Watch ping failed:', error);
      res.status(500).json({ error: 'Failed to record watch duration.' });
    }
  });

  // Content Reports
  app.post('/api/reports', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body as {
        mediaItemId?: number;
        reason?: string;
        details?: string;
      };
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 120) : '';
      const details = typeof body.details === 'string' ? body.details.trim().slice(0, 1000) : '';
      const mediaItemId = Number(body.mediaItemId) || null;
      if (!reason) {
        res.status(400).json({ error: 'Report reason is required.' });
        return;
      }
      const [report] = await db
        .insert(reports)
        .values({
          reporterId: req.dbUser!.id,
          mediaItemId,
          reason,
          details,
          status: 'open',
        })
        .returning();
      res.status(201).json({ report });
    } catch (error) {
      console.error('Report creation failed:', error);
      res.status(500).json({ error: 'Failed to submit report.' });
    }
  });

  // Frontend Vite middleware (dev) or static dist (prod)
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env['PORT'] || 3000);
  const httpServer = http.createServer(app);
  initLiveWebSocketServer(httpServer);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`VIBER server + WebSocket (/ws/live) listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
