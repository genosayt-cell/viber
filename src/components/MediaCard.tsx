import React, { useState } from 'react';
import { CheckCircle2, Disc3, Play, Plus } from 'lucide-react';
import type { MediaItem } from '../types/viber';
import { formatDuration, formatRelativeDate, formatViews } from '../utils/format';

interface MediaCardProps {
  item: MediaItem;
  onOpenWatch: (item: MediaItem) => void;
  onPlayAudio?: (item: MediaItem) => void;
  onOpenChannel?: (creatorId: number) => void;
  layout?: 'grid' | 'compact';
}

export const MediaCard: React.FC<MediaCardProps> = ({
  item,
  onOpenWatch,
  onPlayAudio,
  onOpenChannel,
  layout = 'grid',
}) => {
  const [imgError, setImgError] = useState(false);
  const isMusic = item.mediaType === 'music';

  if (layout === 'compact') {
    return (
      <div
        onClick={() => onOpenWatch(item)}
        className="group flex gap-3 p-2 rounded-lg hover:bg-[#141419] transition-colors cursor-pointer"
      >
        <div className="relative w-36 aspect-video shrink-0 rounded-md overflow-hidden bg-[#16161c] border border-white/8">
          {!imgError && item.thumbnailUrl ? (
            <img
              src={item.thumbnailUrl}
              srcSet={
                item.thumbnailMobileUrl && item.thumbnailMobileUrl !== item.thumbnailUrl
                  ? `${item.thumbnailMobileUrl} 640w, ${item.thumbnailUrl} 1280w`
                  : undefined
              }
              sizes="144px"
              loading="lazy"
              decoding="async"
              alt={item.title}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#191920] to-[#0d0d11]">
              <Disc3 className="w-6 h-6 text-zinc-500" />
            </div>
          )}
          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[11px] font-mono tabular-nums bg-black/85 text-white rounded">
            {formatDuration(item.durationSeconds)}
          </span>
        </div>
        <div className="min-w-0 flex-1 py-0.5">
          <h4 className="text-sm font-medium text-zinc-100 line-clamp-2 leading-snug group-hover:text-white">
            {item.title}
          </h4>
          <p className="mt-1 text-xs text-zinc-400 truncate">
            {item.artistName || item.creatorName}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
            {formatViews(item.viewsCount)} plays · {formatRelativeDate(item.createdAt)}
          </p>
        </div>
      </div>
    );
  }

  return (
    <article className="group flex flex-col">
      <div
        onClick={() => onOpenWatch(item)}
        className={`relative w-full ${isMusic ? 'aspect-square' : 'aspect-video'} rounded-xl overflow-hidden bg-[#121217] border border-white/10 cursor-pointer`}
      >
        {!imgError && item.thumbnailUrl ? (
          <img
            src={item.thumbnailUrl}
            srcSet={
              item.thumbnailMobileUrl && item.thumbnailMobileUrl !== item.thumbnailUrl
                ? `${item.thumbnailMobileUrl} 640w, ${item.thumbnailUrl} 1280w`
                : undefined
            }
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 340px"
            loading="lazy"
            decoding="async"
            alt={item.title}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 bg-gradient-to-br from-[#1b1b22] to-[#0b0b0e] text-center">
            <Disc3 className="w-8 h-8 text-red-500 mb-2" />
            <span className="text-xs font-medium text-zinc-300 line-clamp-2">{item.title}</span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-80 group-hover:opacity-100 transition-opacity" />

        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-zinc-200 truncate">
            {item.boostCampaignId ? (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/90 text-black font-semibold mr-1.5">
                Promoted
              </span>
            ) : null}
            {isMusic ? item.genre || 'Music' : item.category}
          </span>
          <span className="px-1.5 py-0.5 text-[11px] font-mono tabular-nums bg-black/85 text-zinc-100 rounded">
            {formatDuration(item.durationSeconds)}
          </span>
        </div>

        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          {isMusic && onPlayAudio ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlayAudio(item);
              }}
              aria-label={`Play ${item.title}`}
              className="w-11 h-11 rounded-full bg-red-600 text-white flex items-center justify-center shadow-lg hover:bg-red-500 transition-colors cursor-pointer"
            >
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </button>
          ) : (
            <div className="w-11 h-11 rounded-full bg-black/80 border border-white/20 text-white flex items-center justify-center">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 flex gap-3 items-start">
        <button
          type="button"
          onClick={() => onOpenChannel?.(item.creatorId)}
          className="w-9 h-9 rounded-full overflow-hidden bg-[#1a1a22] border border-white/10 shrink-0 cursor-pointer"
          aria-label={`Open channel ${item.creatorName}`}
        >
          {item.creatorAvatar ? (
            <img
              src={item.creatorAvatar}
              alt={item.creatorName}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-xs font-semibold text-zinc-300">
              {(item.creatorName || 'V').slice(0, 1).toUpperCase()}
            </div>
          )}
        </button>

        <div className="min-w-0 flex-1">
          <h3
            onClick={() => onOpenWatch(item)}
            className="text-[15px] font-semibold text-zinc-100 leading-snug line-clamp-2 cursor-pointer hover:text-white"
          >
            {item.title}
          </h3>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400">
            <button
              type="button"
              onClick={() => onOpenChannel?.(item.creatorId)}
              className="hover:text-zinc-200 truncate cursor-pointer"
            >
              {item.artistName || item.creatorName}
            </button>
            {item.creatorVerified && (
              <CheckCircle2 className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
            )}
          </div>
          <p className="mt-0.5 text-xs text-zinc-500 tabular-nums truncate">
            {formatViews(item.viewsCount)} {isMusic ? 'streams' : 'views'} ·{' '}
            {formatRelativeDate(item.createdAt)}
          </p>
        </div>

        {onPlayAudio && (
          <button
            type="button"
            onClick={() => onPlayAudio(item)}
            title="Play in bottom audio bar"
            aria-label={`Queue ${item.title} in music bar`}
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 transition-colors shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        )}
      </div>
    </article>
  );
};
