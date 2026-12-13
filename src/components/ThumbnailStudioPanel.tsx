import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Type as TypeIcon,
} from 'lucide-react';
import { authFetch } from '../lib/api-client';
import type {
  ThumbnailCandidateFrame,
  ThumbnailDesignConfig,
  ThumbnailGenerationMetadata,
  ThumbnailStylePreset,
  ThumbnailTextPosition,
} from '../types/viber';

interface ThumbnailStudioPanelProps {
  thumbnailUrl: string;
  thumbnailMobileUrl: string;
  metadata: ThumbnailGenerationMetadata | null;
  videoUrl?: string;
  videoTitle?: string;
  generatingAuto?: boolean;
  onChange: (next: {
    thumbnailUrl: string;
    thumbnailMobileUrl: string;
    metadata: ThumbnailGenerationMetadata;
    headlineManuallyEdited?: boolean;
  }) => void;
  onReanalyzeVideo?: () => Promise<void>;
  onSaveExisting?: () => Promise<void>;
  savingExisting?: boolean;
  isEditModal?: boolean;
}

const STYLE_PRESETS: { id: ThumbnailStylePreset; label: string }[] = [
  { id: 'cinematic_bold', label: 'Cinematic Bold' },
  { id: 'editorial_minimal', label: 'Editorial Minimal' },
  { id: 'neon_accent', label: 'Neon Accent' },
  { id: 'magazine_split', label: 'Magazine Band' },
];

const TEXT_POSITIONS: { id: ThumbnailTextPosition; label: string }[] = [
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom-center', label: 'Bottom Center' },
  { id: 'top-left', label: 'Top Left' },
];

const ACCENT_SWATCHES = [
  '#EF4444',
  '#F59E0B',
  '#38BDF8',
  '#10B981',
  '#EC4899',
  '#A855F7',
];

