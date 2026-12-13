import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  ThumbnailCandidateFrame,
  ThumbnailDesignConfig,
  ThumbnailGenerationMetadata,
  ThumbnailStylePreset,
  ThumbnailTextPosition,
} from '../types/viber.ts';

const execFileAsync = promisify(execFile);

const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');
const VIDEO_DIR = path.join(UPLOADS_ROOT, 'video');
const IMAGES_DIR = path.join(UPLOADS_ROOT, 'images');

function ensureImageDir() {
  if (!fs.existsSync(IMAGES_DIR)) {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
  }
}

export function resolveLocalUploadPath(url: string): string | null {
  if (!url) return null;
  const match = url.match(/^\/api\/stream\/(video|images|audio)\/([a-zA-Z0-9._-]+)$/);
  if (!match) return null;
  const [, folder, filename] = match;
  const baseDir = path.resolve(UPLOADS_ROOT, folder);
  const fullPath = path.resolve(baseDir, filename);
  if (!fullPath.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

export function deriveDisplayTitleFromFilename(urlOrName: string): string {
  const base = path.basename(urlOrName, path.extname(urlOrName));
  const cleaned = base
    .replace(/^\d+_[a-f0-9]+_?/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Untitled Video';
  return cleaned
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
    .slice(0, 80);
}

export interface VideoProbeInfo {
  durationSeconds: number;
  width: number;
  height: number;
  hasVideoStream: boolean;
}

export async function probeVideoMetadata(videoPath: string): Promise<VideoProbeInfo> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        videoPath,
      ],
      { timeout: 10000 },
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>;
    };
    const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const rawDuration = Number(parsed.format?.duration || videoStream?.duration || 0);
    return {
      durationSeconds: Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : 0,
      width: Number(videoStream?.width || 0),
      height: Number(videoStream?.height || 0),
      hasVideoStream: Boolean(videoStream),
    };
  } catch {
    return { durationSeconds: 0, width: 0, height: 0, hasVideoStream: false };
  }
}

