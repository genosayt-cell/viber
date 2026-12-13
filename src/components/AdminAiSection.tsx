import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  CheckCircle2,
  Edit3,
  FileUp,
  Headphones,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/api-client';
import type {
  AiConversation,
  AiKnowledgeDoc,
  SupportTicket,
} from '../types/viber';

interface TopProblem {
  topicTag: string;
  total: number | string;
}

interface AdminAiOverview {
  settings: {
    aiEnabled: boolean;
    systemInstructions: string;
    adminOnlineStatus: boolean;
    adminLastSeenAt: string;
  };
  knowledgeBase: AiKnowledgeDoc[];
  conversations: AiConversation[];
  unansweredQuestions: AiConversation[];
  tickets: SupportTicket[];
  topProblems: TopProblem[];
}

export const AdminAiSection: React.FC = () => {
  const [data, setData] = useState<AdminAiOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [subTab, setSubTab] = useState<
    'overview' | 'knowledge' | 'conversations' | 'tickets'
  >('overview');

  // Settings form
  const [aiEnabled, setAiEnabled] = useState(true);
  const [adminOnline, setAdminOnline] = useState(true);
  const [instructions, setInstructions] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Knowledge base / FAQ creation & editing
  const [kbSearch, setKbSearch] = useState('');
  const [editingDocId, setEditingDocId] = useState<number | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState('General');
  const [docKeywords, setDocKeywords] = useState('');
  const [docContent, setDocContent] = useState('');
  const [docIsFaq, setDocIsFaq] = useState(true);
  const [savingDoc, setSavingDoc] = useState(false);

  // File upload
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadCategory, setUploadCategory] = useState('Support Docs');
  const [uploadingFile, setUploadingFile] = useState(false);

  // Conversation inspector & reply
  const [convFilter, setConvFilter] = useState<'all' | 'unanswered'>('all');
  const [selectedConvId, setSelectedConvId] = useState<number | null>(null);
  const [convReply, setConvReply] = useState('');
  const [markResolved, setMarkResolved] = useState(true);
  const [sendingConvReply, setSendingConvReply] = useState(false);

  // Support tickets
  const [ticketFilter, setTicketFilter] = useState<'open' | 'all'>('open');
  const [ticketReplies, setTicketReplies] = useState<Record<number, string>>({});
  const [updatingTicketId, setUpdatingTicketId] = useState<number | null>(null);

  const loadAiOverview = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/admin/ai/overview');
      const payload = (await res.json()) as AdminAiOverview & { error?: string };
      if (!res.ok) throw new Error(payload.error || 'Failed to load AI console.');
      setData(payload);
      setAiEnabled(payload.settings.aiEnabled);
      setAdminOnline(payload.settings.adminOnlineStatus);
      setInstructions(payload.settings.systemInstructions);
      if (
        selectedConvId === null &&
        payload.conversations &&
        payload.conversations.length > 0
      ) {
        setSelectedConvId(payload.conversations[0].id);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load AI console.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAiOverview();
  }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const handleUpdateSettings = async (override?: {
    aiEnabled?: boolean;
    adminOnlineStatus?: boolean;
  }) => {
    setSavingSettings(true);
    setError('');
    try {
      const nextAiEnabled =
        override?.aiEnabled !== undefined ? override.aiEnabled : aiEnabled;
      const nextAdminOnline =
        override?.adminOnlineStatus !== undefined
          ? override.adminOnlineStatus
          : adminOnline;

      const res = await authFetch('/api/admin/ai/settings', {
        method: 'PUT',
        body: JSON.stringify({
          aiEnabled: nextAiEnabled,
          adminOnlineStatus: nextAdminOnline,
          systemInstructions: instructions,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Failed to save AI settings.');
      setAiEnabled(nextAiEnabled);
      setAdminOnline(nextAdminOnline);
      flashNotice('VIBER AI configuration saved.');
      await loadAiOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const resetDocForm = () => {
    setEditingDocId(null);
    setDocTitle('');
    setDocCategory('General');
    setDocKeywords('');
    setDocContent('');
    setDocIsFaq(true);
  };

  const startEditDoc = (doc: AiKnowledgeDoc) => {
    setEditingDocId(doc.id);
    setDocTitle(doc.title);
    setDocCategory(doc.category);
    setDocKeywords(doc.keywords);
    setDocContent(doc.content);
    setDocIsFaq(doc.isFaq);
  };

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !docContent.trim()) return;
    setSavingDoc(true);
    setError('');
    try {
      const url = editingDocId
        ? `/api/admin/ai/knowledge/${editingDocId}`
        : '/api/admin/ai/knowledge';
      const method = editingDocId ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({
          title: docTitle.trim(),
          category: docCategory.trim() || 'General',
          keywords: docKeywords.trim(),
          content: docContent.trim(),
          isFaq: docIsFaq,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Failed to save article.');
      flashNotice(
        editingDocId
          ? 'Knowledge article updated.'
          : 'New knowledge article added to VIBER AI.',
      );
      resetDocForm();
      await loadAiOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save article.');
    } finally {
      setSavingDoc(false);
    }
  };

  const handleToggleDocFlag = async (
    doc: AiKnowledgeDoc,
    field: 'isActive' | 'isFaq',
  ) => {
    setError('');
    try {
      const res = await authFetch(`/api/admin/ai/knowledge/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: !doc[field] }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Update failed.');
      await loadAiOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update article.');
    }
  };

  const handleDeleteDoc = async (id: number) => {
    setError('');
    try {
      const res = await authFetch(`/api/admin/ai/knowledge/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Delete failed.');
      if (editingDocId === id) resetDocForm();
      flashNotice('Knowledge article removed.');
      await loadAiOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete article.');
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('category', uploadCategory.trim() || 'Support Docs');
      const res = await authFetch('/api/admin/ai/knowledge/upload', {
        method: 'POST',
        body: formData,
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Document upload failed.');
      flashNotice(`Uploaded "${file.name}" into VIBER AI knowledge base.`);
      await loadAiOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to upload document.');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSendConvReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConvId || !convReply.trim()) return;
    setSendingConvReply(true);
    setError('');
    try {
      const res = await authFetch(
        `/api/admin/ai/conversations/${selectedConvId}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: convReply.trim(),
            markResolved,
          }),
        },
      );
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Reply failed.');
      setConvReply('');
      flashNotice('Admin reply sent to user conversation.');
      await loadAiOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to send reply.');
    } finally {
      setSendingConvReply(false);
    }
  };

  const handleUpdateTicket = async (
    ticketId: number,
    status: 'open' | 'in_progress' | 'resolved' | 'closed',
    existingReply: string,
  ) => {
    setUpdatingTicketId(ticketId);
    setError('');
    try {
      const replyText =
        ticketReplies[ticketId] !== undefined
          ? ticketReplies[ticketId]
          : existingReply;
      const res = await authFetch(`/api/admin/ai/tickets/${ticketId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, adminReply: replyText }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Ticket update failed.');
      flashNotice(`Support Ticket #${ticketId} updated to ${status}.`);
      await loadAiOverview();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update ticket.');
    } finally {
      setUpdatingTicketId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="rounded-xl bg-[#111115] border border-white/10 p-6 text-sm text-zinc-400">
        Loading VIBER AI Support management console...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl bg-[#111115] border border-red-500/30 p-6 space-y-3">
        <p className="text-sm text-red-400">{error || 'Unable to load AI Support console.'}</p>
        <button
          type="button"
          onClick={() => void loadAiOverview()}
          className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const openTicketsCount = data.tickets.filter(
    (t) => t.status === 'open' || t.status === 'in_progress',
  ).length;
  const maxProblemCount = Math.max(
    1,
    ...data.topProblems.map((p) => Number(p.total) || 0),
  );

  const filteredDocs = data.knowledgeBase.filter((doc) => {
    if (!kbSearch.trim()) return true;
    const q = kbSearch.toLowerCase();
    return (
      doc.title.toLowerCase().includes(q) ||
      doc.category.toLowerCase().includes(q) ||
      doc.content.toLowerCase().includes(q) ||
      doc.keywords.toLowerCase().includes(q)
    );
  });

  const visibleConvs =
    convFilter === 'unanswered' ? data.unansweredQuestions : data.conversations;
  const activeConv =
    visibleConvs.find((c) => c.id === selectedConvId) ||
    data.conversations.find((c) => c.id === selectedConvId) ||
    visibleConvs[0] ||
    null;

  const visibleTickets =
    ticketFilter === 'open'
      ? data.tickets.filter(
          (t) => t.status === 'open' || t.status === 'in_progress',
        )
      : data.tickets;

  return (
    <div className="space-y-5">
      {/* Header Controls & Live Toggles */}
      <div className="rounded-xl bg-[#111115] border border-white/10 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-red-600/15 border border-red-500/30 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5 text-red-500" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              VIBER AI Support Control Center
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              24/7 RAG assistant, knowledge base, escalations, and human support ticket queue.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={savingSettings}
            onClick={() => void handleUpdateSettings({ aiEnabled: !aiEnabled })}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap transition-colors ${
              aiEnabled
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/15 border-red-500/30 text-red-300'
            }`}
          >
            AI Support: {aiEnabled ? 'Enabled (24/7)' : 'Paused'}
          </button>

          <button
            type="button"
            disabled={savingSettings}
            onClick={() =>
              void handleUpdateSettings({ adminOnlineStatus: !adminOnline })
            }
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap transition-colors flex items-center gap-1.5 ${
              adminOnline
                ? 'bg-white/10 border-white/20 text-white'
                : 'bg-zinc-900 border-white/10 text-zinc-400'
            }`}
          >
            <Headphones className="w-3.5 h-3.5 text-red-400" />
            Admin Status: {adminOnline ? 'Online' : 'Offline'}
          </button>

          <button
            type="button"
            onClick={() => void loadAiOverview()}
            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 cursor-pointer"
            title="Refresh AI Support Data"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {notice && (
        <div className="px-4 py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* AI Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Knowledge Articles & FAQs</p>
          <p className="text-xl font-bold text-white font-mono tabular-nums mt-1">
            {data.knowledgeBase.length}
          </p>
        </div>
        <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Total AI Conversations</p>
          <p className="text-xl font-bold text-white font-mono tabular-nums mt-1">
            {data.conversations.length}
          </p>
        </div>
        <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Unanswered / Escalated</p>
          <p className="text-xl font-bold text-amber-400 font-mono tabular-nums mt-1">
            {data.unansweredQuestions.length}
          </p>
        </div>
        <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
          <p className="text-xs text-zinc-400">Open Support Tickets</p>
          <p className="text-xl font-bold text-red-400 font-mono tabular-nums mt-1">
            {openTicketsCount}
          </p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-[#111115] border border-white/10 w-fit">
        {[
          { id: 'overview' as const, label: 'Instructions & Insights', icon: Bot },
          {
            id: 'knowledge' as const,
            label: `Knowledge Base & FAQs (${data.knowledgeBase.length})`,
            icon: BookOpen,
          },
          {
            id: 'conversations' as const,
            label: `Conversations & Unanswered (${data.unansweredQuestions.length})`,
            icon: MessageSquare,
          },
          {
            id: 'tickets' as const,
            label: `Support Tickets (${openTicketsCount})`,
            icon: Ticket,
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                subTab === item.id
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 1. Instructions & Top Problems */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-white">
                VIBER AI System Instructions
              </h3>
              <p className="text-xs text-zinc-400 mt-1">
                Customize VIBER AI behavior, tone, escalation rules, and platform guidance. Guardrails against inventing balances or distribution results remain enforced.
              </p>
            </div>
            <textarea
              rows={9}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white leading-relaxed focus:outline-none focus:border-red-500"
              placeholder="Enter instructions for VIBER AI..."
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-zinc-500 tabular-nums">
                {instructions.length} / 4000 characters
              </span>
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void handleUpdateSettings()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
              >
                {savingSettings ? 'Saving...' : 'Save AI Instructions'}
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-white">
                Most Common User Problems
              </h3>
              <p className="text-xs text-zinc-400 mt-1">
                Aggregated support topics from live VIBER AI sessions.
              </p>
            </div>

            {data.topProblems.length === 0 ? (
              <p className="text-xs text-zinc-500 py-6 text-center">
                No conversation topics recorded yet.
              </p>
            ) : (
              <div className="space-y-3">
                {data.topProblems.map((prob) => {
                  const countVal = Number(prob.total) || 0;
                  const pct = Math.round((countVal / maxProblemCount) * 100);
                  return (
                    <div key={prob.topicTag} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-zinc-200 font-medium">
                          {prob.topicTag || 'General'}
                        </span>
                        <span className="text-zinc-400 font-mono tabular-nums">
                          {countVal}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded bg-white/5 overflow-hidden">
                        <div
                          className="h-full bg-red-600"
                          style={{ width: `${Math.max(8, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Knowledge Base, Support Document Uploads & FAQs */}
      {subTab === 'knowledge' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Add / Edit + Upload Column */}
          <div className="space-y-4">
            <form
              onSubmit={handleSaveDoc}
              className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">
                  {editingDocId ? 'Edit Knowledge Article' : 'Add Knowledge / FAQ'}
                </h3>
                {editingDocId && (
                  <button
                    type="button"
                    onClick={resetDocForm}
                    className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                  Title / Question
                </label>
                <input
                  type="text"
                  required
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="e.g. How do I distribute a song to Spotify?"
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                    Category
                  </label>
                  <input
                    type="text"
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value)}
                    placeholder="Distribution"
                    className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                    Keywords
                  </label>
                  <input
                    type="text"
                    value={docKeywords}
                    onChange={(e) => setDocKeywords(e.target.value)}
                    placeholder="wav, mp3, spotify, isrc"
                    className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                  Verified Answer / Documentation
                </label>
                <textarea
                  rows={5}
                  required
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  placeholder="Step-by-step verified guidance used by VIBER AI..."
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={docIsFaq}
                  onChange={(e) => setDocIsFaq(e.target.checked)}
                  className="accent-red-600"
                />
                Show in public FAQs tab
              </label>

              <button
                type="submit"
                disabled={savingDoc}
                className="w-full py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                {savingDoc
                  ? 'Saving...'
                  : editingDocId
                    ? 'Update Article'
                    : 'Add to Knowledge Base'}
              </button>
            </form>

            {/* Upload Support Document */}
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <FileUp className="w-4 h-4 text-red-500" />
                <h3 className="text-sm font-bold text-white">
                  Upload Support Document
                </h3>
              </div>
              <p className="text-xs text-zinc-400">
                Upload `.txt`, `.md`, or `.csv` guides (up to 2 MB) to feed VIBER AI retrieval directly.
              </p>
              <input
                type="text"
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
                placeholder="Document category"
                className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.csv"
                onChange={handleUploadFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingFile}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer border border-white/10"
              >
                {uploadingFile ? 'Uploading Document...' : 'Choose .txt / .md / .csv File'}
              </button>
            </div>
          </div>

          {/* Knowledge Base Table/List */}
          <div className="lg:col-span-2 rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-white">
                Stored Knowledge Base & FAQs ({filteredDocs.length})
              </h3>
              <input
                type="text"
                value={kbSearch}
                onChange={(e) => setKbSearch(e.target.value)}
                placeholder="Filter articles..."
                className="px-3 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white w-full sm:w-56"
              />
            </div>

            <div className="space-y-2.5 max-h-[640px] overflow-y-auto pr-1">
              {filteredDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="p-4 rounded-lg bg-[#09090c] border border-white/10 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 text-zinc-300 border border-white/10">
                          {doc.category}
                        </span>
                        {doc.isFaq && (
                          <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-red-600/15 text-red-400 border border-red-500/30">
                            FAQ
                          </span>
                        )}
                        {!doc.isActive && (
                          <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-zinc-800 text-zinc-400">
                            Disabled
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-white mt-1.5">
                        {doc.title}
                      </h4>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleDocFlag(doc, 'isFaq')}
                        className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[11px] text-zinc-300 cursor-pointer"
                      >
                        {doc.isFaq ? 'Unpin FAQ' : 'Mark FAQ'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleDocFlag(doc, 'isActive')}
                        className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[11px] text-zinc-300 cursor-pointer"
                      >
                        {doc.isActive ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditDoc(doc)}
                        className="p-1.5 rounded bg-white/5 hover:bg-white/10 text-zinc-300 cursor-pointer"
                        title="Edit article"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDoc(doc.id)}
                        className="p-1.5 rounded bg-red-600/15 hover:bg-red-600/30 text-red-400 cursor-pointer"
                        title="Delete article"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-zinc-400 leading-relaxed whitespace-pre-wrap">
                    {doc.content}
                  </p>
                  {doc.keywords && (
                    <p className="text-[11px] text-zinc-500">
                      Keywords: {doc.keywords}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3. Conversations & Unanswered Questions */}
      {subTab === 'conversations' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="rounded-xl bg-[#111115] border border-white/10 p-4 space-y-3">
            <div className="flex items-center gap-1.5 p-1 rounded-lg bg-[#09090c] border border-white/10">
              <button
                type="button"
                onClick={() => setConvFilter('all')}
                className={`flex-1 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  convFilter === 'all'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                All ({data.conversations.length})
              </button>
              <button
                type="button"
                onClick={() => setConvFilter('unanswered')}
                className={`flex-1 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  convFilter === 'unanswered'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Unanswered ({data.unansweredQuestions.length})
              </button>
            </div>

            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {visibleConvs.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-8">
                  No conversations match this filter.
                </p>
              ) : (
                visibleConvs.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedConvId(c.id)}
                    className={`w-full text-left p-3 rounded-lg border cursor-pointer transition-colors ${
                      activeConv?.id === c.id
                        ? 'bg-red-600/10 border-red-500/40'
                        : 'bg-[#09090c] border-white/10 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
                        {c.topicTag}
                      </span>
                      {(c.unresolvedFlag ||
                        c.status === 'escalated' ||
                        c.status === 'human_requested') && (
                        <span className="text-[10px] font-semibold text-amber-400 flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          {c.status}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-white mt-1 line-clamp-1">
                      {c.title}
                    </p>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      {c.userName || c.userEmail || 'Guest Visitor'} ·{' '}
                      {c.messages.length} msgs
                    </p>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-2 rounded-xl bg-[#111115] border border-white/10 p-5 flex flex-col justify-between min-h-[520px]">
            {!activeConv ? (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                Select a conversation to inspect messages and reply as an administrator.
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        {activeConv.title}
                      </h3>
                      <p className="text-xs text-zinc-400">
                        User: {activeConv.userName || 'Guest'} (
                        {activeConv.userEmail || activeConv.sessionToken}) · Status:{' '}
                        <span className="text-white font-medium">
                          {activeConv.status}
                        </span>
                      </p>
                    </div>
                    <span className="text-[11px] px-2.5 py-1 rounded bg-white/5 border border-white/10 text-zinc-300">
                      Topic: {activeConv.topicTag}
                    </span>
                  </div>

                  <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                    {activeConv.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`p-3 rounded-lg text-xs leading-relaxed ${
                          m.sender === 'user'
                            ? 'bg-[#09090c] border border-white/10 text-zinc-200'
                            : m.sender === 'admin'
                              ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-100'
                              : 'bg-red-600/10 border border-red-500/20 text-zinc-100'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider font-semibold mb-1 text-zinc-400">
                          <span>
                            {m.sender === 'user'
                              ? 'User'
                              : m.sender === 'admin'
                                ? 'Human Admin'
                                : 'VIBER AI'}
                          </span>
                          <span>{new Date(m.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="whitespace-pre-wrap">{m.body}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <form
                  onSubmit={handleSendConvReply}
                  className="pt-4 mt-4 border-t border-white/10 space-y-2.5"
                >
                  <textarea
                    rows={2}
                    value={convReply}
                    onChange={(e) => setConvReply(e.target.value)}
                    placeholder="Write a direct human administrator response to this user..."
                    className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={markResolved}
                        onChange={(e) => setMarkResolved(e.target.checked)}
                        className="accent-red-600"
                      />
                      Mark conversation as resolved
                    </label>
                    <button
                      type="submit"
                      disabled={sendingConvReply || !convReply.trim()}
                      className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {sendingConvReply ? 'Sending...' : 'Send Admin Reply'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* 4. Support Tickets Queue */}
      {subTab === 'tickets' && (
        <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-white">
              Human Support & AI-Escalated Tickets ({visibleTickets.length})
            </h3>
            <div className="flex items-center gap-1.5 p-1 rounded-lg bg-[#09090c] border border-white/10">
              <button
                type="button"
                onClick={() => setTicketFilter('open')}
                className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                  ticketFilter === 'open'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Open / Active ({openTicketsCount})
              </button>
              <button
                type="button"
                onClick={() => setTicketFilter('all')}
                className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                  ticketFilter === 'all'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                All Tickets ({data.tickets.length})
              </button>
            </div>
          </div>

          {visibleTickets.length === 0 ? (
            <p className="text-xs text-zinc-500 py-8 text-center">
              No support tickets in this queue.
            </p>
          ) : (
            <div className="space-y-3">
              {visibleTickets.map((ticket) => {
                const draftReply =
                  ticketReplies[ticket.id] !== undefined
                    ? ticketReplies[ticket.id]
                    : ticket.adminReply;
                return (
                  <div
                    key={ticket.id}
                    className="p-4 rounded-lg bg-[#09090c] border border-white/10 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono text-zinc-400">
                            #{ticket.id}
                          </span>
                          <span className="text-[10px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded bg-white/5 text-zinc-300 border border-white/10">
                            {ticket.category}
                          </span>
                          <span
                            className={`text-[10px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded ${
                              ticket.createdByAi
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : 'bg-red-500/15 text-red-300 border border-red-500/30'
                            }`}
                          >
                            {ticket.createdByAi ? 'AI Escalated' : 'User Requested'}
                          </span>
                          <span className="text-[11px] font-semibold text-white">
                            Status: {ticket.status}
                          </span>
                        </div>
                        <h4 className="text-sm font-semibold text-white mt-1">
                          {ticket.subject}
                        </h4>
                        <p className="text-xs text-zinc-400 mt-1">
                          {ticket.description}
                        </p>
                        {ticket.userEmail && (
                          <p className="text-[11px] text-zinc-500 mt-1">
                            Contact: {ticket.userEmail}
                          </p>
                        )}
                      </div>
                      <span className="text-[11px] text-zinc-500">
                        {new Date(ticket.createdAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={draftReply}
                        onChange={(e) =>
                          setTicketReplies((prev) => ({
                            ...prev,
                            [ticket.id]: e.target.value,
                          }))
                        }
                        placeholder="Write resolution note or reply to user..."
                        className="flex-1 px-3 py-2 rounded-lg bg-[#111115] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={updatingTicketId === ticket.id}
                          onClick={() =>
                            void handleUpdateTicket(
                              ticket.id,
                              'in_progress',
                              ticket.adminReply,
                            )
                          }
                          className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                        >
                          In Progress
                        </button>
                        <button
                          type="button"
                          disabled={updatingTicketId === ticket.id}
                          onClick={() =>
                            void handleUpdateTicket(
                              ticket.id,
                              'resolved',
                              ticket.adminReply,
                            )
                          }
                          className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                        >
                          Resolve
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
