import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Pause,
  Play,
  ThumbsUp,
  UserPlus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { authFetch } from '../lib/api-client';
import type { MediaItem, UserProfile } from '../types/viber';
import { formatViews, isVideoFileUrl } from '../utils/format';

interface ShortsViewProps {
  items: MediaItem[];
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onOpenWatch: (item: MediaItem) => void;
  onOpenChannel: (creatorId: number) => void;
}

export const ShortsView: React.FC<ShortsViewProps> = ({
  items,
  currentUser,
  onRequireAuth,
  onOpenWatch,
  onOpenChannel,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [localLikes, setLocalLikes] = useState<Record<number, number>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const current = items[activeIndex];

  useEffect(() => {
    setPlaying(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [activeIndex]);

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#111115] p-12 text-center">
        <p className="text-base font-semibold text-white">No Shorts uploaded yet</p>
        <p className="text-sm text-zinc-400 mt-1">
          Upload a vertical 9:16 video or beat reel from the Upload studio.
        </p>
      </div>
    );
  }

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.play().catch(() => {});
      setPlaying(true);
    }
  };

  const handleLike = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const res = await authFetch(`/api/media/${current.id}/react`, {
      method: 'POST',
      body: JSON.stringify({ reaction: 'like' }),
    });
    if (res.ok) {
      const data = await res.json();
      setLocalLikes((prev) => ({ ...prev, [current.id]: data.likesCount }));
    }
  };

  const handleSubscribe = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    await authFetch(`/api/subscriptions/${current.creatorId}`, { method: 'POST' });
  };

  const isRealVideo = isVideoFileUrl(current.mediaUrl);
  const likesDisplay = localLikes[current.id] ?? current.likesCount;

  return (
    <div className="flex flex-col items-center justify-center py-2">
      <div className="flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-6 w-full">
        {/* Vertical 9:16 Stage */}
        <div className="relative w-full max-w-[360px] sm:w-[380px] aspect-[9/16] rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl">
          {isRealVideo ? (
            <video
              key={current.mediaUrl}
              src={current.mediaUrl}
              poster={current.thumbnailUrl}
              controls
              loop
              playsInline
              className="w-full h-full object-cover"
            />
          ) : (
            <>
              <img
                src={current.thumbnailUrl}
                alt={current.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <audio
                ref={audioRef}
                src={current.audioUrl || current.mediaUrl}
                loop
                muted={muted}
              />
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={playing ? 'Pause short' : 'Play short'}
                className="absolute inset-0 flex items-center justify-center bg-black/20 hover:bg-black/30 transition-colors cursor-pointer"
              >
                {!playing && (
                  <div className="w-16 h-16 rounded-full bg-red-600/90 text-white flex items-center justify-center shadow-xl">
                    <Play className="w-7 h-7 fill-current ml-1" />
                  </div>
                )}
              </button>
            </>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black via-black/70 to-transparent" />

          {/* Bottom Info Overlay */}
          <div className="absolute bottom-4 left-4 right-16 z-10">
            <div className="flex items-center gap-2.5 mb-2">
              <button
                type="button"
                onClick={() => onOpenChannel(current.creatorId)}
                className="text-sm font-bold text-white hover:underline cursor-pointer"
              >
                @{current.creatorUsername}
              </button>
              <button
                type="button"
                onClick={handleSubscribe}
                className="px-2.5 py-1 rounded-md bg-red-600 text-[11px] font-semibold text-white hover:bg-red-500 cursor-pointer flex items-center gap-1"
              >
                <UserPlus className="w-3 h-3" />
                <span>Follow</span>
              </button>
            </div>
            <p className="text-sm text-zinc-100 leading-snug line-clamp-2">
              {current.title}
            </p>
            <p className="mt-1 text-xs text-zinc-400 tabular-nums">
              {formatViews(current.viewsCount)} plays · {current.genre || 'Shorts'}
            </p>
          </div>

          {/* Right Action Column */}
          <div className="absolute bottom-4 right-3 z-10 flex flex-col items-center gap-4">
            <button
              type="button"
              onClick={handleLike}
              className="flex flex-col items-center gap-1 text-white cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-black/60 border border-white/15 flex items-center justify-center hover:bg-red-600 transition-colors">
                <ThumbsUp className="w-4 h-4" />
              </div>
              <span className="text-[11px] font-mono tabular-nums">
                {formatViews(likesDisplay)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onOpenWatch(current)}
              className="flex flex-col items-center gap-1 text-white cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-black/60 border border-white/15 flex items-center justify-center hover:bg-white/15 transition-colors">
                <MessageSquare className="w-4 h-4" />
              </div>
              <span className="text-[11px]">Comments</span>
            </button>

            {!isRealVideo && (
              <>
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label="Play or pause"
                  className="w-10 h-10 rounded-full bg-black/60 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label="Toggle mute"
                  className="w-10 h-10 rounded-full bg-black/60 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Next / Previous Reel Controls */}
        <div className="flex flex-row sm:flex-col items-center gap-3">
          <button
            type="button"
            disabled={activeIndex === 0}
            onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
            aria-label="Previous short"
            className="w-11 h-11 rounded-full bg-[#141419] border border-white/12 text-white flex items-center justify-center hover:bg-[#1d1d24] disabled:opacity-30 cursor-pointer"
          >
            <ChevronUp className="w-5 h-5" />
          </button>
          <span className="text-xs font-mono tabular-nums text-zinc-400 text-center">
            {activeIndex + 1}/{items.length}
          </span>
          <button
            type="button"
            disabled={activeIndex >= items.length - 1}
            onClick={() => setActiveIndex((i) => Math.min(items.length - 1, i + 1))}
            aria-label="Next short"
            className="w-11 h-11 rounded-full bg-[#141419] border border-white/12 text-white flex items-center justify-center hover:bg-[#1d1d24] disabled:opacity-30 cursor-pointer"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
};