export async function extractVideoFrames(
  videoPath: string,
  durationHintSec = 0,
  frameCount = 6,
): Promise<{ frames: ThumbnailCandidateFrame[]; probe: VideoProbeInfo }> {
  ensureImageDir();
  const probe = await probeVideoMetadata(videoPath);
  const duration = probe.durationSeconds > 0 ? probe.durationSeconds : durationHintSec;

  const timestamps: number[] = [];
  if (duration >= 3) {
    const ratios = [0.08, 0.22, 0.38, 0.54, 0.7, 0.86].slice(0, frameCount);
    for (const r of ratios) {
      timestamps.push(Number(Math.min(duration - 0.15, Math.max(0.1, duration * r)).toFixed(2)));
    }
  } else if (duration > 0.4) {
    const step = (duration * 0.85) / Math.max(1, frameCount - 1);
    for (let i = 0; i < frameCount; i++) {
      timestamps.push(Number(Math.min(duration - 0.05, 0.05 + i * step).toFixed(2)));
    }
  } else {
    for (let i = 0; i < frameCount; i++) {
      timestamps.push(Number((i * 0.2).toFixed(2)));
    }
  }

  const batchId = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const jobs = timestamps.map(async (ts, idx) => {
    const filename = `frame_${batchId}_${idx + 1}.jpg`;
    const outPath = path.join(IMAGES_DIR, filename);
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          String(ts),
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720',
          '-q:v',
          '3',
          outPath,
        ],
        { timeout: 12000 },
      );
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 500) {
        return {
          index: idx,
          timestampSec: Math.round(ts),
          url: `/api/stream/images/${filename}`,
          score: 70,
          label: `Frame ${idx + 1}`,
          reason: `Captured at ${Math.round(ts)}s`,
        } as ThumbnailCandidateFrame;
      }
    } catch {
      // Try sequential fallback at timestamp 0 if seek past end
    }
    return null;
  });

  const resolved = (await Promise.all(jobs)).filter(
    (item): item is ThumbnailCandidateFrame => item !== null,
  );

  // Deduplicate timestamps if clip was ultra-short and fallback to frame 0 if needed
  if (resolved.length === 0) {
    const filename = `frame_${batchId}_1.jpg`;
    const outPath = path.join(IMAGES_DIR, filename);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        videoPath,
        '-frames:v',
        '1',
        '-vf',
        'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720',
        '-q:v',
        '3',
        outPath,
      ],
      { timeout: 12000 },
    );
    if (fs.existsSync(outPath)) {
      resolved.push({
        index: 0,
        timestampSec: 0,
        url: `/api/stream/images/${filename}`,
        score: 75,
        label: 'Opening Frame',
        reason: 'Captured from opening scene',
      });
    }
  }

  // Re-index sequentially 0..N-1
  const frames = resolved.map((f, i) => ({ ...f, index: i }));
  return { frames, probe };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env['AI_API_KEY'] || process.env['GEMINI_API_KEY'];
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function pickMiddleHighDetailFrameIndex(frames: ThumbnailCandidateFrame[]): number {
  if (frames.length <= 1) return 0;
  let bestIdx = Math.floor(frames.length / 2);
  let bestMetric = -1;
  for (let i = 0; i < frames.length; i++) {
    const p = resolveLocalUploadPath(frames[i].url);
    const size = p && fs.existsSync(p) ? fs.statSync(p).size : 0;
    // Slight preference for middle frames (avoid intro/outro fade-ins)
    const centerBonus = i > 0 && i < frames.length - 1 ? 1.15 : 1.0;
    const metric = size * centerBonus;
    if (metric > bestMetric) {
      bestMetric = metric;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export async function analyzeFramesAndSuggestDesign(params: {
  frames: ThumbnailCandidateFrame[];
  title: string;
  category?: string;
  genre?: string;
}): Promise<{
  frames: ThumbnailCandidateFrame[];
  bestFrameIndex: number;
  design: ThumbnailDesignConfig;
  aiUsed: boolean;
  aiNotice?: string;
}> {
  const { frames, title, category, genre } = params;
  const fallbackIdx = pickMiddleHighDetailFrameIndex(frames);
  const cleanTitle = (title || 'Untitled Video').trim().slice(0, 90);
  const defaultTag = (genre || category || 'VIBER VIDEO').toUpperCase().slice(0, 22);

  const fallbackDesign: ThumbnailDesignConfig = {
    baseImageUrl: frames[fallbackIdx]?.url || '',
    titleText: cleanTitle,
    subtitleTag: defaultTag,
    stylePreset: 'cinematic_bold',
    accentColor: '#EF4444',
    textPosition: 'bottom-left',
    showTextOverlay: true,
    isCustomUpload: false,
  };

  const ai = getGeminiClient();
  if (!ai) {
    const annotated = frames.map((f, idx) => ({
      ...f,
      score: idx === fallbackIdx ? 85 : 70,
      isAiBest: idx === fallbackIdx,
      label: idx === fallbackIdx ? 'Sharpest Middle Frame' : `Frame ${idx + 1}`,
      reason:
        idx === fallbackIdx
          ? 'Selected automatically by frame detail; configure GEMINI_API_KEY in Settings > Secrets for AI visual scoring.'
          : f.reason,
    }));
    return {
      frames: annotated,
      bestFrameIndex: fallbackIdx,
      design: fallbackDesign,
      aiUsed: false,
      aiNotice:
        'GEMINI_API_KEY is not configured in Settings > Secrets yet — extracted real frames and generated a 1280×720 thumbnail automatically. Add your key in Settings > Secrets to enable AI frame scoring.',
    };
  }

  try {
    const imageParts = frames
      .map((frame) => {
        const filePath = resolveLocalUploadPath(frame.url);
        if (!filePath) return null;
        const base64 = fs.readFileSync(filePath).toString('base64');
        return {
          inlineData: {
            mimeType: 'image/jpeg',
            data: base64,
          },
        };
      })
      .filter((p): p is { inlineData: { mimeType: string; data: string } } => p !== null);

    if (imageParts.length === 0) {
      return {
        frames,
        bestFrameIndex: fallbackIdx,
        design: fallbackDesign,
        aiUsed: false,
        aiNotice: 'No readable extracted frames were found on disk.',
      };
    }

    const promptText = [
      `You are a senior YouTube & music-video thumbnail art director.`,
      `I am providing ${imageParts.length} extracted 16:9 video frames in sequential order (index 0 to ${imageParts.length - 1}).`,
      `Video Title: "${cleanTitle}"`,
      category ? `Category: ${category}` : '',
      genre ? `Genre: ${genre}` : '',
      `Analyze every frame for visual clarity, strong subject focus, lighting, dynamic action/emotion, and lack of motion blur or blank fade screens.`,
      `Select the single best frame (bestFrameIndex), score all frames 1-100, and recommend thumbnail typography settings that complement the frame without covering key faces/subjects.`,
      `Keep headlineText punchy and accurate to the video title (max 42 characters). Keep subtitleTag to 1-3 crisp uppercase words.`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [...imageParts, { text: promptText }],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            bestFrameIndex: {
              type: Type.INTEGER,
              description: `0-based index of the most visually appealing frame (0 to ${imageParts.length - 1}).`,
            },
            frameAnalyses: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  score: { type: Type.INTEGER, description: 'Visual appeal score from 1 to 100.' },
                  label: { type: Type.STRING, description: '2-4 word visual description.' },
                  reason: { type: Type.STRING, description: 'Concise reason why this frame works or lacks impact.' },
                },
                required: ['index', 'score', 'label', 'reason'],
              },
            },
            recommendedStyle: {
              type: Type.STRING,
              description:
                'One of: cinematic_bold, editorial_minimal, neon_accent, magazine_split.',
            },
            accentColor: {
              type: Type.STRING,
              description: 'Vibrant 6-digit hex color matching the frame palette, e.g. #EF4444 or #F59E0B.',
            },
            textPosition: {
              type: Type.STRING,
              description: 'One of: bottom-left, bottom-center, top-left.',
            },
            headlineText: {
              type: Type.STRING,
              description: 'Crisp thumbnail headline based on the video title (max 42 chars).',
            },
            subtitleTag: {
              type: Type.STRING,
              description: 'Short 1-3 word uppercase badge tag, e.g. STUDIO LIVE or 4K VIDEO.',
            },
          },
          required: [
            'bestFrameIndex',
            'frameAnalyses',
            'recommendedStyle',
            'accentColor',
            'textPosition',
            'headlineText',
            'subtitleTag',
          ],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      bestFrameIndex?: number;
      frameAnalyses?: Array<{ index: number; score: number; label: string; reason: string }>;
      recommendedStyle?: string;
      accentColor?: string;
      textPosition?: string;
      headlineText?: string;
      subtitleTag?: string;
    };

    const bestIdx =
      typeof parsed.bestFrameIndex === 'number' &&
      parsed.bestFrameIndex >= 0 &&
      parsed.bestFrameIndex < frames.length
        ? parsed.bestFrameIndex
        : fallbackIdx;

    const validPresets: ThumbnailStylePreset[] = [
      'cinematic_bold',
      'editorial_minimal',
      'neon_accent',
      'magazine_split',
    ];
    const stylePreset = validPresets.includes(parsed.recommendedStyle as ThumbnailStylePreset)
      ? (parsed.recommendedStyle as ThumbnailStylePreset)
      : 'cinematic_bold';

    const validPositions: ThumbnailTextPosition[] = [
      'bottom-left',
      'bottom-center',
      'top-left',
    ];
    const textPosition = validPositions.includes(parsed.textPosition as ThumbnailTextPosition)
      ? (parsed.textPosition as ThumbnailTextPosition)
      : 'bottom-left';

    const accentColor =
      typeof parsed.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.accentColor.trim())
        ? parsed.accentColor.trim().toUpperCase()
        : '#EF4444';

    const analysisMap = new Map(
      (parsed.frameAnalyses ?? []).map((a) => [a.index, a]),
    );

    const enrichedFrames = frames.map((f, idx) => {
      const a = analysisMap.get(idx);
      return {
        ...f,
        score: a ? Math.max(1, Math.min(100, Math.round(a.score))) : idx === bestIdx ? 92 : 70,
        label: a?.label?.trim() || f.label,
        reason: a?.reason?.trim() || f.reason,
        isAiBest: idx === bestIdx,
      };
    });

    return {
      frames: enrichedFrames,
      bestFrameIndex: bestIdx,
      design: {
        baseImageUrl: enrichedFrames[bestIdx]?.url || fallbackDesign.baseImageUrl,
        titleText:
          typeof parsed.headlineText === 'string' && parsed.headlineText.trim()
            ? parsed.headlineText.trim().slice(0, 64)
            : cleanTitle,
        subtitleTag:
          typeof parsed.subtitleTag === 'string' && parsed.subtitleTag.trim()
            ? parsed.subtitleTag.trim().toUpperCase().slice(0, 24)
            : defaultTag,
        stylePreset,
        accentColor,
        textPosition,
        showTextOverlay: true,
        isCustomUpload: false,
      },
      aiUsed: true,
    };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : 'Gemini frame analysis failed.';
    console.warn('AI thumbnail scoring fallback:', errMsg);
    const annotated = frames.map((f, idx) => ({
      ...f,
      score: idx === fallbackIdx ? 84 : 68,
      isAiBest: idx === fallbackIdx,
    }));
    return {
      frames: annotated,
      bestFrameIndex: fallbackIdx,
      design: fallbackDesign,
      aiUsed: false,
      aiNotice: `AI frame scoring unavailable (${errMsg}). Extracted real video frames and rendered thumbnail automatically.`,
    };
  }
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapHeadlineLines(text: string, maxCharsPerLine: number, maxLines = 3): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['UNTITLED VIDEO'];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word.slice(0, maxCharsPerLine));
        current = word.slice(maxCharsPerLine);
      }
      if (lines.length === maxLines - 1) {
        // Put remaining words in last line cleanly
        break;
      }
    }
  }
  if (lines.length < maxLines) {
    const usedWordCount = lines.join(' ').split(/\s+/).filter(Boolean).length;
    const remainder = words.slice(usedWordCount).join(' ');
    if (remainder) {
      lines.push(
        remainder.length > maxCharsPerLine + 3
          ? remainder.slice(0, maxCharsPerLine).trim() + '...'
          : remainder,
      );
    } else if (current && !lines.includes(current)) {
      lines.push(current);
    }
  }
  return lines.slice(0, maxLines);
}

