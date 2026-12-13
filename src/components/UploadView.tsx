import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Film, Music, Smartphone, UploadCloud } from 'lucide-react';
import { authFetch } from '../lib/api-client';
import {
  syncMediaToFirestore,
  uploadFileToFirebaseStorage,
} from '../lib/firebase-sync';
import type {
  MediaItem,
  ThumbnailGenerationMetadata,
  UserProfile,
} from '../types/viber';
import { ThumbnailStudioPanel } from './ThumbnailStudioPanel';

interface UploadViewProps {
  currentUser: UserProfile | null;
  initialMediaType?: 'video' | 'short' | 'music';
  onRequireAuth: () => void;
  onPublished: (item: MediaItem) => void;
}

function cleanTitleFromFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '');
  const formatted = base
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!formatted) return '';
  return formatted
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
    .slice(0, 80);
}

export const UploadView: React.FC<UploadViewProps> = ({
  currentUser,
  initialMediaType = 'video',
  onRequireAuth,
  onPublished,
}) => {
  const [mediaType, setMediaType] = useState<'video' | 'short' | 'music'>(initialMediaType);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState(
    initialMediaType === 'music'
      ? 'Music'
      : initialMediaType === 'short'
        ? 'Shorts'
        : 'Music Videos',
  );
  const [genre, setGenre] = useState('Electronic');
  const [artistName, setArtistName] = useState(currentUser?.displayName || '');
  const [featuringArtists, setFeaturingArtists] = useState('');
  const [releaseDate, setReleaseDate] = useState(new Date().toISOString().slice(0, 10));
  const [durationSeconds, setDurationSeconds] = useState(180);
  const [isAdEnabled, setIsAdEnabled] = useState(false);

  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaStoragePath, setMediaStoragePath] = useState('');
  const [mediaFilename, setMediaFilename] = useState('');
  const [isUploadedVideo, setIsUploadedVideo] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [thumbnailMobileUrl, setThumbnailMobileUrl] = useState('');
  const [thumbnailMeta, setThumbnailMeta] =
    useState<ThumbnailGenerationMetadata | null>(null);
  const [headlineManuallyEdited, setHeadlineManuallyEdited] = useState(false);

  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [generatingAutoThumb, setGeneratingAutoThumb] = useState(false);
  const [uploadingThumb, setUploadingThumb] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const titleSyncTimerRef = useRef<number | null>(null);
  const lastSyncedTitleRef = useRef<string>('');

  useEffect(() => {
    setMediaType(initialMediaType);
    setCategory(
      initialMediaType === 'music'
        ? 'Music'
        : initialMediaType === 'short'
          ? 'Shorts'
          : 'Music Videos',
    );
  }, [initialMediaType]);

  // Auto-sync video title onto thumbnail typography if user updates title after video upload
  useEffect(() => {
    if (
      !isUploadedVideo ||
      !thumbnailMeta ||
      generatingAutoThumb ||
      headlineManuallyEdited ||
      !thumbnailMeta.design.showTextOverlay
    ) {
      return;
    }
    const trimmed = title.trim();
    if (!trimmed || trimmed === lastSyncedTitleRef.current) {
      return;
    }

    if (titleSyncTimerRef.current) {
      window.clearTimeout(titleSyncTimerRef.current);
    }
    titleSyncTimerRef.current = window.setTimeout(async () => {
      try {
        lastSyncedTitleRef.current = trimmed;
        const nextDesign = {
          ...thumbnailMeta.design,
          titleText: trimmed.slice(0, 64),
        };
        const res = await authFetch('/api/thumbnails/render', {
          method: 'POST',
          body: JSON.stringify(nextDesign),
        });
        if (res.ok) {
          const data = await res.json();
          setThumbnailUrl(data.thumbnailUrl);
          setThumbnailMobileUrl(data.thumbnailMobileUrl);
          setThumbnailMeta((prev) =>
            prev
              ? {
                  ...prev,
                  design: data.design || nextDesign,
                }
              : prev,
          );
        }
      } catch {
        // ignore transient sync failure
      }
    }, 600);

    return () => {
      if (titleSyncTimerRef.current) {
        window.clearTimeout(titleSyncTimerRef.current);
      }
    };
  }, [title, isUploadedVideo, generatingAutoThumb, headlineManuallyEdited]);

  if (!currentUser) {
    return (
      <div className="max-w-2xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
        <UploadCloud className="w-10 h-10 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-white">Sign in to Upload to VIBER</h2>
        <p className="text-sm text-zinc-400 mt-2 mb-6">
          Publish full-length HD videos, 9:16 Shorts, or MP3/WAV tracks directly to your channel.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-6 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white cursor-pointer"
        >
          Sign In to Continue
        </button>
      </div>
    );
  }

  const runAutoThumbnail = async (
    uploadedVideoUrl: string,
    effectiveTitle: string,
    durationHintSec: number,
  ) => {
    setGeneratingAutoThumb(true);
    try {
      const thumbRes = await authFetch('/api/thumbnails/auto', {
        method: 'POST',
        body: JSON.stringify({
          videoUrl: uploadedVideoUrl,
          title: effectiveTitle,
          category,
          genre,
          durationHintSec,
        }),
      });
      const thumbData = await thumbRes.json();
      if (!thumbRes.ok) {
        throw new Error(thumbData.error || 'Automatic thumbnail generation failed.');
      }
      setThumbnailUrl(thumbData.thumbnailUrl);
      setThumbnailMobileUrl(thumbData.thumbnailMobileUrl);
      setThumbnailMeta(thumbData.metadata);
      lastSyncedTitleRef.current = thumbData.metadata?.design?.titleText || effectiveTitle;
      if (thumbData.durationSeconds > 0) {
        setDurationSeconds(thumbData.durationSeconds);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not auto-generate thumbnail from video.',
      );
    } finally {
      setGeneratingAutoThumb(false);
    }
  };

  const handleFileUpload = async (
    file: File,
    kind: 'media' | 'thumbnail',
  ) => {
    setError('');
    if (kind === 'media') setUploadingMedia(true);
    else setUploadingThumb(true);

    try {
      const storageFolder =
        kind === 'thumbnail'
          ? 'thumbnails'
          : mediaType === 'music'
            ? 'music'
            : 'videos';

      // Upload to local backend (for FFmpeg frame analysis & download endpoint)
      // and mirror to Firebase Storage in parallel when Firebase Auth is active.
      const formData = new FormData();
      formData.append('file', file);
      const [res, cloudUpload] = await Promise.all([
        authFetch('/api/upload/file', {
          method: 'POST',
          body: formData,
        }),
        uploadFileToFirebaseStorage(file, storageFolder),
      ]);

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');

      if (kind === 'media') {
        const isVideo = Boolean(data.isVideo || data.folder === 'video');
        // Videos keep local URL for instant FFmpeg frame extraction & downloads, with Storage path synced to Firestore.
        // Audio uses Firebase Storage URL when available for scalable cloud streaming.
        const effectiveUrl = !isVideo && cloudUpload?.downloadUrl ? cloudUpload.downloadUrl : data.url;
        setMediaUrl(effectiveUrl);
        setMediaStoragePath(cloudUpload?.storagePath || '');
        setMediaFilename(data.originalName);
        if (data.durationSeconds && data.durationSeconds > 0) {
          setDurationSeconds(data.durationSeconds);
        }

        setIsUploadedVideo(isVideo);

        if (isVideo) {
          const derivedTitle = title.trim() || cleanTitleFromFilename(data.originalName);
          if (!title.trim() && derivedTitle) {
            setTitle(derivedTitle);
          }
          setHeadlineManuallyEdited(false);
          setUploadingMedia(false);
          await runAutoThumbnail(data.url, derivedTitle, data.durationSeconds || 0);
          return;
        }
      } else {
        const effectiveThumb = cloudUpload?.downloadUrl || data.url;
        setThumbnailUrl(effectiveThumb);
        setThumbnailMobileUrl(effectiveThumb);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      if (kind === 'media') setUploadingMedia(false);
      else setUploadingThumb(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (!mediaUrl.trim()) {
      setError('Please upload an audio/video file first.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authFetch('/api/media', {
        method: 'POST',
        body: JSON.stringify({
          mediaType,
          title,
          description,
          category,
          genre,
          artistName: artistName || currentUser.displayName,
          featuringArtists,
          releaseDate,
          mediaUrl,
          audioUrl: mediaType === 'music' ? mediaUrl : '',
          thumbnailUrl,
          thumbnailMobileUrl,
          thumbnailMetadataJson: thumbnailMeta ? JSON.stringify(thumbnailMeta) : '{}',
          durationSeconds,
          isAdEnabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Publish failed.');
      if (data.item) {
        void syncMediaToFirestore(data.item, mediaStoragePath).catch((syncErr) => {
          console.warn('Cloud Firestore media sync deferred:', syncErr);
        });
      }
      setSuccessMsg('Published to VIBER and synced to Cloud Firestore.');
      onPublished(data.item);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to publish.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-white tracking-tight">Upload Studio</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Upload MP4/WebM videos, vertical Shorts, or MP3/WAV music. Videos automatically receive AI-selected 1280×720 thumbnails.
        </p>
      </div>

      {/* Format Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        {[
          { id: 'video' as const, label: 'Video (16:9)', icon: Film },
          { id: 'short' as const, label: 'Short (9:16)', icon: Smartphone },
          { id: 'music' as const, label: 'Music Track', icon: Music },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = mediaType === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMediaType(tab.id);
                setCategory(
                  tab.id === 'music'
                    ? 'Music'
                    : tab.id === 'short'
                      ? 'Shorts'
                      : 'Music Videos',
                );
              }}
              className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-3 ${
                active
                  ? 'bg-red-600/15 border-red-500 text-white'
                  : 'bg-[#111115] border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              <Icon className={`w-5 h-5 ${active ? 'text-red-500' : ''}`} />
              <span className="text-sm font-semibold">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-sm text-red-200">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="mb-4 p-3 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-sm text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{successMsg}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-5"
      >
        <div className={mediaType === 'music' ? 'grid grid-cols-1 md:grid-cols-2 gap-5' : ''}>
          {/* Primary Media Upload */}
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-2">
              {mediaType === 'music'
                ? 'Audio File (MP3, WAV, M4A)'
                : 'Video File (MP4, WebM, MOV) — Auto-generates AI Thumbnail'}
            </label>
            <label className="flex flex-col items-center justify-center h-36 rounded-xl border border-dashed border-white/20 bg-[#09090c] hover:border-red-500 transition-colors cursor-pointer px-4 text-center">
              <UploadCloud className="w-6 h-6 text-zinc-400 mb-2" />
              <span className="text-xs font-medium text-white">
                {uploadingMedia
                  ? 'Uploading file...'
                  : mediaFilename || 'Click to select media file'}
              </span>
              <span className="text-[11px] text-zinc-500 mt-1">
                {mediaType === 'music'
                  ? 'Max 150 MB'
                  : 'Max 150 MB · Frames & 1280×720 thumbnail generate automatically after upload'}
              </span>
              <input
                type="file"
                accept={
                  mediaType === 'music'
                    ? '.mp3,.wav,.ogg,.m4a,audio/*'
                    : '.mp4,.webm,.mov,.mp3,.wav,video/*,audio/*'
                }
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileUpload(file, 'media');
                }}
                className="hidden"
              />
            </label>
          </div>

          {/* Album Cover upload when music mode */}
          {mediaType === 'music' && (
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-2">
                Album Cover (JPG, PNG, WebP)
              </label>
              <label className="flex flex-col items-center justify-center h-36 rounded-xl border border-dashed border-white/20 bg-[#09090c] hover:border-red-500 transition-colors cursor-pointer px-4 text-center overflow-hidden">
                {thumbnailUrl ? (
                  <img
                    src={thumbnailUrl}
                    alt="Uploaded album cover preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <>
                    <UploadCloud className="w-6 h-6 text-zinc-400 mb-2" />
                    <span className="text-xs font-medium text-white">
                      {uploadingThumb
                        ? 'Uploading artwork...'
                        : 'Click to upload album cover'}
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileUpload(file, 'thumbnail');
                  }}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>

        {/* Automatic AI Video Thumbnail Studio */}
        {(isUploadedVideo || generatingAutoThumb) && mediaType !== 'music' && (
          <ThumbnailStudioPanel
            thumbnailUrl={thumbnailUrl}
            thumbnailMobileUrl={thumbnailMobileUrl}
            metadata={thumbnailMeta}
            videoUrl={mediaUrl}
            videoTitle={title}
            generatingAuto={generatingAutoThumb}
            onReanalyzeVideo={() =>
              runAutoThumbnail(mediaUrl, title.trim(), durationSeconds)
            }
            onChange={({ thumbnailUrl: nextUrl, thumbnailMobileUrl: nextMob, metadata: nextMeta, headlineManuallyEdited: edited }) => {
              setThumbnailUrl(nextUrl);
              setThumbnailMobileUrl(nextMob);
              setThumbnailMeta(nextMeta);
              if (edited) {
                setHeadlineManuallyEdited(true);
              }
            }}
          />
        )}

        {/* Fallback manual upload for video before file selected or if audio-only video */}
        {mediaType !== 'music' && !isUploadedVideo && !generatingAutoThumb && (
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-2">
              Optional Custom Thumbnail (otherwise auto-generated once video uploads)
            </label>
            <label className="flex flex-col items-center justify-center h-28 rounded-xl border border-dashed border-white/20 bg-[#09090c] hover:border-red-500 transition-colors cursor-pointer px-4 text-center overflow-hidden">
              {thumbnailUrl ? (
                <img
                  src={thumbnailUrl}
                  alt="Uploaded thumbnail preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-xs font-medium text-zinc-400">
                  {uploadingThumb
                    ? 'Uploading image...'
                    : 'Upload a custom JPG/PNG/WebP image (optional)'}
                </span>
              )}
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileUpload(file, 'thumbnail');
                }}
                className="hidden"
              />
            </label>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Title
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Late Night Modular Session"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Artist / Creator Credit
            </label>
            <input
              type="text"
              value={artistName}
              onChange={(e) => setArtistName(e.target.value)}
              placeholder={currentUser.displayName}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white focus:outline-none focus:border-red-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            >
              <option>Music Videos</option>
              <option>Studio Sessions</option>
              <option>Live Performances</option>
              <option>Production</option>
              <option>Music</option>
              <option>Shorts</option>
              <option>Documentary</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Genre
            </label>
            <input
              type="text"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              placeholder="Electronic, Soul, Hip-Hop..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Duration (seconds)
            </label>
            <input
              type="number"
              min={1}
              max={36000}
              value={durationSeconds}
              onChange={(e) => setDurationSeconds(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white font-mono tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Featuring Artists (optional)
            </label>
            <input
              type="text"
              value={featuringArtists}
              onChange={(e) => setFeaturingArtists(e.target.value)}
              placeholder="Featured artists"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white focus:outline-none focus:border-red-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Release Date
            </label>
            <input
              type="date"
              value={releaseDate}
              onChange={(e) => setReleaseDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">
            Description & Liner Notes
          </label>
          <textarea
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Share credits, gear notes, or lyrics..."
            className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white focus:outline-none focus:border-red-500"
          />
        </div>

        {currentUser.monetizationEligible && (
          <label className="flex items-center gap-3 text-sm text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={isAdEnabled}
              onChange={(e) => setIsAdEnabled(e.target.checked)}
              className="w-4 h-4 accent-red-600"
            />
            <span>Enable verified advertising impressions on this release</span>
          </label>
        )}

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={submitting || uploadingMedia || uploadingThumb || generatingAutoThumb}
            className="px-6 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white disabled:opacity-50 transition-colors cursor-pointer"
          >
            {submitting
              ? 'Publishing...'
              : generatingAutoThumb
                ? 'Preparing AI Thumbnail...'
                : 'Publish to VIBER'}
          </button>
        </div>
      </form>
    </div>
  );
};
