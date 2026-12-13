import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ListMusic,
  MessageSquare,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/api-client';
import type { MediaItem, Playlist, UserProfile } from '../types/viber';
import { formatDuration, formatRelativeDate, formatViews } from '../utils/format';
import { MediaCard } from './MediaCard';

interface ChannelAndLibraryViewProps {
  channelId: number | null;
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onOpenWatch: (item: MediaItem) => void;
  onPlayAudio: (item: MediaItem) => void;
  onOpenChannel: (creatorId: number) => void;
  onMessageCreator?: (creatorId: number) => void;
  onNavigateSettings: () => void;
}

interface ChannelDetail {
  id: number;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
  coverUrl: string;
  accountType: string;
  isVerified: boolean;
  followersCount: number;
  isSubscribed: boolean;
}

interface HistoryRow {
  historyId: number;
  watchedAt: string;
  id: number;
  title: string;
  mediaType: 'video' | 'short' | 'music';
  thumbnailUrl: string;
  mediaUrl: string;
  audioUrl: string;
  artistName: string;
  durationSeconds: number;
  viewsCount: number;
  creatorName: string;
}

export const ChannelAndLibraryView: React.FC<ChannelAndLibraryViewProps> = ({
  channelId,
  currentUser,
  onRequireAuth,
  onOpenWatch,
  onPlayAudio,
  onOpenChannel,
  onMessageCreator,
  onNavigateSettings,
}) => {
  const targetId = channelId ?? currentUser?.id ?? null;
  const isOwnChannel = Boolean(currentUser && targetId === currentUser.id);

  const [channel, setChannel] = useState<ChannelDetail | null>(null);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [activeTab, setActiveTab] = useState<'uploads' | 'playlists' | 'history'>('uploads');
  const [loading, setLoading] = useState(true);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');

  const loadChannel = async () => {
    if (!targetId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await optionalAuthFetch(`/api/channels/${targetId}`);
      if (res.ok) {
        const data = await res.json();
        setChannel(data.channel);
        setMedia(data.media || []);
      }
      if (isOwnChannel) {
        const [plRes, histRes] = await Promise.all([
          authFetch('/api/playlists'),
          authFetch('/api/history'),
        ]);
        if (plRes.ok) {
          const plData = await plRes.json();
          setPlaylists(plData.playlists || []);
        }
        if (histRes.ok) {
          const histData = await histRes.json();
          setHistory(histData.history || []);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadChannel();
  }, [targetId, currentUser?.id]);

  if (!targetId) {
    return (
      <div className="max-w-2xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
        <h2 className="text-xl font-bold text-white">Sign in to view My Channel</h2>
        <p className="text-sm text-zinc-400 mt-2 mb-6">
          Customize your artist banner, organize playlists, and track your watch history.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-6 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const handleToggleSubscribe = async () => {
    if (!currentUser) return onRequireAuth();
    if (!channel) return;
    const res = await authFetch(`/api/subscriptions/${channel.id}`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setChannel({
        ...channel,
        isSubscribed: data.isSubscribed,
        followersCount: data.followersCount,
      });
    }
  };

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlaylistTitle.trim()) return;
    const res = await authFetch('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ title: newPlaylistTitle.trim() }),
    });
    if (res.ok) {
      setNewPlaylistTitle('');
      await loadChannel();
    }
  };

  const handleClearHistory = async () => {
    await authFetch('/api/history', { method: 'DELETE' });
    setHistory([]);
  };

  if (loading) {
    return <p className="text-sm text-zinc-400">Loading channel...</p>;
  }

  if (!channel) {
    return <p className="text-sm text-zinc-400">Channel not found.</p>;
  }

  return (
    <div className="space-y-6">
      {/* Cover Banner */}
      <div className="relative h-44 md:h-56 w-full rounded-xl overflow-hidden bg-[#121217] border border-white/10">
        {channel.coverUrl ? (
          <img
            src={channel.coverUrl}
            alt={`${channel.displayName} banner`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-r from-[#17171f] via-[#1f1216] to-[#111116]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
      </div>

      {/* Channel Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-white/10">
        <div className="flex items-center gap-4">
          <div className="w-20 h-20 rounded-full overflow-hidden bg-[#1a1a22] border-2 border-white/15 shrink-0">
            {channel.avatarUrl ? (
              <img
                src={channel.avatarUrl}
                alt={channel.displayName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-2xl font-bold text-white">
                {channel.displayName.slice(0, 1)}
              </div>
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-white">{channel.displayName}</h1>
              {channel.isVerified && <CheckCircle2 className="w-5 h-5 text-zinc-200" />}
            </div>
            <p className="text-xs text-zinc-400 tabular-nums mt-0.5">
              @{channel.username} · {formatViews(channel.followersCount)} subscribers ·{' '}
              {media.length} uploads · {channel.accountType}
            </p>
            {channel.bio && (
              <p className="text-sm text-zinc-300 mt-2 max-w-2xl">{channel.bio}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {isOwnChannel ? (
            <button
              type="button"
              onClick={onNavigateSettings}
              className="px-4 py-2 rounded-lg bg-[#191920] border border-white/12 text-xs font-semibold text-white hover:bg-[#23232c] cursor-pointer"
            >
              Customize Channel
            </button>
          ) : (
            <div className="flex items-center gap-2.5">
              {onMessageCreator && (
                <button
                  type="button"
                  onClick={() => {
                    if (!currentUser) return onRequireAuth();
                    onMessageCreator(channel.id);
                  }}
                  className="px-4 py-2.5 rounded-lg bg-[#1b1b22] hover:bg-[#25252e] text-zinc-200 border border-white/12 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Message</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleToggleSubscribe}
                className={`px-5 py-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  channel.isSubscribed
                    ? 'bg-[#1b1b22] text-zinc-200 border border-white/12'
                    : 'bg-red-600 text-white hover:bg-red-500'
                }`}
              >
                {channel.isSubscribed ? 'Subscribed' : 'Subscribe'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      {isOwnChannel && (
        <div className="flex items-center gap-2 border-b border-white/10 pb-3">
          {[
            { id: 'uploads' as const, label: `Uploads (${media.length})` },
            { id: 'playlists' as const, label: `Playlists (${playlists.length})` },
            { id: 'history' as const, label: `Watch History (${history.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === tab.id
                  ? 'bg-white text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {activeTab === 'uploads' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {media.map((item) => (
            <MediaCard
              key={item.id}
              item={{
                ...item,
                creatorName: channel.displayName,
                creatorUsername: channel.username,
                creatorAvatar: channel.avatarUrl,
                creatorVerified: channel.isVerified,
              }}
              onOpenWatch={onOpenWatch}
              onPlayAudio={onPlayAudio}
              onOpenChannel={onOpenChannel}
            />
          ))}
          {media.length === 0 && (
            <p className="col-span-full text-sm text-zinc-500 py-8">
              No public uploads on this channel yet.
            </p>
          )}
        </div>
      )}

      {activeTab === 'playlists' && isOwnChannel && (
        <div className="space-y-6">
          <form onSubmit={handleCreatePlaylist} className="flex gap-3 max-w-md">
            <input
              type="text"
              value={newPlaylistTitle}
              onChange={(e) => setNewPlaylistTitle(e.target.value)}
              placeholder="New playlist title..."
              className="flex-1 px-3.5 py-2 rounded-lg bg-[#111115] border border-white/12 text-sm text-white"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create</span>
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {playlists.map((pl) => (
              <div
                key={pl.id}
                className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ListMusic className="w-4 h-4 text-red-500" />
                    <h3 className="text-base font-semibold text-white">{pl.title}</h3>
                  </div>
                  <span className="text-xs text-zinc-500 tabular-nums">
                    {pl.items.length} items
                  </span>
                </div>
                <div className="space-y-2">
                  {pl.items.map((entry) => (
                    <div
                      key={entry.mediaId}
                      className="flex items-center justify-between gap-3 p-2 rounded-lg bg-[#09090c] border border-white/5"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onOpenWatch({
                            id: entry.mediaId,
                            creatorId: channel.id,
                            mediaType: entry.mediaType as 'video' | 'short' | 'music',
                            title: entry.title,
                            description: '',
                            category: 'Music',
                            genre: '',
                            artistName: entry.artistName,
                            featuringArtists: '',
                            releaseDate: '',
                            mediaUrl: entry.mediaUrl,
                            audioUrl: entry.audioUrl,
                            thumbnailUrl: entry.thumbnailUrl,
                            durationSeconds: entry.durationSeconds,
                            viewsCount: 0,
                            likesCount: 0,
                            dislikesCount: 0,
                            moderationStatus: 'approved',
                            isAdEnabled: false,
                            createdAt: new Date().toISOString(),
                            creatorName: entry.artistName || channel.displayName,
                            creatorUsername: channel.username,
                            creatorAvatar: channel.avatarUrl,
                            creatorVerified: channel.isVerified,
                          })
                        }
                        className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        <span className="text-xs text-white truncate">{entry.title}</span>
                      </button>
                      <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                        {formatDuration(entry.durationSeconds)}
                      </span>
                    </div>
                  ))}
                  {pl.items.length === 0 && (
                    <p className="text-xs text-zinc-500">
                      Use the Save button on any video or track to add it here.
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'history' && isOwnChannel && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-zinc-400" />
              <span>Recently Watched & Streamed</span>
            </h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={handleClearHistory}
                className="px-3 py-1.5 rounded-lg bg-[#18181f] text-xs text-zinc-300 hover:text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear History</span>
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {history.map((h) => (
              <div
                key={h.historyId}
                onClick={() =>
                  onOpenWatch({
                    id: h.id,
                    creatorId: channel.id,
                    mediaType: h.mediaType,
                    title: h.title,
                    description: '',
                    category: 'History',
                    genre: '',
                    artistName: h.artistName,
                    featuringArtists: '',
                    releaseDate: '',
                    mediaUrl: h.mediaUrl,
                    audioUrl: h.audioUrl,
                    thumbnailUrl: h.thumbnailUrl,
                    durationSeconds: h.durationSeconds,
                    viewsCount: h.viewsCount,
                    likesCount: 0,
                    dislikesCount: 0,
                    moderationStatus: 'approved',
                    isAdEnabled: false,
                    createdAt: h.watchedAt,
                    creatorName: h.creatorName,
                    creatorUsername: '',
                    creatorAvatar: '',
                    creatorVerified: false,
                  })
                }
                className="flex items-center gap-3 p-3 rounded-xl bg-[#111115] border border-white/10 hover:border-white/25 cursor-pointer"
              >
                <img
                  src={h.thumbnailUrl}
                  alt={h.title}
                  referrerPolicy="no-referrer"
                  className="w-24 aspect-video rounded object-cover shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{h.title}</p>
                  <p className="text-xs text-zinc-400 truncate">
                    {h.artistName || h.creatorName} · Watched {formatRelativeDate(h.watchedAt)}
                  </p>
                </div>
              </div>
            ))}
            {history.length === 0 && (
              <p className="text-sm text-zinc-500">Your watch history is empty.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
