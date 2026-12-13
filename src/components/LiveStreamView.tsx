import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Camera,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Flag,
  Heart,
  Play,
  Radio,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  UserCircle2,
  Users,
  Video,
} from 'lucide-react';
import { authFetch, optionalAuthFetch } from '../lib/api-client';
import type {
  LiveChatMessage,
  LiveStreamItem,
  MediaItem,
  UserProfile,
} from '../types/viber';
import { formatRelativeDate, isVideoFileUrl } from '../utils/format';

interface LiveStreamViewProps {
  currentUser: UserProfile | null;
  initialMode?: 'hub' | 'broadcast';
  initialStreamId?: number | null;
  onRequireAuth: () => void;
  onOpenChannel: (creatorId: number) => void;
  onOpenWatch: (item: MediaItem) => void;
}

export const LiveStreamView: React.FC<LiveStreamViewProps> = ({
  currentUser,
  initialMode = 'hub',
  initialStreamId = null,
  onRequireAuth,
  onOpenChannel,
  onOpenWatch,
}) => {
  const [viewMode, setViewMode] = useState<'hub' | 'broadcast' | 'room'>(
    initialStreamId ? 'room' : initialMode === 'broadcast' ? 'broadcast' : 'hub',
  );
  const [activeStreams, setActiveStreams] = useState<LiveStreamItem[]>([]);
  const [replays, setReplays] = useState<LiveStreamItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  // Room / Watch state
  const [activeStream, setActiveStream] = useState<LiveStreamItem | null>(null);
  const [chatMessages, setChatMessages] = useState<LiveChatMessage[]>([]);
  const [liveViewerCount, setLiveViewerCount] = useState(0);
  const [liveLikesCount, setLiveLikesCount] = useState(0);
  const [liveFrameUrl, setLiveFrameUrl] = useState<string>('');
  const [streamQuality, setStreamQuality] = useState<'1080p' | '720p' | '360p'>('720p');
  const [chatInput, setChatInput] = useState('');
  const [roomError, setRoomError] = useState('');
  const [roomNotice, setRoomNotice] = useState('');
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('Abusive or harmful broadcast');
  const [reportDetails, setReportDetails] = useState('');
  const [blockedUsers, setBlockedUsers] = useState<number[]>([]);

  // Broadcaster setup & MediaRecorder state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Live Performances');
  const [thumbnailUrl, setThumbnailUrl] = useState(
    '/src/assets/images/thumb_live_session_1797005894435.jpg',
  );
  const [streamIngestMode, setStreamIngestMode] = useState<'browser_webcam' | 'rtmp_ingest'>(
    'browser_webcam',
  );
  const [showStreamKey, setShowStreamKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [startingStream, setStartingStream] = useState(false);
  const [endingStream, setEndingStream] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const frameTimerRef = useRef<number | null>(null);
  const startedTimestampRef = useRef<number>(0);

  const loadDirectory = async () => {
    setLoadingList(true);
    try {
      const res = await optionalAuthFetch('/api/live');
      if (res.ok) {
        const data = await res.json();
        setActiveStreams(data.activeStreams || []);
        setReplays(data.replays || []);
      }
      if (currentUser) {
        const blkRes = await authFetch('/api/users/blocks');
        if (blkRes.ok) {
          const blk = await blkRes.json();
          setBlockedUsers((blk.blocks || []).map((b: { blockedUserId: number }) => b.blockedUserId));
        }
      }
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    void loadDirectory();
  }, [currentUser?.id]);

  useEffect(() => {
    if (initialStreamId) {
      void openStreamRoom(initialStreamId);
    } else if (initialMode === 'broadcast') {
      setViewMode('broadcast');
    }
  }, [initialStreamId, initialMode]);

  const stopCameraAndTimers = () => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current);
      frameTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setCameraReady(false);
  };

  const closeWebSocket = () => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopCameraAndTimers();
      closeWebSocket();
    };
  }, []);

  const connectRoomWebSocket = async (
    streamId: number,
    role: 'viewer' | 'broadcaster',
    streamKey?: string,
  ) => {
    closeWebSocket();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'join_stream',
          streamId,
          role,
          streamKey,
        }),
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as Record<string, unknown>;
        if (msg.type === 'joined') {
          setLiveViewerCount(Number(msg.viewerCount || 0));
          setLiveLikesCount(Number(msg.likesCount || 0));
          setChatMessages((msg.messages as LiveChatMessage[]) || []);
        } else if (msg.type === 'viewer_count') {
          setLiveViewerCount(Number(msg.viewerCount || 0));
        } else if (msg.type === 'likes_updated') {
          setLiveLikesCount(Number(msg.likesCount || 0));
        } else if (msg.type === 'chat_message' && msg.message) {
          const incoming = msg.message as LiveChatMessage;
          setChatMessages((prev) => [...prev.slice(-120), incoming]);
        } else if (msg.type === 'chat_deleted') {
          const delId = Number(msg.messageId);
          setChatMessages((prev) => prev.filter((m) => m.id !== delId));
        } else if (msg.type === 'media_frame' && typeof msg.frameData === 'string') {
          setLiveFrameUrl(msg.frameData);
        } else if (msg.type === 'stream_ended') {
          setActiveStream((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'ended',
                  recordingUrl: (msg.recordingUrl as string) || prev.recordingUrl,
                  replayMediaId: (msg.replayMediaId as number | null) ?? prev.replayMediaId,
                }
              : prev,
          );
          setLiveViewerCount(0);
          setRoomNotice(String(msg.reason || 'Live broadcast has ended.'));
        } else if (msg.type === 'error') {
          setRoomError(String(msg.error || 'Live stream connection notice'));
        }
      } catch {
        // ignore malformed packets
      }
    };
  };

  const openStreamRoom = async (streamId: number) => {
    setRoomError('');
    setRoomNotice('');
    setLiveFrameUrl('');
    const res = await optionalAuthFetch(`/api/live/${streamId}`);
    const data = await res.json();
    if (!res.ok) {
      setRoomError(data.error || 'Could not join stream.');
      return;
    }
    const stream = data.stream as LiveStreamItem;
    setActiveStream(stream);
    setLiveViewerCount(stream.viewerCount);
    setLiveLikesCount(stream.likesCount);
    setViewMode('room');
    await connectRoomWebSocket(
      stream.id,
      currentUser?.id === stream.creatorId ? 'broadcaster' : 'viewer',
      stream.streamKey,
    );
  };

  const startCameraPreview = async (quality: '1080p' | '720p' | '360p' = streamQuality) => {
    setCameraError('');
    try {
      stopCameraAndTimers();
      const dims =
        quality === '1080p'
          ? { width: 1280, height: 720 }
          : quality === '720p'
            ? { width: 854, height: 480 }
            : { width: 640, height: 360 };
      const stream = await navigator.mediaDevices.getUserMedia({
        video: dims,
        audio: true,
      });
      mediaStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        await localVideoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
      return stream;
    } catch (err: unknown) {
      setCameraError(
        err instanceof Error
          ? `Camera/microphone unavailable: ${err.message}. You can still broadcast using RTMP/Encoder ingest mode.`
          : 'Camera permission denied.',
      );
      return null;
    }
  };

  const handleGoLive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return onRequireAuth();
    setRoomError('');
    setRoomNotice('');
    setStartingStream(true);
    try {
      let mediaStream = mediaStreamRef.current;
      if (streamIngestMode === 'browser_webcam' && !mediaStream) {
        mediaStream = await startCameraPreview(streamQuality);
      }

      const res = await authFetch('/api/live/start', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          category,
          thumbnailUrl,
          streamMode: streamIngestMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to go live.');

      const created = data.stream as LiveStreamItem;
      setActiveStream(created);
      setLiveViewerCount(0);
      setLiveLikesCount(0);
      startedTimestampRef.current = Date.now();
      setViewMode('room');

      await connectRoomWebSocket(created.id, 'broadcaster', created.streamKey);

      // Start MediaRecorder for automatic VOD replay on end + live WebSocket frame relay
      if (mediaStream && streamIngestMode === 'browser_webcam') {
        recordedChunksRef.current = [];
        try {
          const rec = new MediaRecorder(mediaStream, {
            mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
              ? 'video/webm;codecs=vp8,opus'
              : 'video/webm',
          });
          rec.ondataavailable = (ev) => {
            if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
          };
          rec.start(1000);
          recorderRef.current = rec;
        } catch {
          // MediaRecorder optional fallback
        }

        // Relay live compressed frames to connected viewers over /ws/live
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        frameTimerRef.current = window.setInterval(() => {
          const vid = localVideoRef.current;
          const ws = wsRef.current;
          if (!vid || !ctx || !ws || ws.readyState !== WebSocket.OPEN || vid.readyState < 2) {
            return;
          }
          const w = streamQuality === '1080p' ? 640 : streamQuality === '720p' ? 480 : 320;
          const h = Math.round((w * 9) / 16);
          canvas.width = w;
          canvas.height = h;
          ctx.drawImage(vid, 0, 0, w, h);
          const frameData = canvas.toDataURL('image/jpeg', 0.55);
          ws.send(JSON.stringify({ type: 'media_frame', frameData, quality: streamQuality }));
        }, 280);
      }

      void loadDirectory();
    } catch (err: unknown) {
      setRoomError(err instanceof Error ? err.message : 'Unable to start live stream.');
    } finally {
      setStartingStream(false);
    }
  };

  const handleEndBroadcast = async () => {
    if (!activeStream) return;
    setEndingStream(true);
    try {
      if (frameTimerRef.current !== null) {
        window.clearInterval(frameTimerRef.current);
        frameTimerRef.current = null;
      }

      let recordedBlob: Blob | null = null;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          const rec = recorderRef.current!;
          rec.onstop = () => resolve();
          rec.stop();
        });
        if (recordedChunksRef.current.length > 0) {
          recordedBlob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        }
      }

      stopCameraAndTimers();

      const fd = new FormData();
      const elapsedSec = Math.max(
        1,
        Math.round((Date.now() - (startedTimestampRef.current || Date.now())) / 1000),
      );
      fd.append('durationSeconds', String(elapsedSec));
      if (recordedBlob && recordedBlob.size > 0) {
        fd.append('recording', recordedBlob, `viber_live_${activeStream.id}.webm`);
      }

      const res = await authFetch(`/api/live/${activeStream.id}/end`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to end stream.');

      setActiveStream((prev) => (prev ? { ...prev, ...data.stream } : data.stream));
      setRoomNotice(
        data.stream?.recordingUrl
          ? 'Broadcast ended and recorded replay published to your channel.'
          : 'Live broadcast ended.',
      );
      void loadDirectory();
    } catch (err: unknown) {
      setRoomError(err instanceof Error ? err.message : 'Could not end live stream.');
    } finally {
      setEndingStream(false);
    }
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return onRequireAuth();
    if (!chatInput.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'chat_message', body: chatInput.trim() }));
    setChatInput('');
  };

  const handleLikeStream = async () => {
    if (!currentUser) return onRequireAuth();
    if (!activeStream) return;
    const res = await authFetch(`/api/live/${activeStream.id}/like`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setLiveLikesCount(data.likesCount);
      setActiveStream((prev) => (prev ? { ...prev, userLiked: data.liked } : prev));
    }
  };

  const handleSubscribeCreator = async () => {
    if (!currentUser) return onRequireAuth();
    if (!activeStream) return;
    const res = await authFetch(`/api/subscriptions/${activeStream.creatorId}`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = await res.json();
      setActiveStream((prev) =>
        prev
          ? {
              ...prev,
              isSubscribed: data.isSubscribed,
              creatorFollowersCount: data.followersCount,
            }
          : prev,
      );
    }
  };

  const handleDeleteChat = async (msgId: number) => {
    if (!activeStream) return;
    await authFetch(`/api/live/${activeStream.id}/chat/${msgId}`, { method: 'DELETE' });
  };

  const handleBlockUser = async (blockedUserId: number, label: string) => {
    if (!currentUser) return onRequireAuth();
    const res = await authFetch('/api/users/block', {
      method: 'POST',
      body: JSON.stringify({ blockedUserId, reason: 'Blocked during live stream' }),
    });
    if (res.ok) {
      setBlockedUsers((prev) => [...prev, blockedUserId]);
      setChatMessages((prev) => prev.filter((m) => m.userId !== blockedUserId));
      setRoomNotice(`Blocked ${label}. You will no longer see their messages.`);
    }
  };

  const handleUploadThumbnail = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await authFetch('/api/upload/file', { method: 'POST', body: fd });
    if (res.ok) {
      const d = await res.json();
      setThumbnailUrl(d.url);
    }
  };

  const handleReportStream = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !activeStream) return;
    await authFetch('/api/reports', {
      method: 'POST',
      body: JSON.stringify({
        reason: reportReason,
        details: `Live Stream #${activeStream.id} (${activeStream.title}): ${reportDetails}`,
      }),
    });
    setShowReportModal(false);
    setReportDetails('');
    setRoomNotice('Report submitted to platform moderators.');
  };

  // ROOM VIEW (WATCHING OR BROADCASTING ACTIVE STREAM)
  if (viewMode === 'room' && activeStream) {
    const isBroadcaster = currentUser?.id === activeStream.creatorId;
    const visibleChat = chatMessages.filter((m) => !blockedUsers.includes(m.userId));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              stopCameraAndTimers();
              closeWebSocket();
              setViewMode('hub');
              void loadDirectory();
            }}
            className="text-xs font-semibold text-zinc-400 hover:text-white cursor-pointer"
          >
            Back to Live Directory
          </button>

          <div className="flex items-center gap-3 text-xs">
            {activeStream.status === 'live' ? (
              <span className="inline-flex items-center gap-1.5 font-bold text-red-400">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                LIVE
              </span>
            ) : (
              <span className="font-semibold text-zinc-400 uppercase">
                {activeStream.status === 'suspended' ? 'Suspended' : 'Recorded Replay'}
              </span>
            )}
            <span className="text-zinc-500">·</span>
            <span className="font-mono tabular-nums text-zinc-200 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-zinc-400" />
              {liveViewerCount.toLocaleString()} watching
            </span>
          </div>
        </div>

        {roomError && (
          <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200">
            {roomError}
          </div>
        )}
        {roomNotice && (
          <div className="p-3 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-200">
            {roomNotice}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Player + Metadata */}
          <div className="lg:col-span-8 space-y-4">
            <div className="relative aspect-video rounded-xl overflow-hidden bg-black border border-white/10">
              {isBroadcaster && activeStream.status === 'live' && activeStream.streamMode === 'browser_webcam' ? (
                <video
                  ref={localVideoRef}
                  muted
                  playsInline
                  autoPlay
                  className="w-full h-full object-cover"
                />
              ) : activeStream.status === 'live' ? (
                liveFrameUrl ? (
                  <img
                    src={liveFrameUrl}
                    alt={activeStream.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="relative w-full h-full flex flex-col items-center justify-center p-6 text-center">
                    <img
                      src={activeStream.thumbnailUrl}
                      alt={activeStream.title}
                      className="absolute inset-0 w-full h-full object-cover opacity-35"
                    />
                    <div className="relative z-10 max-w-md space-y-2">
                      <Radio className="w-10 h-10 text-red-500 mx-auto" />
                      <p className="text-sm font-semibold text-white">
                        {activeStream.streamMode === 'rtmp_ingest'
                          ? 'Awaiting studio RTMP encoder ingest frames...'
                          : 'Connected to live room. Waiting for broadcaster camera feed...'}
                      </p>
                      <p className="text-xs text-zinc-400">
                        Adaptive stream quality set to {streamQuality}
                      </p>
                    </div>
                  </div>
                )
              ) : activeStream.recordingUrl && isVideoFileUrl(activeStream.recordingUrl) ? (
                <video
                  src={activeStream.recordingUrl}
                  poster={activeStream.thumbnailUrl}
                  controls
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <div className="relative w-full h-full flex flex-col items-center justify-center p-6 text-center">
                  <img
                    src={activeStream.thumbnailUrl}
                    alt={activeStream.title}
                    className="absolute inset-0 w-full h-full object-cover opacity-40"
                  />
                  <div className="relative z-10 space-y-3">
                    <p className="text-sm font-semibold text-white">
                      {activeStream.status === 'suspended'
                        ? 'This broadcast was suspended by a platform moderator.'
                        : 'This live broadcast has ended.'}
                    </p>
                    {activeStream.recordingUrl && (
                      <audio controls src={activeStream.recordingUrl} className="mx-auto" />
                    )}
                  </div>
                </div>
              )}

              {/* Adaptive Quality Selector */}
              <div className="absolute top-3 right-3 z-20 flex items-center gap-1 bg-black/80 border border-white/15 rounded-lg p-1">
                {(['1080p', '720p', '360p'] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setStreamQuality(q);
                      if (wsRef.current?.readyState === WebSocket.OPEN) {
                        wsRef.current.send(JSON.stringify({ type: 'set_quality', quality: q }));
                      }
                    }}
                    className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                      streamQuality === q ? 'bg-red-600 text-white' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {/* Broadcaster Private Stream Key & End Broadcast Controls */}
            {isBroadcaster && activeStream.status === 'live' && (
              <div className="rounded-xl bg-[#111115] border border-red-500/30 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-white">
                    Private Broadcast Controls ({activeStream.streamMode === 'rtmp_ingest' ? 'RTMP / OBS Key' : 'Browser Studio + Recording'})
                  </p>
                  {activeStream.streamKey && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-zinc-400">Stream Key:</span>
                      <code className="px-2 py-0.5 rounded bg-[#09090c] font-mono text-zinc-200">
                        {showStreamKey ? activeStream.streamKey : '••••••••••••••••••••'}
                      </code>
                      <button
                        type="button"
                        onClick={() => setShowStreamKey((s) => !s)}
                        className="p-1 text-zinc-400 hover:text-white cursor-pointer"
                        aria-label="Toggle stream key visibility"
                      >
                        {showStreamKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(activeStream.streamKey || '').catch(() => {});
                          setCopiedKey(true);
                          setTimeout(() => setCopiedKey(false), 1500);
                        }}
                        className="text-red-400 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedKey ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={endingStream}
                  onClick={() => void handleEndBroadcast()}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{endingStream ? 'Saving Replay...' : 'End Live & Save Replay'}</span>
                </button>
              </div>
            )}

            {/* Stream Details + Actions */}
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="text-xl font-bold text-white tracking-tight">
                    {activeStream.title}
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    {activeStream.category} · Started {formatRelativeDate(activeStream.startedAt)} · Peak{' '}
                    <span className="font-mono tabular-nums">{activeStream.peakViewers}</span> viewers
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleLikeStream()}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      activeStream.userLiked
                        ? 'bg-red-600 border-red-500 text-white'
                        : 'bg-[#09090c] border-white/12 text-zinc-200 hover:bg-white/5'
                    }`}
                  >
                    <Heart className="w-4 h-4" />
                    <span className="font-mono tabular-nums">{liveLikesCount.toLocaleString()}</span>
                  </button>

                  {!isBroadcaster && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleSubscribeCreator()}
                        className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                          activeStream.isSubscribed
                            ? 'bg-white/10 text-zinc-200'
                            : 'bg-red-600 hover:bg-red-500 text-white'
                        }`}
                      >
                        {activeStream.isSubscribed ? 'Subscribed' : 'Subscribe'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (!currentUser) return onRequireAuth();
                          setShowReportModal(true);
                        }}
                        className="px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-zinc-400 hover:text-red-300 flex items-center gap-1.5 cursor-pointer"
                      >
                        <Flag className="w-3.5 h-3.5" />
                        Report
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleBlockUser(activeStream.creatorId, activeStream.creatorName)
                        }
                        className="px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-zinc-400 hover:text-red-300 flex items-center gap-1.5 cursor-pointer"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Block
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => onOpenChannel(activeStream.creatorId)}
                  className="flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <img
                    src={
                      activeStream.creatorAvatar ||
                      '/src/assets/images/cover_midnight_pulse_1797005892722.jpg'
                    }
                    alt={activeStream.creatorName}
                    className="w-10 h-10 rounded-full object-cover"
                  />
                  <div>
                    <p className="text-sm font-semibold text-white flex items-center gap-1.5">
                      {activeStream.creatorName}
                      {activeStream.creatorVerified && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-zinc-300" />
                      )}
                    </p>
                    <p className="text-xs text-zinc-400 tabular-nums">
                      {(activeStream.creatorFollowersCount ?? 0).toLocaleString()} subscribers
                    </p>
                  </div>
                </button>
              </div>

              {activeStream.description && (
                <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-line">
                  {activeStream.description}
                </p>
              )}
            </div>
          </div>

          {/* Real-Time Live Chat */}
          <div className="lg:col-span-4 rounded-xl bg-[#111115] border border-white/10 flex flex-col h-[560px]">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">Live Chat</h2>
              <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                {visibleChat.length} messages
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {visibleChat.map((m) => (
                <div key={m.id} className="group flex items-start justify-between gap-2 text-xs">
                  <div className="flex items-start gap-2 min-w-0">
                    <div className="w-6 h-6 rounded-full overflow-hidden bg-white/10 shrink-0 mt-0.5">
                      {m.senderAvatar ? (
                        <img
                          src={m.senderAvatar}
                          alt={m.senderName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-white">
                          {m.senderName.slice(0, 1)}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="font-semibold text-zinc-200 mr-1.5">{m.senderName}</span>
                      <span className="text-zinc-300 break-words">{m.body}</span>
                    </div>
                  </div>
                  {(isBroadcaster || currentUser?.role === 'admin' || (currentUser && currentUser.id !== m.userId)) && (
                    <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 shrink-0">
                      {(isBroadcaster || currentUser?.role === 'admin') && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteChat(m.id)}
                          title="Delete message"
                          className="p-1 text-zinc-500 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                      {currentUser && currentUser.id !== m.userId && (
                        <button
                          type="button"
                          onClick={() => void handleBlockUser(m.userId, m.senderName)}
                          title="Block user"
                          className="p-1 text-zinc-500 hover:text-amber-400 cursor-pointer"
                        >
                          <Ban className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {visibleChat.length === 0 && (
                <p className="text-xs text-zinc-500 text-center py-12">
                  Live chat messages appear here in real time.
                </p>
              )}
            </div>

            <form onSubmit={handleSendChat} className="p-3 border-t border-white/10 flex gap-2">
              <input
                type="text"
                disabled={activeStream.status !== 'live'}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={
                  activeStream.status !== 'live'
                    ? 'Chat closed'
                    : currentUser
                      ? 'Send a message...'
                      : 'Sign in to chat'
                }
                className="flex-1 px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={activeStream.status !== 'live' || !chatInput.trim()}
                className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>

        {showReportModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
            <div className="w-full max-w-md rounded-xl bg-[#111115] border border-white/12 p-6 space-y-4">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-500" />
                Report Live Stream
              </h3>
              <form onSubmit={handleReportStream} className="space-y-3">
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                >
                  <option>Abusive or harmful broadcast</option>
                  <option>Copyright infringement</option>
                  <option>Harassment in live chat</option>
                  <option>Spam or scam link</option>
                </select>
                <textarea
                  rows={3}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Provide details for moderators..."
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReportModal(false)}
                    className="px-4 py-2 rounded-lg bg-white/10 text-xs text-zinc-200 cursor-pointer"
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
            </div>
          </div>
        )}
      </div>
    );
  }

  // BROADCAST SETUP FORM
  if (viewMode === 'broadcast') {
    if (!currentUser) {
      return (
        <div className="max-w-xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center space-y-4">
          <Radio className="w-10 h-10 text-red-500 mx-auto" />
          <h2 className="text-xl font-bold text-white">Go Live on VIBER</h2>
          <p className="text-xs text-zinc-400">
            Sign in to start a live broadcast with real-time chat, viewer counters, and automatic replay recording.
          </p>
          <button
            type="button"
            onClick={onRequireAuth}
            className="px-6 py-2.5 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
          >
            Sign In
          </button>
        </div>
      );
    }

    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">Go Live Studio</h1>
            <p className="text-xs text-zinc-400 mt-1">
              Broadcast audio & video with adaptive quality, live chat, follower notifications, and VOD recording.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCameraAndTimers();
              setViewMode('hub');
            }}
            className="px-3.5 py-2 rounded-lg bg-white/10 text-xs font-semibold text-white cursor-pointer"
          >
            Back to Live Hub
          </button>
        </div>

        {cameraError && (
          <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-500/30 text-xs text-amber-200">
            {cameraError}
          </div>
        )}
        {roomError && (
          <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200">
            {roomError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 space-y-3">
            <div className="aspect-video rounded-xl bg-black border border-white/10 overflow-hidden relative flex items-center justify-center">
              <video
                ref={localVideoRef}
                muted
                playsInline
                autoPlay
                className={`w-full h-full object-cover ${cameraReady ? 'block' : 'hidden'}`}
              />
              {!cameraReady && (
                <div className="text-center p-6 space-y-3">
                  <Camera className="w-10 h-10 text-zinc-500 mx-auto" />
                  <p className="text-xs text-zinc-400">
                    Preview your camera and microphone before going live.
                  </p>
                  <button
                    type="button"
                    onClick={() => void startCameraPreview(streamQuality)}
                    className="px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold cursor-pointer"
                  >
                    Enable Camera & Mic Preview
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between text-xs bg-[#111115] border border-white/10 rounded-lg p-3">
              <span className="text-zinc-400">Adaptive Quality Preset</span>
              <div className="flex gap-1.5">
                {(['1080p', '720p', '360p'] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setStreamQuality(q);
                      if (cameraReady) void startCameraPreview(q);
                    }}
                    className={`px-2.5 py-1 rounded font-mono cursor-pointer ${
                      streamQuality === q
                        ? 'bg-red-600 text-white'
                        : 'bg-[#09090c] text-zinc-300'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <form
            onSubmit={handleGoLive}
            className="lg:col-span-6 rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Live Stream Title
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Late Night Analog Synth Jam & Q&A"
                className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                >
                  <option>Live Performances</option>
                  <option>Studio Sessions</option>
                  <option>DJ Set</option>
                  <option>Production & Beats</option>
                  <option>Artist Q&A</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Broadcast Mode
                </label>
                <select
                  value={streamIngestMode}
                  onChange={(e) =>
                    setStreamIngestMode(e.target.value as 'browser_webcam' | 'rtmp_ingest')
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                >
                  <option value="browser_webcam">Browser Camera & Mic</option>
                  <option value="rtmp_ingest">RTMP / Studio Encoder Key</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Description
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What are you performing or building on stream today?"
                className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Stream Thumbnail (upload or keep default)
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadThumbnail(f);
                }}
                className="text-xs text-zinc-400"
              />
            </div>

            <button
              type="submit"
              disabled={startingStream}
              className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
            >
              {startingStream
                ? 'Starting Broadcast & Notifying Followers...'
                : 'Start Live Broadcast Now'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // LIVE HUB DIRECTORY
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
            <Radio className="w-6 h-6 text-red-500" />
            <span>VIBER Live</span>
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Real-time studio broadcasts, live performances, interactive fan chat, and recorded replays.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!currentUser) return onRequireAuth();
            setViewMode('broadcast');
          }}
          className="px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <Video className="w-4 h-4" />
          <span>Go Live</span>
        </button>
      </div>

      {/* Live Now */}
      <section className="space-y-4">
        <h2 className="text-base font-bold text-white">
          Live Now ({activeStreams.length})
        </h2>
        {loadingList ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((n) => (
              <div key={n} className="aspect-video rounded-xl bg-[#111115] animate-pulse" />
            ))}
          </div>
        ) : activeStreams.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {activeStreams.map((s) => (
              <article
                key={s.id}
                onClick={() => void openStreamRoom(s.id)}
                className="group rounded-xl bg-[#111115] border border-red-500/35 overflow-hidden cursor-pointer hover:border-red-500/70 transition-colors"
              >
                <div className="relative aspect-video bg-black">
                  <img
                    src={s.thumbnailUrl}
                    alt={s.title}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                  <div className="absolute top-3 left-3 flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-600 text-[11px] font-bold text-white">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    LIVE
                  </div>
                  <div className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded bg-black/80 text-[11px] font-mono tabular-nums text-white">
                    {s.viewerCount.toLocaleString()} watching
                  </div>
                </div>
                <div className="p-4 flex items-start gap-3">
                  {s.creatorAvatar ? (
                    <img
                      src={s.creatorAvatar}
                      alt={s.creatorName}
                      className="w-9 h-9 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                      <UserCircle2 className="w-5 h-5 text-zinc-400" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white line-clamp-2">
                      {s.title}
                    </h3>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {s.creatorName} · {s.category}
                    </p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-xl bg-[#111115] border border-white/10 p-8 text-center space-y-2">
            <p className="text-sm font-medium text-zinc-200">No creators are broadcasting right now.</p>
            <p className="text-xs text-zinc-500">
              Start a live performance or studio session from Go Live Studio to notify your subscribers.
            </p>
          </div>
        )}
      </section>

      {/* Recorded Live Replays */}
      <section className="space-y-4 pt-4 border-t border-white/10">
        <h2 className="text-base font-bold text-white">
          Recorded Live Replays ({replays.length})
        </h2>
        {replays.length === 0 ? (
          <div className="rounded-xl bg-[#111115] border border-white/10 p-8 text-center space-y-1.5">
            <p className="text-sm font-medium text-zinc-200">
              No recorded live replays yet.
            </p>
            <p className="text-xs text-zinc-500">
              When a creator finishes a live broadcast, the recording is saved here automatically for on-demand replay.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {replays.map((r) => (
              <article
                key={r.id}
                onClick={() => {
                  if (r.replayMediaId) {
                    onOpenWatch({
                      id: r.replayMediaId,
                      creatorId: r.creatorId,
                      mediaType: 'video',
                      title: r.title,
                      description: r.description,
                      category: r.category,
                      genre: 'Live Replay',
                      artistName: r.creatorName,
                      featuringArtists: '',
                      releaseDate: r.startedAt.slice(0, 10),
                      mediaUrl: r.recordingUrl,
                      audioUrl: '',
                      thumbnailUrl: r.thumbnailUrl,
                      durationSeconds: 0,
                      viewsCount: r.peakViewers,
                      likesCount: r.likesCount,
                      dislikesCount: 0,
                      moderationStatus: 'approved',
                      isAdEnabled: false,
                      createdAt: r.startedAt,
                      creatorName: r.creatorName,
                      creatorUsername: r.creatorUsername,
                      creatorAvatar: r.creatorAvatar,
                      creatorVerified: r.creatorVerified,
                    });
                  } else {
                    void openStreamRoom(r.id);
                  }
                }}
                className="group rounded-xl bg-[#111115] border border-white/10 overflow-hidden cursor-pointer hover:border-white/25 transition-colors"
              >
                <div className="relative aspect-video bg-black">
                  <img
                    src={r.thumbnailUrl}
                    alt={r.title}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                  <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="w-11 h-11 rounded-full bg-red-600 text-white flex items-center justify-center">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </div>
                  </div>
                  <span className="absolute bottom-2.5 left-2.5 text-[11px] font-medium text-zinc-200">
                    Replay · Peak {r.peakViewers.toLocaleString()} viewers
                  </span>
                </div>
                <div className="p-4">
                  <h3 className="text-sm font-semibold text-white line-clamp-2">{r.title}</h3>
                  <p className="text-xs text-zinc-400 mt-1">
                    {r.creatorName} · {formatRelativeDate(r.startedAt)}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
