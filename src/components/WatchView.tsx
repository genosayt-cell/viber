import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Flag,
  Image as ImageIcon,
  ListPlus,
  MessageSquare,
  Pause,
  Play,
  Share2,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/api-client';
import {
  deleteCommentFromFirestore,
  syncCommentToFirestore,
  syncMediaThumbnailToFirestore,
  syncMediaViewToFirestore,
  syncReactionToFirestore,
  syncReportToFirestore,
  syncSubscriptionToFirestore,
} from '../lib/firebase-sync';
import type {
  CommentItem,
  MediaItem,
  Playlist,
  ThumbnailGenerationMetadata,
  UserProfile,
} from '../types/viber';
import {
  formatDuration,
  formatRelativeDate,
  formatViews,
  isVideoFileUrl,
} from '../utils/format';
import { MediaCard } from './MediaCard';
import { ThumbnailStudioPanel } from './ThumbnailStudioPanel';

interface WatchViewProps {
  mediaId: number;
  boostCampaignId?: number;
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onOpenWatch: (item: MediaItem) => void;
  onOpenChannel: (creatorId: number) => void;
  onPlayAudio: (item: MediaItem) => void;
}

export const WatchView: React.FC<WatchViewProps> = ({
  mediaId,
  boostCampaignId,
  currentUser,
  onRequireAuth,
  onOpenWatch,
  onOpenChannel,
  onPlayAudio,
}) => {
  const [item, setItem] = useState<MediaItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [recommended, setRecommended] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [adNotice, setAdNotice] = useState<{
    advertiserName: string;
    campaignTitle: string;
  } | null>(null);

  const [commentText, setCommentText] = useState('');
  const [replyingTo, setReplyingTo] = useState<CommentItem | null>(null);
  const [submittingComment, setSubmittingComment] = useState(false);

  const [shareCopied, setShareCopied] = useState(false);
  const [showPlaylistMenu, setShowPlaylistMenu] = useState(false);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [playlistFeedback, setPlaylistFeedback] = useState('');

  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('Copyright infringement');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitted, setReportSubmitted] = useState(false);

  const [showThumbModal, setShowThumbModal] = useState(false);
  const [editThumbUrl, setEditThumbUrl] = useState('');
  const [editThumbMobileUrl, setEditThumbMobileUrl] = useState('');
  const [editThumbMeta, setEditThumbMeta] =
    useState<ThumbnailGenerationMetadata | null>(null);
  const [savingThumb, setSavingThumb] = useState(false);
  const [regeneratingThumb, setRegeneratingThumb] = useState(false);

  // Audio stage fallback & video watch-time tracking
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageAudioRef = useRef<HTMLAudioElement | null>(null);
  const [stagePlaying, setStagePlaying] = useState(false);
  const [stageMuted, setStageMuted] = useState(false);
  const [stageTime, setStageTime] = useState(0);
  const [stageDuration, setStageDuration] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setAdNotice(null);
    setStagePlaying(false);
    setStageTime(0);

    (async () => {
      try {
        const res = await optionalAuthFetch(`/api/media/${mediaId}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unable to load media.');
        if (!active) return;

        setItem(data.item);
        setComments(data.comments || []);
        setRecommended(data.recommended || []);

        const viewRes = await optionalAuthFetch(`/api/media/${mediaId}/view`, {
          method: 'POST',
        });
        if (viewRes.ok) {
          const viewData = await viewRes.json();
          if (active) {
            setItem((prev) =>
              prev ? { ...prev, viewsCount: viewData.viewsCount } : prev,
            );
            if (viewData.adServed) {
              setAdNotice(viewData.adServed);
            }
          }
          void syncMediaViewToFirestore(mediaId).catch(() => undefined);
        }

        if (boostCampaignId) {
          void optionalAuthFetch(`/api/boost/campaigns/${boostCampaignId}/track`, {
            method: 'POST',
            body: JSON.stringify({ eventType: 'view' }),
          });
        }
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load watch page.');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [mediaId, boostCampaignId]);

  // Watch-time heartbeat (every 10s of active playback for signed-in users)
  useEffect(() => {
    if (!currentUser || !item) return;
    const timer = window.setInterval(() => {
      const videoEl = videoRef.current;
      const audioEl = stageAudioRef.current;
      const isPlayingVideo = Boolean(videoEl && !videoEl.paused && !videoEl.ended);
      const isPlayingAudio = Boolean(audioEl && !audioEl.paused && !audioEl.ended);
      if (isPlayingVideo || isPlayingAudio) {
        void authFetch(`/api/media/${item.id}/watch-ping`, {
          method: 'POST',
          body: JSON.stringify({ deltaSeconds: 10 }),
        });
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, [currentUser?.id, item?.id]);

  const handleReact = async (reaction: 'like' | 'dislike') => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!item) return;
    try {
      const res = await authFetch(`/api/media/${item.id}/react`, {
        method: 'POST',
        body: JSON.stringify({ reaction }),
      });
      if (res.ok) {
        const data = await res.json();
        setItem({
          ...item,
          userReaction: data.userReaction,
          likesCount: data.likesCount,
          dislikesCount: data.dislikesCount,
        });
        void syncReactionToFirestore(
          item.id,
          data.userReaction ?? null,
          Number(data.likesCount ?? item.likesCount),
          Number(data.dislikesCount ?? item.dislikesCount),
        ).catch(() => undefined);
        if (boostCampaignId) {
          void optionalAuthFetch(`/api/boost/campaigns/${boostCampaignId}/track`, {
            method: 'POST',
            body: JSON.stringify({ eventType: 'engagement' }),
          });
        }
      }
    } catch {
      // handled silently
    }
  };

  const handleSubscribe = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!item) return;
    try {
      const res = await authFetch(`/api/subscriptions/${item.creatorId}`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        setItem({
          ...item,
          isSubscribed: data.isSubscribed,
          creatorFollowersCount: data.followersCount,
        });
        void syncSubscriptionToFirestore(
          item.creatorId,
          currentUser.id,
          Boolean(data.isSubscribed),
        ).catch(() => undefined);
        if (boostCampaignId) {
          void optionalAuthFetch(`/api/boost/campaigns/${boostCampaignId}/track`, {
            method: 'POST',
            body: JSON.stringify({ eventType: 'engagement' }),
          });
        }
      }
    } catch {
      // ignore
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!item || !commentText.trim()) return;
    setSubmittingComment(true);
    try {
      const res = await authFetch(`/api/media/${item.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({
          body: commentText.trim(),
          parentId: replyingTo?.id ?? null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.comment) {
        setComments((prev) => [data.comment, ...prev]);
        setCommentText('');
        setReplyingTo(null);
        void syncCommentToFirestore(item.id, data.comment).catch(() => undefined);
        if (boostCampaignId) {
          void optionalAuthFetch(`/api/boost/campaigns/${boostCampaignId}/track`, {
            method: 'POST',
            body: JSON.stringify({ eventType: 'engagement' }),
          });
        }
      }
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: number) => {
    if (!item || !currentUser) return;
    const res = await authFetch(`/api/media/${item.id}/comments/${commentId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setComments((prev) =>
        prev.filter((c) => c.id !== commentId && c.parentId !== commentId),
      );
      void deleteCommentFromFirestore(item.id, commentId).catch(() => undefined);
    }
  };

  const openPlaylistMenu = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setShowPlaylistMenu((s) => !s);
    setPlaylistFeedback('');
    try {
      const res = await authFetch('/api/playlists');
      if (res.ok) {
        const data = await res.json();
        setPlaylists(data.playlists || []);
      }
    } catch {
      // ignore
    }
  };

  const handleAddToPlaylist = async (playlistId: number) => {
    if (!item) return;
    const res = await authFetch(`/api/playlists/${playlistId}/items`, {
      method: 'POST',
      body: JSON.stringify({ mediaItemId: item.id }),
    });
    if (res.ok) {
      setPlaylistFeedback('Saved to playlist.');
      setTimeout(() => setShowPlaylistMenu(false), 900);
    }
  };

  const handleCreatePlaylistAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || !newPlaylistName.trim()) return;
    const createRes = await authFetch('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ title: newPlaylistName.trim() }),
    });
    if (createRes.ok) {
      const data = await createRes.json();
      setPlaylists((prev) => [data.playlist, ...prev]);
      setNewPlaylistName('');
      await handleAddToPlaylist(data.playlist.id);
    }
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/?watch=${mediaId}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // fallback ignored
    }
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2000);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!item) return;
    const res = await authFetch('/api/reports', {
      method: 'POST',
      body: JSON.stringify({
        mediaItemId: item.id,
        reason: reportReason,
        details: reportDetails,
      }),
    });
    if (res.ok) {
      void syncReportToFirestore({
        mediaItemId: item.id,
        reason: reportReason,
        details: reportDetails,
      }).catch(() => undefined);
      setReportSubmitted(true);
      setTimeout(() => {
        setShowReportModal(false);
        setReportSubmitted(false);
        setReportDetails('');
      }, 1200);
    }
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
        <div className="lg:col-span-8 space-y-4">
          <div className="aspect-video w-full rounded-xl bg-[#141419]" />
          <div className="h-7 w-2/3 rounded bg-[#141419]" />
          <div className="h-14 w-full rounded-xl bg-[#141419]" />
        </div>
        <div className="lg:col-span-4 space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 rounded-lg bg-[#141419]" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !item) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#111115] p-8 text-center">
        <p className="text-sm text-red-400">{error || 'Content not found.'}</p>
      </div>
    );
  }

  const isRealVideo = isVideoFileUrl(item.mediaUrl);
  const topComments = comments.filter((c) => !c.parentId);
  const getReplies = (parentId: number) =>
    comments.filter((c) => c.parentId === parentId);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
      {/* Main Video & Discussion Column */}
      <div className="lg:col-span-8 min-w-0">
        <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black border border-white/10">
          {isRealVideo ? (
            <video
              ref={videoRef}
              key={item.mediaUrl}
              src={item.mediaUrl}
              poster={item.thumbnailUrl}
              controls
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          ) : (
            <div className="relative w-full h-full flex flex-col justify-between">
              <img
                src={item.thumbnailUrl}
                alt={item.title}
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-80"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/35 to-black/25" />

              <audio
                ref={stageAudioRef}
                src={item.audioUrl || item.mediaUrl}
                muted={stageMuted}
                onTimeUpdate={(e) => setStageTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) =>
                  setStageDuration(e.currentTarget.duration || item.durationSeconds)
                }
                onEnded={() => setStagePlaying(false)}
              />

              <div className="relative z-10 p-4 flex items-center justify-between text-xs text-zinc-300">
                <span>{item.mediaType === 'music' ? 'Master Audio Stream' : 'Studio Stage Session'}</span>
                <button
                  type="button"
                  onClick={() => onPlayAudio(item)}
                  className="px-3 py-1.5 rounded-lg bg-black/75 border border-white/15 hover:bg-black text-white font-medium cursor-pointer"
                >
                  Open in Bottom Player
                </button>
              </div>

              <div className="relative z-10 p-5 space-y-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      const audio = stageAudioRef.current;
                      if (!audio) return;
                      if (stagePlaying) {
                        audio.pause();
                        setStagePlaying(false);
                      } else {
                        audio.play().catch(() => {});
                        setStagePlaying(true);
                      }
                    }}
                    className="w-12 h-12 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center transition-colors cursor-pointer"
                    aria-label={stagePlaying ? 'Pause stream' : 'Play stream'}
                  >
                    {stagePlaying ? (
                      <Pause className="w-5 h-5 fill-current" />
                    ) : (
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    )}
                  </button>

                  <div className="flex-1">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums text-zinc-300 mb-1">
                      <span>{formatDuration(stageTime)}</span>
                      <span>{formatDuration(stageDuration || item.durationSeconds)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, stageDuration || item.durationSeconds || 20)}
                      value={stageTime}
                      onChange={(e) => {
                        const t = Number(e.target.value);
                        setStageTime(t);
                        if (stageAudioRef.current) stageAudioRef.current.currentTime = t;
                      }}
                      className="w-full h-1.5 accent-red-600 cursor-pointer"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setStageMuted((m) => !m)}
                    aria-label={stageMuted ? 'Unmute' : 'Mute'}
                    className="p-2.5 rounded-lg bg-black/70 text-zinc-200 hover:text-white cursor-pointer"
                  >
                    {stageMuted ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {adNotice && (
          <div className="mt-3 px-4 py-2 rounded-lg bg-[#121217] border border-white/10 flex items-center justify-between text-xs text-zinc-300">
            <span>
              Sponsored stream impression: <strong className="text-white">{adNotice.advertiserName}</strong> · {adNotice.campaignTitle}
            </span>
            <span className="text-zinc-500">Verified Ad Revenue</span>
          </div>
        )}

        <h1 className="mt-4 text-xl md:text-2xl font-bold text-white tracking-tight text-balance">
          {item.title}
        </h1>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/10">
          {/* Creator Info + Subscribe */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenChannel(item.creatorId)}
              className="w-11 h-11 rounded-full overflow-hidden bg-[#1a1a22] border border-white/10 shrink-0 cursor-pointer"
            >
              {item.creatorAvatar ? (
                <img
                  src={item.creatorAvatar}
                  alt={item.creatorName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-sm font-bold text-white">
                  {item.creatorName.slice(0, 1)}
                </div>
              )}
            </button>
            <div>
              <button
                type="button"
                onClick={() => onOpenChannel(item.creatorId)}
                className="flex items-center gap-1.5 text-sm font-semibold text-white hover:underline cursor-pointer"
              >
                <span>{item.creatorName}</span>
                {item.creatorVerified && <CheckCircle2 className="w-4 h-4 text-zinc-300" />}
              </button>
              <p className="text-xs text-zinc-400 tabular-nums">
                {formatViews(item.creatorFollowersCount ?? 0)} subscribers
              </p>
            </div>

            {currentUser?.id !== item.creatorId && (
              <button
                type="button"
                onClick={handleSubscribe}
                className={`ml-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  item.isSubscribed
                    ? 'bg-[#1c1c23] text-zinc-200 border border-white/12 hover:bg-[#25252e]'
                    : 'bg-red-600 text-white hover:bg-red-500'
                }`}
              >
                {item.isSubscribed ? 'Subscribed' : 'Subscribe'}
              </button>
            )}
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center gap-2 relative">
            <div className="flex items-center rounded-lg bg-[#141419] border border-white/10 overflow-hidden">
              <button
                type="button"
                onClick={() => handleReact('like')}
                className={`px-3.5 py-2 flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer ${
                  item.userReaction === 'like'
                    ? 'bg-white text-black'
                    : 'text-zinc-200 hover:bg-white/5'
                }`}
              >
                <ThumbsUp className="w-4 h-4" />
                <span className="tabular-nums">{formatViews(item.likesCount)}</span>
              </button>
              <div className="w-px h-5 bg-white/10" />
              <button
                type="button"
                onClick={() => handleReact('dislike')}
                className={`px-3 py-2 flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  item.userReaction === 'dislike'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-300 hover:bg-white/5'
                }`}
                aria-label="Dislike"
              >
                <ThumbsDown className="w-4 h-4" />
                <span className="tabular-nums">{item.dislikesCount}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleShare}
              className="px-3.5 py-2 rounded-lg bg-[#141419] border border-white/10 text-xs font-medium text-zinc-200 hover:bg-[#1c1c23] flex items-center gap-2 cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>{shareCopied ? 'Link copied' : 'Share'}</span>
            </button>

            <button
              type="button"
              onClick={openPlaylistMenu}
              className="px-3.5 py-2 rounded-lg bg-[#141419] border border-white/10 text-xs font-medium text-zinc-200 hover:bg-[#1c1c23] flex items-center gap-2 cursor-pointer"
            >
              <ListPlus className="w-4 h-4" />
              <span>Save</span>
            </button>

            <a
              href={`/api/media/${item.id}/download`}
              download
              className="px-3.5 py-2 rounded-lg bg-[#141419] border border-white/10 text-xs font-medium text-zinc-200 hover:bg-[#1c1c23] flex items-center gap-2 cursor-pointer"
              aria-label={`Download ${item.title}`}
            >
              <Download className="w-4 h-4" />
              <span>Download</span>
            </a>

            {currentUser &&
              item.mediaType !== 'music' &&
              (currentUser.id === item.creatorId || currentUser.role === 'admin') && (
                <button
                  type="button"
                  onClick={() => {
                    setEditThumbUrl(item.thumbnailUrl);
                    setEditThumbMobileUrl(item.thumbnailMobileUrl || item.thumbnailUrl);
                    try {
                      const parsed = item.thumbnailMetadataJson
                        ? (JSON.parse(item.thumbnailMetadataJson) as ThumbnailGenerationMetadata)
                        : null;
                      setEditThumbMeta(parsed && parsed.design ? parsed : null);
                    } catch {
                      setEditThumbMeta(null);
                    }
                    setShowThumbModal(true);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#141419] border border-white/10 text-xs font-medium text-zinc-200 hover:bg-[#1c1c23] flex items-center gap-2 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-red-400" />
                  <span>Edit Thumbnail</span>
                </button>
              )}

            <button
              type="button"
              onClick={() => {
                if (!currentUser) return onRequireAuth();
                setShowReportModal(true);
              }}
              className="px-3 py-2 rounded-lg bg-[#141419] border border-white/10 text-xs font-medium text-zinc-400 hover:text-red-400 flex items-center gap-1.5 cursor-pointer"
              aria-label="Report content"
            >
              <Flag className="w-4 h-4" />
              <span>Report</span>
            </button>

            {showPlaylistMenu && (
              <div className="absolute left-0 sm:left-auto sm:right-0 top-11 z-30 w-64 max-w-[calc(100vw-2rem)] rounded-xl bg-[#14141a] border border-white/15 p-3 shadow-2xl">
                <p className="text-xs font-semibold text-white mb-2">Save to Playlist</p>
                {playlistFeedback && (
                  <p className="text-xs text-emerald-400 mb-2">{playlistFeedback}</p>
                )}
                <div className="space-y-1 max-h-36 overflow-y-auto mb-3">
                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => handleAddToPlaylist(pl.id)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-white/10 cursor-pointer"
                    >
                      {pl.title}
                    </button>
                  ))}
                  {playlists.length === 0 && (
                    <p className="text-xs text-zinc-500">No playlists yet.</p>
                  )}
                </div>
                <form onSubmit={handleCreatePlaylistAndAdd} className="flex gap-1.5">
                  <input
                    type="text"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="New playlist..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#09090c] border border-white/10 text-xs text-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-lg bg-red-600 text-xs font-medium text-white cursor-pointer"
                  >
                    Add
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>

        {/* Description Box */}
        <div className="mt-4 rounded-xl bg-[#111115] border border-white/10 p-4">
          <div className="text-xs font-medium text-zinc-300 tabular-nums flex flex-wrap gap-2">
            <span>{formatViews(item.viewsCount)} views</span>
            <span>·</span>
            <span>{formatRelativeDate(item.createdAt)}</span>
            <span>·</span>
            <span>{item.category}</span>
            {item.genre && (
              <>
                <span>·</span>
                <span>{item.genre}</span>
              </>
            )}
            {item.featuringArtists && (
              <>
                <span>·</span>
                <span>feat. {item.featuringArtists}</span>
              </>
            )}
          </div>
          <p className="mt-2.5 text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
            {item.description || 'No description provided.'}
          </p>
        </div>

        {/* Comments & Replies */}
        <section className="mt-6">
          <div className="flex items-center gap-2 mb-4">
            <MessageSquare className="w-4 h-4 text-zinc-400" />
            <h2 className="text-base font-semibold text-white tabular-nums">
              {comments.length} Comments
            </h2>
          </div>

          <form onSubmit={handlePostComment} className="mb-6">
            {replyingTo && (
              <div className="mb-2 flex items-center justify-between text-xs text-zinc-400 bg-[#141419] px-3 py-1.5 rounded-lg">
                <span>Replying to {replyingTo.authorName}</span>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  className="text-red-400 hover:underline cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
            <div className="flex gap-3">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={
                  currentUser
                    ? 'Add a comment or studio note...'
                    : 'Sign in to join the conversation...'
                }
                className="flex-1 px-4 py-2.5 rounded-lg bg-[#111115] border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-500"
              />
              <button
                type="submit"
                disabled={submittingComment || !commentText.trim()}
                className="px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {submittingComment ? 'Posting...' : 'Comment'}
              </button>
            </div>
          </form>

          <div className="space-y-4">
            {topComments.map((comment) => {
              const replies = getReplies(comment.id);
              return (
                <div key={comment.id} className="space-y-2.5">
                  <div className="flex gap-3">
                    <div className="w-9 h-9 rounded-full overflow-hidden bg-[#1a1a22] shrink-0">
                      {comment.authorAvatar ? (
                        <img
                          src={comment.authorAvatar}
                          alt={comment.authorName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs font-bold text-zinc-300">
                          {comment.authorName.slice(0, 1)}
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-white">{comment.authorName}</span>
                        <span className="text-zinc-500">{formatRelativeDate(comment.createdAt)}</span>
                      </div>
                      <p className="mt-1 text-sm text-zinc-300 leading-relaxed">
                        {comment.body}
                      </p>
                      <div className="mt-1 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (!currentUser) return onRequireAuth();
                            setReplyingTo(comment);
                          }}
                          className="text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
                        >
                          Reply
                        </button>
                        {currentUser &&
                          (currentUser.id === comment.userId || currentUser.role === 'admin') && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteComment(comment.id)}
                              className="text-xs font-medium text-zinc-500 hover:text-red-400 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          )}
                      </div>
                    </div>
                  </div>

                  {replies.length > 0 && (
                    <div className="pl-12 space-y-2.5">
                      {replies.map((reply) => (
                        <div key={reply.id} className="flex gap-2.5">
                          <div className="w-7 h-7 rounded-full overflow-hidden bg-[#1a1a22] shrink-0">
                            {reply.authorAvatar ? (
                              <img
                                src={reply.authorAvatar}
                                alt={reply.authorName}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-zinc-300">
                                {reply.authorName.slice(0, 1)}
                              </div>
                            )}
                          </div>
                          <div>
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold text-white">{reply.authorName}</span>
                              <span className="text-zinc-500">
                                {formatRelativeDate(reply.createdAt)}
                              </span>
                              {currentUser &&
                                (currentUser.id === reply.userId || currentUser.role === 'admin') && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteComment(reply.id)}
                                    className="text-[11px] text-zinc-500 hover:text-red-400 cursor-pointer"
                                    aria-label="Delete reply"
                                  >
                                    Delete
                                  </button>
                                )}
                            </div>
                            <p className="mt-0.5 text-sm text-zinc-300">{reply.body}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {topComments.length === 0 && (
              <p className="text-sm text-zinc-500">No comments yet. Be the first to respond.</p>
            )}
          </div>
        </section>
      </div>

      {/* Recommended Up Next Column */}
      <aside className="lg:col-span-4 space-y-3">
        <h2 className="text-sm font-semibold text-zinc-300 px-2">Recommended Next</h2>
        <div className="space-y-2">
          {recommended.map((rec) => (
            <MediaCard
              key={rec.id}
              item={rec}
              layout="compact"
              onOpenWatch={onOpenWatch}
            />
          ))}
        </div>
      </aside>

      {/* Report Modal */}
      {showReportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md rounded-xl bg-[#111115] border border-white/12 p-6">
            <h3 className="text-lg font-bold text-white mb-2">Report Content</h3>
            <p className="text-xs text-zinc-400 mb-4">
              Flag policy violations or unauthorized uploads for administrator review.
            </p>
            {reportSubmitted ? (
              <p className="text-sm text-emerald-400 py-4">Report submitted to moderation team.</p>
            ) : (
              <form onSubmit={handleSubmitReport} className="space-y-3">
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
                >
                  <option>Copyright infringement</option>
                  <option>Inappropriate or harmful content</option>
                  <option>Spam or misleading metadata</option>
                  <option>Unauthorized distribution claim</option>
                </select>
                <textarea
                  rows={3}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Provide additional context..."
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
                />
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowReportModal(false)}
                    className="px-4 py-2 rounded-lg bg-[#1a1a22] text-xs font-medium text-zinc-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    Submit Report
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Edit Thumbnail Modal */}
      {showThumbModal && item && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl bg-[#111115] border border-white/15 p-5 space-y-4 my-8">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white">Edit Video Thumbnail</h2>
                <p className="text-xs text-zinc-400 truncate max-w-xl">{item.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowThumbModal(false)}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
                aria-label="Close thumbnail editor"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ThumbnailStudioPanel
              thumbnailUrl={editThumbUrl}
              thumbnailMobileUrl={editThumbMobileUrl}
              metadata={editThumbMeta}
              videoUrl={item.mediaUrl}
              videoTitle={item.title}
              generatingAuto={regeneratingThumb}
              isEditModal
              savingExisting={savingThumb}
              onReanalyzeVideo={async () => {
                setRegeneratingThumb(true);
                try {
                  const res = await authFetch(`/api/media/${item.id}/thumbnail/regenerate`, {
                    method: 'POST',
                  });
                  const data = await res.json();
                  if (res.ok && data.item) {
                    setEditThumbUrl(data.item.thumbnailUrl);
                    setEditThumbMobileUrl(
                      data.item.thumbnailMobileUrl || data.item.thumbnailUrl,
                    );
                    setEditThumbMeta(data.metadata || null);
                    setItem((prev) =>
                      prev
                        ? {
                            ...prev,
                            thumbnailUrl: data.item.thumbnailUrl,
                            thumbnailMobileUrl: data.item.thumbnailMobileUrl,
                            thumbnailMetadataJson: data.item.thumbnailMetadataJson,
                          }
                        : prev,
                    );
                    void syncMediaThumbnailToFirestore(
                      item.id,
                      data.item.thumbnailUrl,
                      data.item.thumbnailMobileUrl,
                    ).catch(() => undefined);
                  }
                } finally {
                  setRegeneratingThumb(false);
                }
              }}
              onSaveExisting={async () => {
                setSavingThumb(true);
                try {
                  const res = await authFetch(`/api/media/${item.id}/thumbnail`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      thumbnailUrl: editThumbUrl,
                      thumbnailMobileUrl: editThumbMobileUrl || editThumbUrl,
                      metadata: editThumbMeta,
                    }),
                  });
                  const data = await res.json();
                  if (res.ok && data.item) {
                    setItem((prev) =>
                      prev
                        ? {
                            ...prev,
                            thumbnailUrl: data.item.thumbnailUrl,
                            thumbnailMobileUrl: data.item.thumbnailMobileUrl,
                            thumbnailMetadataJson: data.item.thumbnailMetadataJson,
                          }
                        : prev,
                    );
                    void syncMediaThumbnailToFirestore(
                      item.id,
                      data.item.thumbnailUrl,
                      data.item.thumbnailMobileUrl,
                    ).catch(() => undefined);
                    setShowThumbModal(false);
                  }
                } finally {
                  setSavingThumb(false);
                }
              }}
              onChange={({ thumbnailUrl: nextUrl, thumbnailMobileUrl: nextMob, metadata: nextMeta }) => {
                setEditThumbUrl(nextUrl);
                setEditThumbMobileUrl(nextMob);
                setEditThumbMeta(nextMeta);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
