import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { mediaItems, uploadedAssets } from '../db/schema.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  renderThumbnail16x9,
  resolveLocalUploadPath,
  runAutoThumbnailPipeline,
} from '../lib/thumbnail-generator.ts';
import type {
  ThumbnailDesignConfig,
  ThumbnailGenerationMetadata,
  ThumbnailStylePreset,
  ThumbnailTextPosition,
} from '../types/viber.ts';

const router = Router();

const VALID_PRESETS: ThumbnailStylePreset[] = [
  'cinematic_bold',
  'editorial_minimal',
  'neon_accent',
  'magazine_split',
];

const VALID_POSITIONS: ThumbnailTextPosition[] = [
  'bottom-left',
  'bottom-center',
  'top-left',
];

async function recordGeneratedThumbnailAsset(
  userId: number,
  url: string,
  width: number,
  height: number,
) {
  try {
    const filePath = resolveLocalUploadPath(url);
    if (!filePath || !fs.existsSync(filePath)) return;
    const filename = path.basename(filePath);
    const stat = fs.statSync(filePath);
    await db
      .insert(uploadedAssets)
      .values({
        userId,
        folder: 'images',
        filename,
        originalName: filename,
        url,
        mimeType: 'image/webp',
        format: 'WEBP',
        sizeBytes: stat.size,
        purpose: 'thumbnail',
        width,
        height,
      })
      .onConflictDoNothing();
  } catch (err) {
    console.warn('Thumbnail asset indexing skipped:', err);
  }
}

function sanitizeDesignInput(raw: Record<string, unknown>): ThumbnailDesignConfig {
  const baseImageUrl =
    typeof raw.baseImageUrl === 'string' ? raw.baseImageUrl.trim() : '';
  const titleText =
    typeof raw.titleText === 'string' ? raw.titleText.trim().slice(0, 120) : '';
  const subtitleTag =
    typeof raw.subtitleTag === 'string' ? raw.subtitleTag.trim().slice(0, 28) : '';
  const stylePreset = VALID_PRESETS.includes(raw.stylePreset as ThumbnailStylePreset)
    ? (raw.stylePreset as ThumbnailStylePreset)
    : 'cinematic_bold';
  const textPosition = VALID_POSITIONS.includes(raw.textPosition as ThumbnailTextPosition)
    ? (raw.textPosition as ThumbnailTextPosition)
    : 'bottom-left';
  const accentColor =
    typeof raw.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.accentColor.trim())
      ? raw.accentColor.trim().toUpperCase()
      : '#EF4444';
  const showTextOverlay = raw.showTextOverlay !== false;
  const isCustomUpload = Boolean(raw.isCustomUpload);

  return {
    baseImageUrl,
    titleText,
    subtitleTag,
    stylePreset,
    accentColor,
    textPosition,
    showTextOverlay,
    isCustomUpload,
  };
}

// Automatically extract frames, pick best frame with Gemini AI, and render 1280x720 + 640x360 WebP
router.post('/thumbnails/auto', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const videoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const genre = typeof body.genre === 'string' ? body.genre.trim() : '';
    const durationHintSec = Number(body.durationHintSec) || 0;

    if (!videoUrl || !resolveLocalUploadPath(videoUrl)) {
      res.status(400).json({ error: 'A valid uploaded video URL is required.' });
      return;
    }

    const result = await runAutoThumbnailPipeline({
      videoUrl,
      title,
      category,
      genre,
      durationHintSec,
    });

    await recordGeneratedThumbnailAsset(
      req.dbUser!.id,
      result.thumbnailUrl,
      result.metadata.width,
      result.metadata.height,
    );

    res.json({
      thumbnailUrl: result.thumbnailUrl,
      thumbnailMobileUrl: result.thumbnailMobileUrl,
      durationSeconds: result.durationSeconds,
      metadata: result.metadata,
    });
  } catch (error: unknown) {
    console.error('Auto thumbnail generation failed:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to generate thumbnail automatically.',
    });
  }
});

