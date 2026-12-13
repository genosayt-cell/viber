import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  MessageSquare,
  Search,
  Send,
  UserPlus,
  Users,
} from 'lucide-react';
import { authFetch } from '../lib/api-client.ts';
import { useFirebase } from '../lib/firebase.ts';
import {
  subscribeToDirectMessagesFirestore,
  syncDirectMessageToFirestore,
} from '../lib/firebase-sync.ts';
import type {
  DirectMessage,
  MessageRecipient,
  MessageThread,
  UserProfile,
} from '../types/viber.ts';

interface MessagesViewProps {
  currentUser: UserProfile | null;
  initialPartnerId?: number | null;
  onRequireAuth: () => void;
  onUnreadChanged: () => void;
  onOpenChannel?: (creatorId: number) => void;
}

interface PartnerSummary {
  id: number;
  uid?: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  accountType: string;
  isVerified: boolean;
}

export const MessagesView: React.FC<MessagesViewProps> = ({
  currentUser,
  initialPartnerId,
  onRequireAuth,
  onUnreadChanged,
  onOpenChannel,
}) => {
  const { authReady, firebaseUser } = useFirebase();
  const [threads, setThreads] = useState<MessageThread[]>([]);
  const [recipients, setRecipients] = useState<MessageRecipient[]>([]);
  const [selectedPartnerId, setSelectedPartnerId] = useState<number | null>(
    initialPartnerId ?? null,
  );
  const [partnerInfo, setPartnerInfo] = useState<PartnerSummary | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showDirectory, setShowDirectory] = useState(false);
  const [error, setError] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadInbox = async (silent = false) => {
    if (!currentUser) return;
    if (!silent) setLoadingThreads(true);
    try {
      const [threadsRes, recipientsRes] = await Promise.all([
        authFetch('/api/messages/threads'),
        authFetch('/api/messages/recipients'),
      ]);
      if (threadsRes.ok) {
        const tData = (await threadsRes.json()) as { threads: MessageThread[] };
        setThreads(tData.threads || []);
        if (!selectedPartnerId && !initialPartnerId && tData.threads?.length > 0) {
          setSelectedPartnerId(tData.threads[0].partnerId);
        }
      }
      if (recipientsRes.ok) {
        const rData = (await recipientsRes.json()) as { recipients: MessageRecipient[] };
        setRecipients(rData.recipients || []);
      }
    } catch {
      if (!silent) setError('Could not load direct message threads.');
    } finally {
      if (!silent) setLoadingThreads(false);
    }
  };

  const loadConversation = async (partnerId: number, silent = false) => {
    if (!currentUser) return;
    if (!silent) setLoadingMessages(true);
    setError('');
    try {
      const res = await authFetch(`/api/messages/with/${partnerId}`);
      const data = (await res.json()) as {
        partner?: PartnerSummary;
        messages?: DirectMessage[];
        error?: string;
      };
      if (!res.ok) {
        if (!silent) setError(data.error || 'Could not load conversation.');
        return;
      }
      setPartnerInfo(data.partner || null);
      setMessages(data.messages || []);
      setThreads((prev) =>
        prev.map((t) => (t.partnerId === partnerId ? { ...t, unreadCount: 0 } : t)),
      );
      onUnreadChanged();
    } catch {
      if (!silent) setError('Network error while loading conversation.');
    } finally {
      if (!silent) setLoadingMessages(false);
    }
  };

  useEffect(() => {
    if (initialPartnerId && initialPartnerId > 0) {
      setSelectedPartnerId(initialPartnerId);
      setShowDirectory(false);
    }
  }, [initialPartnerId]);

  useEffect(() => {
    if (!currentUser) return;
    void loadInbox(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser || !selectedPartnerId) return;
    void loadConversation(selectedPartnerId, false);
    const interval = window.setInterval(() => {
      void loadConversation(selectedPartnerId, true);
      void loadInbox(true);
    }, 8000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, selectedPartnerId]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!authReady || !uid || !currentUser) return;
    const unsubscribe = subscribeToDirectMessagesFirestore(uid, () => {
      if (selectedPartnerId) {
        void loadConversation(selectedPartnerId, true);
      }
      void loadInbox(true);
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, firebaseUser?.uid, currentUser?.id, selectedPartnerId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedPartnerId]);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.partnerName.toLowerCase().includes(q) ||
        t.partnerUsername.toLowerCase().includes(q) ||
        t.lastMessage.toLowerCase().includes(q),
    );
  }, [threads, searchQuery]);

  const filteredRecipients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return recipients;
    return recipients.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        r.username.toLowerCase().includes(q),
    );
  }, [recipients, searchQuery]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !selectedPartnerId) return;
    const text = draft.trim();
    if (!text) return;

    setSending(true);
    setError('');
    try {
      const res = await authFetch('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          recipientId: selectedPartnerId,
          body: text,
        }),
      });
      const data = (await res.json()) as {
        message?: DirectMessage;
        recipientUid?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Message could not be sent.');
        return;
      }
      setDraft('');
      if (data.message) {
        setMessages((prev) => [...prev, data.message!]);
        void syncDirectMessageToFirestore(
          data.message,
          data.recipientUid || partnerInfo?.uid,
        ).catch(() => undefined);
      }
      await loadInbox(true);
    } catch {
      setError('Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  if (!currentUser) {
    return (
      <div className="max-w-3xl mx-auto mt-10 rounded-3xl border border-white/10 bg-zinc-900/70 p-10 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400">
          <MessageSquare className="h-7 w-7" />
        </div>
        <h2 className="text-2xl font-bold text-white">Direct Messages</h2>
        <p className="mt-2 text-sm text-zinc-400">
          Sign in to message artists, collaborate with creators, and keep every conversation saved in your local database.
        </p>
        <button
          onClick={onRequireAuth}
          className="mt-6 rounded-xl bg-rose-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 transition"
        >
          Sign In to Open Messages
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Direct Messages</h1>
          <p className="text-xs text-zinc-400">
            Private creator-to-creator and listener conversations stored persistently on VIBER.
          </p>
        </div>
        <button
          onClick={() => setShowDirectory((v) => !v)}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/10 transition"
        >
          <UserPlus className="h-4 w-4 text-rose-400" />
          {showDirectory ? 'Show Recent Chats' : 'New Conversation'}
        </button>
      </div>

      <div className="grid grid-cols-1 overflow-hidden rounded-3xl border border-white/10 bg-zinc-950/70 lg:grid-cols-12 min-h-[600px]">
        {/* Left pane: threads or recipient directory */}
        <div className="max-h-[260px] lg:max-h-none border-b border-white/10 bg-zinc-900/50 lg:col-span-4 lg:border-b-0 lg:border-r flex flex-col">
          <div className="border-b border-white/10 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={showDirectory ? 'Search creators or users...' : 'Search conversations...'}
                className="w-full rounded-xl border border-white/10 bg-zinc-950 py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-rose-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/5">
            {showDirectory ? (
              filteredRecipients.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500">
                  No other active accounts found yet.
                </div>
              ) : (
                filteredRecipients.map((person) => (
                  <button
                    key={person.id}
                    onClick={() => {
                      setSelectedPartnerId(person.id);
                      setShowDirectory(false);
                    }}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/5 ${
                      selectedPartnerId === person.id ? 'bg-rose-500/10' : ''
                    }`}
                  >
                    <img
                      src={person.avatarUrl || `https://api.dicebear.com/7.x/shapes/svg?seed=${person.username}`}
                      alt={person.displayName}
                      className="h-10 w-10 rounded-full object-cover bg-zinc-800 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-white">
                          {person.displayName}
                        </span>
                        {person.isVerified && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                        )}
                      </div>
                      <p className="truncate text-xs text-zinc-400">
                        @{person.username} · {person.accountType}
                      </p>
                    </div>
                  </button>
                ))
              )
            ) : loadingThreads ? (
              <div className="flex items-center justify-center p-10 text-zinc-400">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-8 text-center">
                <Users className="mx-auto mb-2 h-8 w-8 text-zinc-600" />
                <p className="text-sm font-medium text-zinc-300">No conversations yet</p>
                <p className="mt-1 text-xs text-zinc-500">
                  Start a new conversation with any creator or listener on the platform.
                </p>
                <button
                  onClick={() => setShowDirectory(true)}
                  className="mt-4 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 transition"
                >
                  Browse People
                </button>
              </div>
            ) : (
              filteredThreads.map((t) => (
                <button
                  key={t.partnerId}
                  onClick={() => setSelectedPartnerId(t.partnerId)}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/5 ${
                    selectedPartnerId === t.partnerId ? 'bg-rose-500/10' : ''
                  }`}
                >
                  <img
                    src={t.partnerAvatar || `https://api.dicebear.com/7.x/shapes/svg?seed=${t.partnerUsername}`}
                    alt={t.partnerName}
                    className="h-10 w-10 rounded-full object-cover bg-zinc-800 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-white">
                        {t.partnerName}
                      </span>
                      {t.unreadCount > 0 && (
                        <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {t.unreadCount}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-zinc-400">{t.lastMessage}</p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right pane: active chat */}
        <div className="flex flex-col lg:col-span-8 bg-zinc-950/60">
          {!selectedPartnerId ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <MessageSquare className="mb-3 h-10 w-10 text-zinc-600" />
              <p className="text-base font-semibold text-zinc-200">Select a conversation</p>
              <p className="mt-1 max-w-sm text-xs text-zinc-500">
                Choose an existing thread on the left or click &ldquo;New Conversation&rdquo; to message a creator.
              </p>
            </div>
          ) : (
            <>
              {/* Conversation header */}
              <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5 bg-zinc-900/40">
                <div className="flex items-center gap-3 min-w-0">
                  {partnerInfo ? (
                    <>
                      <img
                        src={partnerInfo.avatarUrl || `https://api.dicebear.com/7.x/shapes/svg?seed=${partnerInfo.username}`}
                        alt={partnerInfo.displayName}
                        className="h-9 w-9 rounded-full object-cover bg-zinc-800 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-white">
                            {partnerInfo.displayName}
                          </span>
                          {partnerInfo.isVerified && (
                            <CheckCircle2 className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                          )}
                        </div>
                        <p className="truncate text-xs text-zinc-400">
                          @{partnerInfo.username} · {partnerInfo.accountType}
                        </p>
                      </div>
                    </>
                  ) : (
                    <span className="text-sm text-zinc-400">Loading conversation...</span>
                  )}
                </div>
                {partnerInfo && onOpenChannel && (
                  <button
                    onClick={() => onOpenChannel(partnerInfo.id)}
                    className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 transition"
                  >
                    View Channel
                  </button>
                )}
              </div>

              {/* Messages scroll body */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3 max-h-[450px]">
                {loadingMessages ? (
                  <div className="flex items-center justify-center py-12 text-zinc-400">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-zinc-500">
                    No messages yet. Say hello to start the conversation.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.senderId === currentUser.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm ${
                            isMine
                              ? 'bg-rose-600 text-white rounded-br-sm'
                              : 'bg-zinc-800/90 text-zinc-100 border border-white/10 rounded-bl-sm'
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                            {msg.body}
                          </p>
                          <p
                            className={`mt-1 text-[10px] ${
                              isMine ? 'text-rose-100/80' : 'text-zinc-400'
                            }`}
                          >
                            {new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {error && (
                <div className="mx-5 mb-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {error}
                </div>
              )}

              {/* Message input */}
              <form
                onSubmit={handleSendMessage}
                className="flex items-center gap-2 border-t border-white/10 p-3.5 bg-zinc-900/30"
              >
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={2000}
                  placeholder="Write a direct message..."
                  className="flex-1 rounded-xl border border-white/10 bg-zinc-950 px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-rose-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Send
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