function buildThumbnailSvgOverlay(design: ThumbnailDesignConfig): string {
  const showOverlay = design.showTextOverlay !== false;
  if (!showOverlay) {
    // Subtle corner brand vignette only so custom artwork shines cleanly
    return `<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="edgeVignette" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.06"/>
      <stop offset="85%" stop-color="#000000" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.32"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#edgeVignette)"/>
</svg>`;
  }

  const accent = /^#[0-9a-fA-F]{6}$/.test(design.accentColor) ? design.accentColor : '#EF4444';
  const rawTitle = (design.titleText || 'UNTITLED VIDEO').trim();
  const displayTitle =
    design.stylePreset === 'editorial_minimal' ? rawTitle : rawTitle.toUpperCase();
  const tag = (design.subtitleTag || '').trim().toUpperCase();

  const charLen = displayTitle.length;
  const fontSize = charLen > 42 ? 52 : charLen > 24 ? 62 : 72;
  const maxCharsPerLine = charLen > 42 ? 26 : charLen > 24 ? 22 : 18;
  const lines = wrapHeadlineLines(displayTitle, maxCharsPerLine, 3);
  const lineHeight = Math.round(fontSize * 1.12);
  const totalTextHeight = lines.length * lineHeight;

  const isTop = design.textPosition === 'top-left';
  const isCentered = design.textPosition === 'bottom-center';
  const anchor = isCentered ? 'middle' : 'start';

  const padX = design.stylePreset === 'cinematic_bold' && !isCentered ? 96 : 68;
  const textX = isCentered ? 640 : padX;

  const baseBottomY = 650;
  const firstLineY = isTop
    ? 128 + (tag ? 42 : 0)
    : baseBottomY - (lines.length - 1) * lineHeight;

  const tagY = isTop ? 92 : firstLineY - fontSize - 18;
  const tagWidth = Math.max(110, tag.length * 14 + 34);
  const tagX = isCentered ? 640 - tagWidth / 2 : padX;

  const fontFamily =
    design.stylePreset === 'editorial_minimal'
      ? 'Noto Sans, Liberation Sans, sans-serif'
      : 'Liberation Sans Narrow, Noto Sans, sans-serif';

  const textShadowElements = lines
    .map(
      (line, i) =>
        `<text x="${textX + 3}" y="${firstLineY + i * lineHeight + 4}" text-anchor="${anchor}" font-family="${fontFamily}" font-weight="bold" font-size="${fontSize}" fill="#000000" fill-opacity="0.78" letter-spacing="-0.5">${escapeXml(line)}</text>`,
    )
    .join('\n  ');

  const textElements = lines
    .map(
      (line, i) =>
        `<text x="${textX}" y="${firstLineY + i * lineHeight}" text-anchor="${anchor}" font-family="${fontFamily}" font-weight="bold" font-size="${fontSize}" fill="#FFFFFF" letter-spacing="-0.5">${escapeXml(line)}</text>`,
    )
    .join('\n  ');

  const gradientSvg = isTop
    ? `<linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#050507" stop-opacity="0.88"/>
      <stop offset="48%" stop-color="#050507" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#050507" stop-opacity="0.18"/>
    </linearGradient>`
    : `<linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#050507" stop-opacity="0.12"/>
      <stop offset="46%" stop-color="#050507" stop-opacity="0.36"/>
      <stop offset="100%" stop-color="#050507" stop-opacity="0.93"/>
    </linearGradient>`;

  let styleAccents = '';
  if (design.stylePreset === 'cinematic_bold' && !isCentered) {
    const barTop = (tag ? tagY - 10 : firstLineY - fontSize) - 4;
    const barHeight = totalTextHeight + (tag ? 56 : 16);
    styleAccents = `<rect x="64" y="${barTop}" width="12" height="${Math.max(84, barHeight)}" rx="4" fill="${accent}"/>`;
  } else if (design.stylePreset === 'neon_accent') {
    const underlineY = firstLineY + (lines.length - 1) * lineHeight + 20;
    const ulX = isCentered ? 640 - 110 : padX;
    styleAccents = `<rect x="${ulX}" y="${underlineY}" width="220" height="7" rx="3" fill="${accent}"/>`;
  } else if (design.stylePreset === 'magazine_split') {
    const bandY = isTop ? 0 : Math.max(390, firstLineY - fontSize - (tag ? 66 : 32));
    const bandH = isTop ? Math.min(340, firstLineY + totalTextHeight + 28) : 720 - bandY;
    styleAccents = `<rect x="0" y="${bandY}" width="1280" height="${bandH}" fill="#08080C" fill-opacity="0.72"/>
  <rect x="0" y="${isTop ? bandH - 4 : bandY}" width="1280" height="4" fill="${accent}"/>`;
  } else if (design.stylePreset === 'editorial_minimal') {
    const ruleY = firstLineY - fontSize - (tag ? 48 : 20);
    const ruleX = isCentered ? 640 - 45 : padX;
    styleAccents = `<rect x="${ruleX}" y="${Math.max(48, ruleY)}" width="90" height="4" rx="2" fill="${accent}"/>`;
  }

  const tagSvg = tag
    ? `<rect x="${tagX}" y="${tagY - 24}" width="${tagWidth}" height="32" rx="6" fill="${accent}"/>
  <text x="${tagX + tagWidth / 2}" y="${tagY - 3}" text-anchor="middle" font-family="Noto Sans, Liberation Sans, sans-serif" font-weight="bold" font-size="16" fill="#FFFFFF" letter-spacing="1.2">${escapeXml(tag)}</text>`
    : '';

  return `<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
  <defs>
    ${gradientSvg}
  </defs>
  <rect width="1280" height="720" fill="url(#scrim)"/>
  ${styleAccents}
  ${tagSvg}
  ${textShadowElements}
  ${textElements}
</svg>`;
}