// Re-render 1280x720 + 640x360 WebP with customized frame, title text, style, or custom image
router.post('/thumbnails/render', requireAuth, async (req: AuthRequest, res) => {
  try {
    const design = sanitizeDesignInput(req.body as Record<string, unknown>);
    if (!design.baseImageUrl || !resolveLocalUploadPath(design.baseImageUrl)) {
      res.status(400).json({ error: 'Valid base frame or uploaded image URL is required.' });
      return;
    }

    const rendered = await renderThumbnail16x9(design);
    await recordGeneratedThumbnailAsset(
      req.dbUser!.id,
      rendered.thumbnailUrl,
      rendered.width,
      rendered.height,
    );
    res.json({
      thumbnailUrl: rendered.thumbnailUrl,
      thumbnailMobileUrl: rendered.thumbnailMobileUrl,
      width: rendered.width,
      height: rendered.height,
      design,
    });
  } catch (error: unknown) {
    console.error('Thumbnail render failed:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to render thumbnail.',
    });
  }
});

// Save updated thumbnail & metadata for an existing published video
router.patch('/media/:id/thumbnail', requireAuth, async (req: AuthRequest, res) => {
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
      res.status(403).json({ error: 'You do not have permission to edit this thumbnail.' });
      return;
    }

    const body = req.body as {
      thumbnailUrl?: string;
      thumbnailMobileUrl?: string;
      metadata?: ThumbnailGenerationMetadata;
    };

    const nextThumb =
      typeof body.thumbnailUrl === 'string' && resolveLocalUploadPath(body.thumbnailUrl.trim())
        ? body.thumbnailUrl.trim()
        : '';

    if (!nextThumb) {
      res.status(400).json({ error: 'A valid generated or uploaded thumbnail URL is required.' });
      return;
    }

    const nextMobile =
      typeof body.thumbnailMobileUrl === 'string' &&
      resolveLocalUploadPath(body.thumbnailMobileUrl.trim())
        ? body.thumbnailMobileUrl.trim()
        : nextThumb;

    const nextMetaJson = body.metadata
      ? JSON.stringify(body.metadata)
      : existing.thumbnailMetadataJson;

    const [updated] = await db
      .update(mediaItems)
      .set({
        thumbnailUrl: nextThumb,
        thumbnailMobileUrl: nextMobile,
        thumbnailMetadataJson: nextMetaJson,
      })
      .where(eq(mediaItems.id, mediaId))
      .returning();

    res.json({ item: updated });
  } catch (error) {
    console.error('Save thumbnail failed:', error);
    res.status(500).json({ error: 'Failed to save video thumbnail.' });
  }
});

// Extract frames + AI-select + regenerate 16:9 thumbnail for an existing video
router.post('/media/:id/thumbnail/regenerate', requireAuth, async (req: AuthRequest, res) => {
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
      res.status(403).json({ error: 'You do not have permission to regenerate this thumbnail.' });
      return;
    }

    const result = await runAutoThumbnailPipeline({
      videoUrl: existing.mediaUrl,
      title: existing.title,
      category: existing.category,
      genre: existing.genre,
      durationHintSec: existing.durationSeconds,
    });

    const [updated] = await db
      .update(mediaItems)
      .set({
        thumbnailUrl: result.thumbnailUrl,
        thumbnailMobileUrl: result.thumbnailMobileUrl,
        thumbnailMetadataJson: JSON.stringify(result.metadata),
        durationSeconds:
          existing.durationSeconds > 0 ? existing.durationSeconds : result.durationSeconds,
      })
      .where(eq(mediaItems.id, mediaId))
      .returning();

    res.json({
      item: updated,
      metadata: result.metadata,
    });
  } catch (error: unknown) {
    console.error('Regenerate thumbnail failed:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to regenerate thumbnail.',
    });
  }
});

export default router;
