import React, { useEffect, useRef, useState } from 'react';
import {
  Disc3,
  Download,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MediaItem } from '../types/viber';
import { formatDuration } from '../utils/format';

interface BottomMusicPlayerProps {
  track: MediaItem | null;
  queue: MediaItem[];
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSelectTrack: (item: MediaItem) => void;
  onOpenWatch: (item: MediaItem) => void;
  onClose: () => void;
}

export const BottomMusicPlayer: React.FC<BottomMusicPlayerProps> = ({
  track,
  queue,
  isPlaying,
  onTogglePlay,
  onSelectTrack,
  onOpenWatch,
  onClose,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);

  const src = track?.audioUrl || track?.mediaUrl || '';

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (isPlaying) {
      audio.play().catch(() => {
        // Browser autoplay policies may pause until user interaction
      });
    } else {
      audio.pause();
    }
  }, [isPlaying, src, track?.id]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
  }, [volume, muted]);

  if (!track) return null;

  const currentIdx = queue.findIndex((q) => q.id === track.id);
  const handlePrev = () => {
    if (queue.length === 0) return;
    const prevIdx = currentIdx > 0 ? currentIdx - 1 : queue.length - 1;
    onSelectTrack(queue[prevIdx]);
  };
  const handleNext = () => {
    if (queue.length === 0) return;
    const nextIdx = currentIdx >= 0 && currentIdx < queue.length - 1 ? currentIdx + 1 : 0;
    onSelectTrack(queue[nextIdx]);
  };

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 h-20 bg-[#0b0b0f]/95 backdrop-blur-md border-t border-white/12 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 sm:gap-4">
      <audio
        ref={audioRef}
        src={src}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || track.durationSeconds)}
        onEnded={handleNext}
      />

      {/* Left: Track Artwork & Title */}
      <div
        onClick={() => onOpenWatch(track)}
        className="flex items-center gap-2.5 sm:gap-3 min-w-0 w-36 sm:w-56 md:w-72 cursor-pointer group shrink-0 sm:shrink"
      >
        <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#18181f] border border-white/10 shrink-0">
          {track.thumbnailUrl ? (
            <img
              src={track.thumbnailUrl}
              alt={track.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Disc3 className="w-5 h-5 text-red-500" />
            </div>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white truncate group-hover:underline">
            {track.title}
          </p>
          <p className="text-xs text-zinc-400 truncate">
            {track.artistName || track.creatorName}
          </p>
        </div>
      </div>

      {/* Center: Playback & Seek */}
      <div className="flex-1 max-w-xl flex flex-col items-center gap-1.5">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={handlePrev}
            aria-label="Previous track"
            className="text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="w-9 h-9 rounded-full bg-white text-black hover:bg-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>
          <button
            type="button"
            onClick={handleNext}
            aria-label="Next track"
            className="text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        <div className="w-full flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-zinc-400">
          <span className="w-9 text-right">{formatDuration(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(1, duration || track.durationSeconds || 20)}
            value={currentTime}
            onChange={(e) => {
              const nextTime = Number(e.target.value);
              setCurrentTime(nextTime);
              if (audioRef.current) {
                audioRef.current.currentTime = nextTime;
              }
            }}
            aria-label="Seek track timeline"
            className="flex-1 h-1 accent-red-600 cursor-pointer"
          />
          <span className="w-9">{formatDuration(duration || track.durationSeconds)}</span>
        </div>
      </div>

      {/* Right: Download, Volume & Dismiss */}
      <div className="flex items-center gap-1.5 sm:gap-3 md:w-52 justify-end shrink-0">
        <a
          href={`/api/media/${track.id}/download`}
          download
          aria-label={`Download ${track.title}`}
          title="Download track"
          className="p-1.5 text-zinc-400 hover:text-white transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" />
        </a>
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          className="hidden sm:inline-flex text-zinc-400 hover:text-white cursor-pointer"
        >
          {muted || volume === 0 ? (
            <VolumeX className="w-4 h-4" />
          ) : (
            <Volume2 className="w-4 h-4" />
          )}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          onChange={(e) => {
            setMuted(false);
            setVolume(Number(e.target.value));
          }}
          aria-label="Audio volume"
          className="hidden md:block w-20 h-1 accent-white cursor-pointer"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close music player"
          className="p-1.5 text-zinc-500 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