export async function renderThumbnail16x9(
  design: ThumbnailDesignConfig,
): Promise<{
  thumbnailUrl: string;
  thumbnailMobileUrl: string;
  width: number;
  height: number;
}> {
  ensureImageDir();
  const basePath = resolveLocalUploadPath(design.baseImageUrl);
  if (!basePath) {
    throw new Error('Base image or extracted frame was not found on the server.');
  }

  const id = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const svgPath = path.join(IMAGES_DIR, `_overlay_${id}.svg`);
  const desktopName = `thumb_${id}.webp`;
  const mobileName = `thumb_${id}_sm.webp`;
  const desktopPath = path.join(IMAGES_DIR, desktopName);
  const mobilePath = path.join(IMAGES_DIR, mobileName);

  const svgContent = buildThumbnailSvgOverlay(design);
  fs.writeFileSync(svgPath, svgContent, 'utf8');

  try {
    // 1. Render Desktop 1280x720 16:9 WebP
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        basePath,
        '-i',
        svgPath,
        '-filter_complex',
        '[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=contrast=1.06:saturation=1.10[bg];[bg][1:v]overlay=0:0',
        '-c:v',
        'libwebp',
        '-quality',
        '85',
        desktopPath,
      ],
      { timeout: 15000 },
    );

    // 2. Render Mobile-optimized 640x360 WebP directly from the 1280x720 render
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        desktopPath,
        '-vf',
        'scale=640:360',
        '-c:v',
        'libwebp',
        '-quality',
        '80',
        mobilePath,
      ],
      { timeout: 10000 },
    );

    return {
      thumbnailUrl: `/api/stream/images/${desktopName}`,
      thumbnailMobileUrl: `/api/stream/images/${mobileName}`,
      width: 1280,
      height: 720,
    };
  } finally {
    if (fs.existsSync(svgPath)) {
      try {
        fs.unlinkSync(svgPath);
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}

export async function runAutoThumbnailPipeline(params: {
  videoUrl: string;
  title?: string;
  category?: string;
  genre?: string;
  durationHintSec?: number;
}): Promise<{
  thumbnailUrl: string;
  thumbnailMobileUrl: string;
  durationSeconds: number;
  metadata: ThumbnailGenerationMetadata;
}> {
  const videoPath = resolveLocalUploadPath(params.videoUrl);
  if (!videoPath) {
    throw new Error('Uploaded video file could not be located on server.');
  }

  const { frames, probe } = await extractVideoFrames(
    videoPath,
    params.durationHintSec ?? 0,
    6,
  );
  if (frames.length === 0) {
    throw new Error('Could not extract frames from the uploaded video.');
  }

  const effectiveTitle =
    params.title && params.title.trim()
      ? params.title.trim()
      : deriveDisplayTitleFromFilename(params.videoUrl);

  const analyzed = await analyzeFramesAndSuggestDesign({
    frames,
    title: effectiveTitle,
    category: params.category,
    genre: params.genre,
  });

  const rendered = await renderThumbnail16x9(analyzed.design);

  const metadata: ThumbnailGenerationMetadata = {
    frames: analyzed.frames,
    design: analyzed.design,
    aiUsed: analyzed.aiUsed,
    aiNotice: analyzed.aiNotice,
    width: rendered.width,
    height: rendered.height,
  };

  return {
    thumbnailUrl: rendered.thumbnailUrl,
    thumbnailMobileUrl: rendered.thumbnailMobileUrl,
    durationSeconds: probe.durationSeconds,
    metadata,
  };
}