export const ThumbnailStudioPanel: React.FC<ThumbnailStudioPanelProps> = ({
  thumbnailUrl,
  thumbnailMobileUrl,
  metadata,
  videoTitle = '',
  generatingAuto = false,
  onChange,
  onReanalyzeVideo,
  onSaveExisting,
  savingExisting = false,
  isEditModal = false,
}) => {
  const [rendering, setRendering] = useState(false);
  const [uploadingCustom, setUploadingCustom] = useState(false);
  const [panelError, setPanelError] = useState('');
  const [localTitleText, setLocalTitleText] = useState(
    metadata?.design.titleText || videoTitle || '',
  );
  const [localTagText, setLocalTagText] = useState(metadata?.design.subtitleTag || '');
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    if (metadata?.design.titleText !== undefined) {
      setLocalTitleText(metadata.design.titleText);
    }
    if (metadata?.design.subtitleTag !== undefined) {
      setLocalTagText(metadata.design.subtitleTag);
    }
  }, [metadata?.design.titleText, metadata?.design.subtitleTag]);

  const design: ThumbnailDesignConfig = metadata?.design ?? {
    baseImageUrl: thumbnailUrl,
    titleText: localTitleText || videoTitle || 'Untitled Video',
    subtitleTag: localTagText,
    stylePreset: 'cinematic_bold',
    accentColor: '#EF4444',
    textPosition: 'bottom-left',
    showTextOverlay: true,
    isCustomUpload: false,
  };

  const frames: ThumbnailCandidateFrame[] = metadata?.frames ?? [];

  const renderDesign = async (
    nextDesign: ThumbnailDesignConfig,
    markHeadlineEdited = false,
  ) => {
    if (!nextDesign.baseImageUrl) return;
    setPanelError('');
    setRendering(true);
    try {
      const res = await authFetch('/api/thumbnails/render', {
        method: 'POST',
        body: JSON.stringify(nextDesign),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update thumbnail.');

      const nextMeta: ThumbnailGenerationMetadata = {
        frames,
        design: data.design || nextDesign,
        aiUsed: metadata?.aiUsed ?? false,
        aiNotice: metadata?.aiNotice,
        width: 1280,
        height: 720,
      };
      onChange({
        thumbnailUrl: data.thumbnailUrl,
        thumbnailMobileUrl: data.thumbnailMobileUrl,
        metadata: nextMeta,
        headlineManuallyEdited: markHeadlineEdited,
      });
    } catch (err: unknown) {
      setPanelError(err instanceof Error ? err.message : 'Thumbnail render failed.');
    } finally {
      setRendering(false);
    }
  };

  const scheduleTextRender = (
    nextTitle: string,
    nextTag: string,
    markHeadlineEdited: boolean,
  ) => {
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      void renderDesign(
        {
          ...design,
          titleText: nextTitle,
          subtitleTag: nextTag,
        },
        markHeadlineEdited,
      );
    }, 450);
  };

  const handleUploadCustomImage = async (file: File) => {
    setPanelError('');
    setUploadingCustom(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await authFetch('/api/upload/file', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Custom image upload failed.');

      await renderDesign({
        ...design,
        baseImageUrl: data.url,
        isCustomUpload: true,
      });
    } catch (err: unknown) {
      setPanelError(err instanceof Error ? err.message : 'Failed to upload image.');
    } finally {
      setUploadingCustom(false);
    }
  };

  if (generatingAuto) {
    return (
      <div className="rounded-xl bg-[#09090c] border border-white/10 p-6 flex flex-col items-center justify-center text-center gap-3">
        <Loader2 className="w-7 h-7 text-red-500 animate-spin" />
        <div>
          <p className="text-sm font-semibold text-white">
            Extracting Key Frames & Generating 16:9 AI Thumbnail...
          </p>
          <p className="text-xs text-zinc-400 mt-1">
            Sampling scenes, evaluating visual composition, and rendering 1280×720 desktop & mobile WebP assets.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-[#09090c] border border-white/12 p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-red-600/15 border border-red-500/30 flex items-center justify-center">
            <Sparkles className="w-4 h-4 text-red-400" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span>AI Thumbnail Studio</span>
              <span className="text-[11px] font-mono text-zinc-400">
                1280×720 · 16:9 WebP
              </span>
            </h3>
            <p className="text-xs text-zinc-400">
              {metadata?.aiUsed
                ? 'Best frame selected automatically by AI. Customize text, frame, style, or upload your own image.'
                : 'Extracted frames & generated 16:9 thumbnail automatically. Pick any frame, edit text, or upload your own image.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onReanalyzeVideo && (
            <button
              type="button"
              disabled={rendering || uploadingCustom}
              onClick={() => void onReanalyzeVideo()}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-scan Video</span>
            </button>
          )}
          <label className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer">
            <ImagePlus className="w-3.5 h-3.5" />
            <span>{uploadingCustom ? 'Uploading...' : 'Upload Custom Image'}</span>
            <input
              type="file"
              accept=".jpg,.jpeg,.png,.webp,image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadCustomImage(file);
              }}
            />
          </label>
        </div>
      </div>

      {metadata?.aiNotice && (
        <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/25 text-xs text-amber-200">
          {metadata.aiNotice}
        </div>
      )}

      {panelError && (
        <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-500/30 text-xs text-red-200">
          {panelError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Live 16:9 Preview */}
        <div className="lg:col-span-6 space-y-2.5">
          <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-black border border-white/15">
            {thumbnailUrl ? (
              <img
                src={thumbnailUrl}
                alt="16:9 generated video thumbnail preview"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-zinc-500">
                No thumbnail generated yet
              </div>
            )}
            {(rendering || uploadingCustom) && (
              <div className="absolute inset-0 bg-black/55 backdrop-blur-[1px] flex items-center justify-center gap-2 text-xs font-medium text-white">
                <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                <span>Rendering 1280×720...</span>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span className="font-mono">
              Desktop: 1280×720 WebP{thumbnailMobileUrl ? ' · Mobile: 640×360 WebP' : ''}
            </span>
            {metadata?.aiUsed && (
              <span className="text-emerald-400 flex items-center gap-1 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                AI Frame Ranked
              </span>
            )}
          </div>
        </div>

        {/* Typography & Style Controls */}
        <div className="lg:col-span-6 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <TypeIcon className="w-3.5 h-3.5 text-red-400" />
              <span>Thumbnail Typography</span>
            </span>
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.showTextOverlay}
                onChange={(e) => {
                  void renderDesign({
                    ...design,
                    showTextOverlay: e.target.checked,
                  });
                }}
                className="w-3.5 h-3.5 accent-red-600"
              />
              <span>Show Title on Thumbnail</span>
            </label>
          </div>

          {design.showTextOverlay && (
            <>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Thumbnail Title Text
                </label>
                <input
                  type="text"
                  value={localTitleText}
                  onChange={(e) => {
                    const next = e.target.value;
                    setLocalTitleText(next);
                    scheduleTextRender(next, localTagText, true);
                  }}
                  placeholder="Title displayed on thumbnail..."
                  className="w-full px-3 py-2 rounded-lg bg-[#111115] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    Badge / Kicker Tag
                  </label>
                  <input
                    type="text"
                    value={localTagText}
                    onChange={(e) => {
                      const next = e.target.value;
                      setLocalTagText(next);
                      scheduleTextRender(localTitleText, next, false);
                    }}
                    placeholder="e.g. STUDIO LIVE"
                    className="w-full px-3 py-2 rounded-lg bg-[#111115] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    Text Position
                  </label>
                  <select
                    value={design.textPosition}
                    onChange={(e) => {
                      void renderDesign({
                        ...design,
                        textPosition: e.target.value as ThumbnailTextPosition,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-[#111115] border border-white/12 text-xs text-white"
                  >
                    {TEXT_POSITIONS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1.5">
                  Typography Style Preset
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {STYLE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        void renderDesign({
                          ...design,
                          stylePreset: preset.id,
                        });
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                        design.stylePreset === preset.id
                          ? 'bg-red-600/20 border-red-500 text-white'
                          : 'bg-[#111115] border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-[11px] text-zinc-400">Accent Color</span>
                <div className="flex items-center gap-1.5">
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => {
                        void renderDesign({
                          ...design,
                          accentColor: hex,
                        });
                      }}
                      aria-label={`Select accent ${hex}`}
                      className={`w-6 h-6 rounded-md border cursor-pointer ${
                        design.accentColor.toUpperCase() === hex
                          ? 'border-white scale-110'
                          : 'border-white/20'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={design.accentColor}
                    onChange={(e) => {
                      void renderDesign({
                        ...design,
                        accentColor: e.target.value,
                      });
                    }}
                    className="w-7 h-6 rounded bg-transparent border border-white/15 cursor-pointer"
                    title="Custom color"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Extracted Video Frames Filmstrip */}
      {frames.length > 0 && (
        <div className="space-y-2.5 pt-2 border-t border-white/10">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-200">
              Select Frame from Video ({frames.length} extracted)
            </span>
            <span className="text-[11px] text-zinc-500">
              Click any frame to switch the thumbnail background
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
            {frames.map((frame) => {
              const selected = design.baseImageUrl === frame.url && !design.isCustomUpload;
              return (
                <button
                  key={frame.url}
                  type="button"
                  onClick={() => {
                    void renderDesign({
                      ...design,
                      baseImageUrl: frame.url,
                      isCustomUpload: false,
                    });
                  }}
                  title={frame.reason}
                  className={`group rounded-lg overflow-hidden border text-left transition-all cursor-pointer bg-[#111115] ${
                    selected
                      ? 'border-red-500 ring-1 ring-red-500'
                      : 'border-white/10 hover:border-white/30'
                  }`}
                >
                  <div className="relative aspect-video bg-black">
                    <img
                      src={frame.url}
                      alt={frame.label}
                      className="w-full h-full object-cover"
                    />
                    {frame.isAiBest && (
                      <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-red-600 text-[9px] font-bold text-white">
                        AI BEST
                      </span>
                    )}
                    <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/80 text-[9px] font-mono text-zinc-200">
                      {frame.timestampSec}s
                    </span>
                  </div>
                  <div className="p-1.5">
                    <p className="text-[10px] font-medium text-zinc-200 truncate">
                      {frame.label}
                    </p>
                    <p className="text-[10px] text-zinc-500 font-mono">
                      Score {frame.score}/100
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {isEditModal && onSaveExisting && (
        <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
          <button
            type="button"
            disabled={savingExisting || rendering || uploadingCustom}
            onClick={() => void onSaveExisting()}
            className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
          >
            {savingExisting ? 'Saving to Video...' : 'Save Thumbnail to Video'}
          </button>
        </div>
      )}
    </div>
  );
};
