import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Headset,
  HelpCircle,
  MessageSquare,
  Plus,
  Send,
  Ticket,
  X,
} from 'lucide-react';
import { optionalAuthFetch } from '../lib/api-client';
import type {
  AiChatMessage,
  AiConversation,
  AiKnowledgeDoc,
  SupportTicket,
  UserProfile,
} from '../types/viber';
import { formatRelativeDate } from '../utils/format';

interface ViberAiWidgetProps {
  currentUser: UserProfile | null;
  hasBottomPlayer: boolean;
  onRequireAuth: () => void;
}

const DEFAULT_WELCOME =
  "Hello! Welcome to VIBER. I'm your AI assistant, available 24/7. Ask me anything about music, videos, uploading, distribution, your account or earning opportunities. How can I help you today?";

function getOrCreateSupportSession(): string {
  const key = 'viber_support_session';
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const generated = `vs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return `vs_${Date.now()}`;
  }
}

export const ViberAiWidget: React.FC<ViberAiWidgetProps> = ({
  currentUser,
  hasBottomPlayer,
  onRequireAuth,
}) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'chat' | 'faqs' | 'tickets'>('chat');
  const [aiEnabled, setAiEnabled] = useState(true);
  const [adminOnline, setAdminOnline] = useState(false);
  const [welcomeMessage, setWelcomeMessage] = useState(DEFAULT_WELCOME);

  const [faqs, setFaqs] = useState<AiKnowledgeDoc[]>([]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  // Human escalation drawer state
  const [showEscalateForm, setShowEscalateForm] = useState(false);
  const [escalateSubject, setEscalateSubject] = useState('');
  const [escalateDetails, setEscalateDetails] = useState('');
  const [escalateEmail, setEscalateEmail] = useState('');
  const [escalating, setEscalating] = useState(false);

  const sessionTokenRef = useRef<string>(getOrCreateSupportSession());
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const loadSupportData = async () => {
    const headers = { 'x-viber-session': sessionTokenRef.current };
    try {
      const [statusRes, faqRes, convRes, ticketRes] = await Promise.all([
        fetch('/api/ai/status'),
        fetch('/api/ai/faqs'),
        optionalAuthFetch('/api/ai/conversations', { headers }),
        optionalAuthFetch('/api/ai/tickets', { headers }),
      ]);

      if (statusRes.ok) {
        const s = await statusRes.json();
        setAiEnabled(Boolean(s.aiEnabled));
        setAdminOnline(Boolean(s.adminOnline));
        if (s.welcomeMessage) setWelcomeMessage(s.welcomeMessage);
      }
      if (faqRes.ok) {
        const f = await faqRes.json();
        setFaqs(f.faqs || []);
      }
      if (convRes.ok) {
        const c = await convRes.json();
        const list: AiConversation[] = c.conversations || [];
        setConversations(list);
        if (list.length > 0 && !activeConvId) {
          setActiveConvId(list[0].id);
          setMessages(list[0].messages || []);
        } else if (activeConvId) {
          const match = list.find((x) => x.id === activeConvId);
          if (match) setMessages(match.messages || []);
        }
      }
      if (ticketRes.ok) {
        const t = await ticketRes.json();
        setTickets(t.tickets || []);
      }
    } catch {
      // silent fetch failure
    }
  };

  useEffect(() => {
    if (open) {
      loadSupportData();
    }
  }, [open, currentUser?.id]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, open]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setError('');
    setSending(true);
    if (!textOverride) setInput('');

    // Optimistic user bubble
    const tempId = Date.now();
    const optimisticUser: AiChatMessage = {
      id: tempId,
      conversationId: activeConvId ?? 0,
      sender: 'user',
      body: text,
      sourcesUsed: '[]',
      needsEscalation: false,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    setTab('chat');

    try {
      const res = await optionalAuthFetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'x-viber-session': sessionTokenRef.current },
        body: JSON.stringify({
          message: text,
          conversationId: activeConvId,
          sessionToken: sessionTokenRef.current,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'VIBER AI could not respond right now.');
      }

      setActiveConvId(data.conversationId);
      setAdminOnline(Boolean(data.adminOnline));
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        data.userMessage,
        data.aiMessage,
      ]);

      if (data.ticketCreated) {
        setTickets((prev) => [data.ticketCreated, ...prev]);
      }
    } catch (err: unknown) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError(err instanceof Error ? err.message : 'Unable to reach VIBER AI.');
    } finally {
      setSending(false);
    }
  };

  const handleStartNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setError('');
    setShowEscalateForm(false);
    setTab('chat');
  };

  const handleEscalateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!escalateSubject.trim()) return;
    setEscalating(true);
    setError('');
    try {
      const res = await optionalAuthFetch('/api/ai/escalate', {
        method: 'POST',
        headers: { 'x-viber-session': sessionTokenRef.current },
        body: JSON.stringify({
          conversationId: activeConvId,
          sessionToken: sessionTokenRef.current,
          subject: escalateSubject.trim(),
          description: escalateDetails.trim() || escalateSubject.trim(),
          email: currentUser?.email || escalateEmail.trim(),
          category: 'Human Support',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to submit support ticket.');
      setActiveConvId(data.conversationId);
      setAdminOnline(Boolean(data.adminOnline));
      if (data.message) {
        setMessages((prev) => [...prev, data.message]);
      }
      if (data.ticket) {
        setTickets((prev) => [data.ticket, ...prev]);
      }
      setShowEscalateForm(false);
      setEscalateSubject('');
      setEscalateDetails('');
      setTab('chat');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Escalation failed.');
    } finally {
      setEscalating(false);
    }
  };

  const parseSources = (raw: string): string[] => {
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.slice(0, 3) : [];
    } catch {
      return [];
    }
  };

  const bottomOffsetClass = hasBottomPlayer ? 'bottom-24' : 'bottom-5';

  return (
    <>
      {/* Floating Launcher Button on Every Page */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Open VIBER AI Support"
        className={`fixed ${bottomOffsetClass} right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-full bg-red-600 hover:bg-red-500 text-white shadow-2xl border border-white/15 transition-transform hover:scale-[1.03] cursor-pointer`}
      >
        {open ? (
          <X className="w-5 h-5" />
        ) : (
          <>
            <Bot className="w-5 h-5" />
            <span className="text-xs font-bold tracking-tight whitespace-nowrap">
              VIBER AI
            </span>
          </>
        )}
      </button>

      {/* Support Chat Panel */}
      {open && (
        <div
          className={`fixed ${
            hasBottomPlayer ? 'bottom-40' : 'bottom-20'
          } right-4 sm:right-5 z-50 w-[calc(100vw-2rem)] sm:w-[410px] h-[560px] max-h-[calc(100vh-7rem)] rounded-2xl bg-[#0e0e12] border border-white/15 shadow-2xl flex flex-col overflow-hidden`}
        >
          {/* Header */}
          <div className="px-4 py-3.5 bg-[#131319] border-b border-white/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-red-600 flex items-center justify-center text-white shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">
                  VIBER AI SUPPORT
                </p>
                <p className="text-[11px] text-zinc-400 truncate">
                  {adminOnline
                    ? '24/7 AI + Human Admin Online'
                    : '24/7 AI Active · Admin Offline'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleStartNewChat}
                title="Start new conversation"
                aria-label="New conversation"
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close support widget"
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Sub-Navigation Tabs */}
          <div className="px-3 py-2 bg-[#0b0b0f] border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {[
                { id: 'chat' as const, label: 'Chat', icon: MessageSquare },
                { id: 'faqs' as const, label: 'FAQs', icon: HelpCircle },
                {
                  id: 'tickets' as const,
                  label: `Tickets (${tickets.length})`,
                  icon: Ticket,
                },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      tab === t.id
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowEscalateForm((s) => !s);
                setTab('chat');
              }}
              className="px-2.5 py-1.5 rounded-lg bg-[#191921] border border-white/12 text-[11px] font-medium text-zinc-200 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Headset className="w-3.5 h-3.5 text-red-400" />
              <span>Human Support</span>
            </button>
          </div>

          {/* Body */}
          {tab === 'chat' && (
            <>
              <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
                {/* Welcome Message */}
                <div className="flex flex-col items-start">
                  <div className="max-w-[90%] rounded-xl rounded-tl-sm bg-[#16161d] border border-white/10 p-3.5 text-xs text-zinc-100 leading-relaxed">
                    <p className="font-semibold text-red-400 mb-1">VIBER AI</p>
                    <p>{welcomeMessage}</p>
                  </div>
                </div>

                {/* Quick-Start Prompts when fresh conversation */}
                {messages.length === 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[11px] text-zinc-500">Quick guides:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        'How do I distribute my song to Spotify and Apple Music?',
                        'How do I upload a video or Short?',
                        'How does creator monetization and payout work?',
                        'How do I connect YouTube and TikTok?',
                      ].map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => sendMessage(q)}
                          className="text-left px-3 py-1.5 rounded-lg bg-[#14141a] border border-white/10 hover:border-red-500/60 text-[11px] text-zinc-300 hover:text-white transition-colors cursor-pointer"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Conversation Selector if user has prior chats */}
                {conversations.length > 1 && messages.length === 0 && (
                  <div className="pt-2 border-t border-white/10">
                    <p className="text-[11px] text-zinc-500 mb-1.5">Recent chats:</p>
                    <div className="space-y-1">
                      {conversations.slice(0, 3).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setActiveConvId(c.id);
                            setMessages(c.messages || []);
                          }}
                          className="w-full text-left px-3 py-2 rounded-lg bg-[#131318] hover:bg-[#1a1a22] text-xs text-zinc-300 truncate cursor-pointer"
                        >
                          {c.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Chat Transcript */}
                {messages.map((msg) => {
                  const isUser = msg.sender === 'user';
                  const isAdmin = msg.sender === 'admin';
                  const sources = parseSources(msg.sourcesUsed);

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[90%] rounded-xl p-3 text-xs leading-relaxed whitespace-pre-line ${
                          isUser
                            ? 'bg-red-600 text-white rounded-tr-sm'
                            : isAdmin
                              ? 'bg-[#1c1416] border border-red-500/40 text-zinc-100 rounded-tl-sm'
                              : 'bg-[#16161d] border border-white/10 text-zinc-100 rounded-tl-sm'
                        }`}
                      >
                        {!isUser && (
                          <p className="text-[11px] font-semibold text-red-400 mb-1">
                            {isAdmin ? 'VIBER Human Admin' : 'VIBER AI'}
                          </p>
                        )}
                        <p>{msg.body}</p>
                        {sources.length > 0 && (
                          <p className="mt-2 pt-2 border-t border-white/10 text-[10px] text-zinc-400">
                            Sources: {sources.join(' · ')}
                          </p>
                        )}
                      </div>
                      <span className="mt-1 text-[10px] text-zinc-500">
                        {formatRelativeDate(msg.createdAt)}
                      </span>
                    </div>
                  );
                })}

                {sending && (
                  <div className="flex items-start">
                    <div className="rounded-xl rounded-tl-sm bg-[#16161d] border border-white/10 px-3.5 py-2.5 text-xs text-zinc-400">
                      VIBER AI is checking the knowledge base...
                    </div>
                  </div>
                )}

                {error && (
                  <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200">
                    {error}
                  </div>
                )}

                {showEscalateForm && (
                  <form
                    onSubmit={handleEscalateSubmit}
                    className="rounded-xl bg-[#14141b] border border-red-500/40 p-3.5 space-y-2.5"
                  >
                    <p className="text-xs font-semibold text-white">
                      Request Human Admin Support
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      {adminOnline
                        ? 'An administrator is online and will be notified right away.'
                        : 'Administrators are currently offline. Your ticket will be queued for review while VIBER AI keeps helping 24/7.'}
                    </p>
                    {!currentUser && (
                      <input
                        type="email"
                        value={escalateEmail}
                        onChange={(e) => setEscalateEmail(e.target.value)}
                        placeholder="Your email (optional for follow-up)"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    )}
                    <input
                      type="text"
                      required
                      value={escalateSubject}
                      onChange={(e) => setEscalateSubject(e.target.value)}
                      placeholder="Issue summary (e.g. Payout review)"
                      className="w-full px-3 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    />
                    <textarea
                      rows={2}
                      value={escalateDetails}
                      onChange={(e) => setEscalateDetails(e.target.value)}
                      placeholder="Describe what happened..."
                      className="w-full px-3 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowEscalateForm(false)}
                        className="px-3 py-1.5 rounded-lg bg-[#1d1d26] text-[11px] text-zinc-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={escalating}
                        className="px-3 py-1.5 rounded-lg bg-red-600 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        {escalating ? 'Sending...' : 'Create Ticket'}
                      </button>
                    </div>
                  </form>
                )}

                <div ref={scrollEndRef} />
              </div>

              {/* Input Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendMessage();
                }}
                className="p-3 bg-[#111116] border-t border-white/10 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  disabled={!aiEnabled || sending}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    aiEnabled
                      ? 'Ask VIBER AI anything...'
                      : 'AI paused — click Human Support above'
                  }
                  className="flex-1 px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-500 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!aiEnabled || sending || !input.trim()}
                  aria-label="Send message to VIBER AI"
                  className="p-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white disabled:opacity-40 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}

          {tab === 'faqs' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <p className="text-xs text-zinc-400">
                Verified answers from VIBER&apos;s knowledge base. Click any topic to ask VIBER AI for step-by-step help.
              </p>
              {faqs.map((faq) => (
                <div
                  key={faq.id}
                  className="rounded-xl bg-[#15151c] border border-white/10 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-white">{faq.title}</h4>
                    <span className="text-[10px] text-zinc-500 shrink-0">
                      {faq.category}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-300 leading-relaxed line-clamp-4">
                    {faq.content}
                  </p>
                  <button
                    type="button"
                    onClick={() => sendMessage(`Walk me through: ${faq.title}`)}
                    className="text-[11px] font-semibold text-red-400 hover:underline cursor-pointer"
                  >
                    Ask VIBER AI step-by-step
                  </button>
                </div>
              ))}
            </div>
          )}

          {tab === 'tickets' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-white">Your Support Tickets</p>
                {!currentUser && (
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="text-[11px] text-red-400 hover:underline cursor-pointer"
                  >
                    Sign in to sync tickets
                  </button>
                )}
              </div>
              {tickets.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl bg-[#15151c] border border-white/10 p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">
                      #{t.id} · {t.subject}
                    </span>
                    <span className="text-[11px] text-zinc-400 capitalize">
                      {t.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">{t.description}</p>
                  {t.adminReply && (
                    <div className="mt-2 p-2.5 rounded-lg bg-[#1c1416] border border-red-500/30 text-[11px] text-zinc-100">
                      <strong className="text-red-400">Admin Reply:</strong> {t.adminReply}
                    </div>
                  )}
                  <p className="text-[10px] text-zinc-500">
                    {t.createdByAi ? 'Escalated by VIBER AI' : 'Requested by user'} ·{' '}
                    {formatRelativeDate(t.createdAt)}
                  </p>
                </div>
              ))}
              {tickets.length === 0 && (
                <div className="text-center py-8 space-y-3">
                  <p className="text-xs text-zinc-500">
                    No support tickets yet. VIBER AI resolves most questions directly and opens a ticket automatically when human assistance is needed.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowEscalateForm(true);
                      setTab('chat');
                    }}
                    className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    Open Support Ticket
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
};
