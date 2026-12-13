import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  CreditCard,
  DollarSign,
  Eye,
  Film,
  Heart,
  Image as ImageIcon,
  Lock,
  Music,
  Plus,
  Radio,
  Rocket,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/api-client';
import type {
  MediaItem,
  MonetizationSummary,
  StudioTab,
  ThumbnailGenerationMetadata,
  UserProfile,
} from '../types/viber';
import { formatCents, formatRelativeDate, formatViews } from '../utils/format';
import { BoostVideoView } from './BoostVideoView';
import { LiveStreamView } from './LiveStreamView';
import { ThumbnailStudioPanel } from './ThumbnailStudioPanel';
import { UploadView } from './UploadView';

interface StudioAndAnalyticsViewProps {
  mode: 'studio' | 'analytics';
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onOpenWatch: (item: MediaItem) => void;
  onOpenChannel: (creatorId: number) => void;
  onNavigateUpload: () => void;
  onNavigateDistribute: () => void;
}

interface SubscriberRow {
  id: number;
  displayName: string;
  username: string;
  avatarUrl: string;
  accountType: string;
  subscribedAt: string;
}

interface AnalyticsPayload {
  summary: {
    subscribers: number;
    totalViews: number;
    totalLikes: number;
    totalDislikes: number;
    totalComments: number;
    uploadsCount: number;
    totalEarnedCents: number;
    eligibleWatchHours: number;
  };
  media: MediaItem[];
  subscribersList: SubscriberRow[];
}

const COUNTRIES = [
  { code: 'US', label: 'United States (US)' },
  { code: 'ZW', label: 'Zimbabwe (ZW)' },
  { code: 'GB', label: 'United Kingdom (GB)' },
  { code: 'ZA', label: 'South Africa (ZA)' },
  { code: 'NG', label: 'Nigeria (NG)' },
  { code: 'KE', label: 'Kenya (KE)' },
  { code: 'CA', label: 'Canada (CA)' },
  { code: 'AU', label: 'Australia (AU)' },
  { code: 'DE', label: 'Germany (DE)' },
  { code: 'FR', label: 'France (FR)' },
];

const PAYMENT_METHOD_OPTIONS = [
  'PayPal',
  'EcoCash',
  'OneMoney',
  'Bank Transfer',
  'Stripe',
] as const;

const STUDIO_NAV_TABS: Array<{
  id: StudioTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'upload_video', label: 'Upload Video', icon: Film },
  { id: 'upload_music', label: 'Upload Music', icon: Music },
  { id: 'go_live', label: 'Go Live', icon: Radio },
  { id: 'monetization', label: 'Monetization', icon: ShieldCheck },
  { id: 'boost_video', label: 'Boost Video', icon: Rocket },
  { id: 'earnings', label: 'Earnings', icon: DollarSign },
  { id: 'withdrawals', label: 'Withdrawals', icon: Wallet },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'subscribers', label: 'Subscribers', icon: Users },
  { id: 'promotions', label: 'Promotions', icon: TrendingUp },
];

export const StudioAndAnalyticsView: React.FC<StudioAndAnalyticsViewProps> = ({
  mode,
  currentUser,
  onRequireAuth,
  onOpenWatch,
  onOpenChannel,
  onNavigateDistribute,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>(
    mode === 'analytics' ? 'analytics' : 'monetization',
  );
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [monetization, setMonetization] = useState<MonetizationSummary | null>(null);
  const [loading, setLoading] = useState(true);

  // Identity & Monetization application state
  const [idCountry, setIdCountry] = useState(currentUser?.country || 'US');
  const [fullLegalName, setFullLegalName] = useState('');
  const [docType, setDocType] = useState('National ID');
  const [last4Id, setLast4Id] = useState('');
  const [acceptPolicy, setAcceptPolicy] = useState(false);
  const [payoutMethodInput, setPayoutMethodInput] = useState('');

  // Saved Payment Method vault state
  const [newMethodType, setNewMethodType] =
    useState<(typeof PAYMENT_METHOD_OPTIONS)[number]>('EcoCash');
  const [newMethodCountry, setNewMethodCountry] = useState(currentUser?.country || 'US');
  const [newMethodLabel, setNewMethodLabel] = useState('');
  const [newMethodDetails, setNewMethodDetails] = useState('');
  const [newMethodDefault, setNewMethodDefault] = useState(true);

  // Withdrawal form state
  const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState<number>(0);
  const [withdrawAmountDollars, setWithdrawAmountDollars] = useState('25.00');
  const [withdrawDestination, setWithdrawDestination] = useState('');
  const [withdrawManualMethod, setWithdrawManualMethod] = useState('Bank Transfer');

  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Thumbnail Editor Modal state
  const [editingThumbMedia, setEditingThumbMedia] = useState<MediaItem | null>(null);
  const [editThumbUrl, setEditThumbUrl] = useState('');
  const [editThumbMobileUrl, setEditThumbMobileUrl] = useState('');
  const [editThumbMeta, setEditThumbMeta] =
    useState<ThumbnailGenerationMetadata | null>(null);
  const [savingThumb, setSavingThumb] = useState(false);
  const [regeneratingThumb, setRegeneratingThumb] = useState(false);

  useEffect(() => {
    setActiveTab(mode === 'analytics' ? 'analytics' : 'monetization');
  }, [mode]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [anaRes, monRes] = await Promise.all([
        authFetch('/api/studio/analytics'),
        authFetch('/api/monetization/summary'),
      ]);
      if (anaRes.ok) {
        setAnalytics(await anaRes.json());
      }
      if (monRes.ok) {
        const m = (await monRes.json()) as MonetizationSummary;
        setMonetization(m);
        setIdCountry(m.eligibility.country || 'US');
        setNewMethodCountry(m.eligibility.country || 'US');
        setAcceptPolicy(m.eligibility.monetizationPolicyAccepted);
        setPayoutMethodInput(
          m.eligibility.payoutMethod ||
            m.paymentMethods[0]?.method ||
            (m.eligibility.country === 'ZW' ? 'EcoCash' : 'Bank Transfer'),
        );
        if (m.paymentMethods.length > 0 && selectedPaymentMethodId === 0) {
          setSelectedPaymentMethodId(m.paymentMethods[0].id);
        }
        const firstEligibleGateway = m.gateways.find((g) => g.countryEligible);
        if (firstEligibleGateway) {
          setNewMethodType(
            firstEligibleGateway.gateway as (typeof PAYMENT_METHOD_OPTIONS)[number],
          );
          setWithdrawManualMethod(firstEligibleGateway.gateway);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (currentUser) {
      void loadAll();
    } else {
      setLoading(false);
    }
  }, [currentUser?.id]);

  if (!currentUser) {
    return (
      <div className="max-w-2xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
        <BarChart3 className="w-10 h-10 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-white">
          {mode === 'studio' ? 'Creator Studio & Monetization' : 'Channel Analytics'}
        </h2>
        <p className="text-sm text-zinc-400 mt-2 mb-6">
          Sign in to upload music and videos, broadcast live, manage monetization, launch VIBER BOOST promotions, and request payouts.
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

  const clearAlerts = () => {
    setErrorMsg('');
    setFeedback('');
  };

  const handleDeleteMedia = async (id: number) => {
    const res = await authFetch(`/api/media/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await loadAll();
    }
  };

  const openThumbEditor = (m: MediaItem) => {
    setEditingThumbMedia(m);
    setEditThumbUrl(m.thumbnailUrl);
    setEditThumbMobileUrl(m.thumbnailMobileUrl || m.thumbnailUrl);
    try {
      const parsed = m.thumbnailMetadataJson
        ? (JSON.parse(m.thumbnailMetadataJson) as ThumbnailGenerationMetadata)
        : null;
      setEditThumbMeta(parsed && parsed.design ? parsed : null);
    } catch {
      setEditThumbMeta(null);
    }
  };

  const handleSaveThumbModal = async () => {
    if (!editingThumbMedia) return;
    setSavingThumb(true);
    try {
      const res = await authFetch(`/api/media/${editingThumbMedia.id}/thumbnail`, {
        method: 'PATCH',
        body: JSON.stringify({
          thumbnailUrl: editThumbUrl,
          thumbnailMobileUrl: editThumbMobileUrl || editThumbUrl,
          metadata: editThumbMeta,
        }),
      });
      if (res.ok) {
        setFeedback(`Updated thumbnail for "${editingThumbMedia.title}".`);
        setEditingThumbMedia(null);
        await loadAll();
      } else {
        const d = await res.json();
        setErrorMsg(d.error || 'Could not save thumbnail.');
      }
    } finally {
      setSavingThumb(false);
    }
  };

  const handleRegenerateThumbModal = async () => {
    if (!editingThumbMedia) return;
    setRegeneratingThumb(true);
    try {
      const res = await authFetch(
        `/api/media/${editingThumbMedia.id}/thumbnail/regenerate`,
        { method: 'POST' },
      );
      const data = await res.json();
      if (res.ok && data.item) {
        setEditThumbUrl(data.item.thumbnailUrl);
        setEditThumbMobileUrl(data.item.thumbnailMobileUrl || data.item.thumbnailUrl);
        setEditThumbMeta(data.metadata || null);
        await loadAll();
      } else {
        setErrorMsg(data.error || 'Could not regenerate thumbnail.');
      }
    } finally {
      setRegeneratingThumb(false);
    }
  };

  const handleSubmitIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const res = await authFetch('/api/monetization/verify-identity', {
        method: 'POST',
        body: JSON.stringify({
          country: idCountry,
          fullLegalName,
          documentType: docType,
          last4Id,
          acceptPolicy,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not submit identity verification.');
        return;
      }
      setFeedback('Identity verification submitted for administrator review.');
      setFullLegalName('');
      setLast4Id('');
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleApplyMonetization = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const res = await authFetch('/api/monetization/apply', {
        method: 'POST',
        body: JSON.stringify({
          payoutMethod: payoutMethodInput,
          acceptPolicy,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not submit monetization application.');
        return;
      }
      setFeedback(
        'Monetization application submitted. Approval is granted only after administrator review.',
      );
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleAddPaymentMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const res = await authFetch('/api/withdrawals/methods', {
        method: 'POST',
        body: JSON.stringify({
          method: newMethodType,
          countryCode: newMethodCountry,
          accountLabel: newMethodLabel,
          accountDetails: newMethodDetails,
          isDefault: newMethodDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save payment method.');
        return;
      }
      setFeedback(`${newMethodType} payout method encrypted and saved.`);
      setNewMethodLabel('');
      setNewMethodDetails('');
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePaymentMethod = async (id: number) => {
    clearAlerts();
    const res = await authFetch(`/api/withdrawals/methods/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (selectedPaymentMethodId === id) setSelectedPaymentMethodId(0);
      setFeedback('Payment method removed.');
      await loadAll();
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setBusy(true);
    try {
      const cents = Math.round(parseFloat(withdrawAmountDollars || '0') * 100);
      const bodyPayload =
        selectedPaymentMethodId > 0
          ? { amountCents: cents, paymentMethodId: selectedPaymentMethodId }
          : {
              amountCents: cents,
              payoutMethod: withdrawManualMethod,
              payoutDestination: withdrawDestination,
            };

      const res = await authFetch('/api/monetization/withdraw', {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Withdrawal request rejected.');
        return;
      }
      setFeedback('Withdrawal request submitted and logged for administrator payout.');
      setWithdrawDestination('');
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  if (loading && !analytics && !monetization) {
    return <p className="text-sm text-zinc-400">Loading Creator Studio...</p>;
  }

  const sum = analytics?.summary;
  const elig = monetization?.eligibility;
  const subPct = elig
    ? Math.min(
        100,
        Math.round((elig.subscribersCount / Math.max(1, elig.minSubscribersRequired)) * 100),
      )
    : 0;

  return (
    <div className="space-y-6">
      {/* Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">
            Creator Studio
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Upload, broadcast live, qualify for monetization, boost videos, and manage payouts.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-lg bg-[#111115] border border-white/10 text-zinc-300 font-mono tabular-nums">
            Balance: {formatCents(monetization?.availableBalanceCents ?? 0)}
          </span>
          <span className="px-3 py-1.5 rounded-lg bg-[#111115] border border-white/10 text-amber-300 font-mono tabular-nums">
            Ad Credits: {formatCents(monetization?.adCreditCents ?? 0)}
          </span>
        </div>
      </div>

      {/* 10-Item Creator Studio Navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-white/10">
        {STUDIO_NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                clearAlerts();
                setActiveTab(tab.id);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-red-600 text-white'
                  : 'bg-[#111115] border border-white/10 text-zinc-300 hover:text-white hover:border-white/20'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: UPLOAD VIDEO */}
      {activeTab === 'upload_video' && (
        <UploadView
          key="studio-upload-video"
          currentUser={currentUser}
          initialMediaType="video"
          onRequireAuth={onRequireAuth}
          onPublished={(item) => {
            void loadAll();
            onOpenWatch(item);
          }}
        />
      )}

      {/* TAB 2: UPLOAD MUSIC */}
      {activeTab === 'upload_music' && (
        <div className="space-y-4">
          <div className="rounded-xl bg-[#111115] border border-white/10 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">
                Upload Music Master to Channel or Distribute Globally
              </h2>
              <p className="text-xs text-zinc-400">
                Publish an MP3/WAV track directly to your VIBER channel below, or submit a formal release to DSP partners.
              </p>
            </div>
            <button
              type="button"
              onClick={onNavigateDistribute}
              className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
            >
              Open Music Distribution Dashboard
            </button>
          </div>
          <UploadView
            key="studio-upload-music"
            currentUser={currentUser}
            initialMediaType="music"
            onRequireAuth={onRequireAuth}
            onPublished={(item) => {
              void loadAll();
              onOpenWatch(item);
            }}
          />
        </div>
      )}

      {/* TAB 3: GO LIVE */}
      {activeTab === 'go_live' && (
        <LiveStreamView
          currentUser={currentUser}
          initialMode="broadcast"
          onRequireAuth={onRequireAuth}
          onOpenChannel={onOpenChannel}
          onOpenWatch={onOpenWatch}
        />
      )}

      {/* TAB 4: MONETIZATION ELIGIBILITY & APPLICATION */}
      {activeTab === 'monetization' && monetization && elig && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5">
              <p className="text-xs text-zinc-400">Monetization Status</p>
              <p className="text-lg font-bold text-white mt-1 capitalize">
                {elig.monetizationEligible
                  ? 'Approved Partner'
                  : elig.monetizationStatus.replace(/_/g, ' ')}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">
                Admin review mandatory
              </p>
            </div>
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5">
              <p className="text-xs text-zinc-400">Subscribers</p>
              <p className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
                {elig.subscribersCount.toLocaleString()}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1 font-mono tabular-nums">
                Target: {elig.minSubscribersRequired.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5">
              <p className="text-xs text-zinc-400">Total Channel Views</p>
              <p className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
                {elig.totalViews.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5">
              <p className="text-xs text-zinc-400">Eligible Watch Time</p>
              <p className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
                {elig.eligibleWatchHours.toFixed(2)} hrs
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Strict 4-Gate Eligibility Checklist */}
            <div className="lg:col-span-6 rounded-xl bg-[#111115] border border-white/10 p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-white">
                  Creator Partner Eligibility Gates
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  VIBER never automatically grants monetization based solely on subscriber count. All 4 gates and administrator verification are required.
                </p>
              </div>

              <div className="space-y-3">
                {/* Gate 1 */}
                <div className="p-3.5 rounded-lg bg-[#09090c] border border-white/8 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">
                      1. Minimum {elig.minSubscribersRequired.toLocaleString()} Subscribers
                    </span>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        elig.gates.hasMinSubscribers ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {elig.subscribersCount.toLocaleString()} /{' '}
                      {elig.minSubscribersRequired.toLocaleString()}
                    </span>
                  </div>
                  <div className="h-1.5 rounded bg-white/10 overflow-hidden">
                    <div
                      className={`h-full ${
                        elig.gates.hasMinSubscribers ? 'bg-emerald-500' : 'bg-red-600'
                      }`}
                      style={{ width: `${Math.max(2, subPct)}%` }}
                    />
                  </div>
                </div>

                {/* Gate 2 */}
                <div className="p-3.5 rounded-lg bg-[#09090c] border border-white/8 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-white">2. Account in Good Standing</p>
                    <p className="text-zinc-500 mt-0.5">
                      Zero active suspensions or unresolved copyright strikes
                    </p>
                  </div>
                  <span
                    className={`font-semibold ${
                      elig.gates.isGoodStanding ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {elig.gates.isGoodStanding ? 'Verified Clear' : 'Suspended'}
                  </span>
                </div>

                {/* Gate 3 */}
                <div className="p-3.5 rounded-lg bg-[#09090c] border border-white/8 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-white">
                      3. Identity & Payment Verification
                    </p>
                    <p className="text-zinc-500 mt-0.5">
                      {elig.identityDocSummary || 'Government ID & country tax verification'}
                    </p>
                  </div>
                  <span
                    className={`font-semibold capitalize ${
                      elig.identityVerificationStatus === 'verified'
                        ? 'text-emerald-400'
                        : elig.identityVerificationStatus === 'pending'
                          ? 'text-amber-400'
                          : 'text-zinc-400'
                    }`}
                  >
                    {elig.identityVerificationStatus}
                  </span>
                </div>

                {/* Gate 4 */}
                <div className="p-3.5 rounded-lg bg-[#09090c] border border-white/8 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-white">
                      4. VIBER Monetization Policy Compliance
                    </p>
                    <p className="text-zinc-500 mt-0.5">
                      Original content, zero artificial traffic, and advertiser-safe guidelines
                    </p>
                  </div>
                  <span
                    className={`font-semibold ${
                      elig.gates.hasPolicyAccepted ? 'text-emerald-400' : 'text-zinc-400'
                    }`}
                  >
                    {elig.gates.hasPolicyAccepted ? 'Accepted' : 'Pending'}
                  </span>
                </div>
              </div>

              {/* Application Submit */}
              {!elig.monetizationEligible && (
                <form onSubmit={handleApplyMonetization} className="space-y-3 pt-2 border-t border-white/10">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Preferred Payout Method
                    </label>
                    <input
                      type="text"
                      required
                      value={payoutMethodInput}
                      onChange={(e) => setPayoutMethodInput(e.target.value)}
                      placeholder="e.g. EcoCash, OneMoney, Bank Transfer, PayPal, Stripe"
                      className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={
                      busy ||
                      elig.monetizationStatus === 'pending' ||
                      !elig.gates.hasMinSubscribers ||
                      !elig.gates.isGoodStanding ||
                      elig.identityVerificationStatus === 'unverified' ||
                      elig.identityVerificationStatus === 'rejected'
                    }
                    className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                  >
                    {elig.monetizationStatus === 'pending'
                      ? 'Application Under Administrator Review'
                      : !elig.gates.hasMinSubscribers
                        ? `Requires ${elig.minSubscribersRequired.toLocaleString()} Subscribers to Apply`
                        : 'Apply for Monetization Review'}
                  </button>
                </form>
              )}
            </div>

            {/* Identity & Policy Submission */}
            <div className="lg:col-span-6 rounded-xl bg-[#111115] border border-white/10 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-red-500" />
                  <span>Identity & Policy Verification</span>
                </h2>
                <span className="text-xs text-zinc-400 capitalize">
                  {elig.identityVerificationStatus}
                </span>
              </div>

              <p className="text-xs text-zinc-400">
                Submit your country and legal identification summary so compliance administrators can verify your payout eligibility (only masked last-4 digits are stored).
              </p>

              <form onSubmit={handleSubmitIdentity} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-300 mb-1">Country / Region</label>
                    <select
                      value={idCountry}
                      onChange={(e) => setIdCountry(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    >
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-300 mb-1">ID Document Type</label>
                    <select
                      value={docType}
                      onChange={(e) => setDocType(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    >
                      <option value="National ID">National ID</option>
                      <option value="Passport">Passport</option>
                      <option value="Driver License">Driver License</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-zinc-300 mb-1">Full Legal Name</label>
                    <input
                      type="text"
                      required
                      value={fullLegalName}
                      onChange={(e) => setFullLegalName(e.target.value)}
                      placeholder="Full name on ID"
                      className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-300 mb-1">Last 4 of ID</label>
                    <input
                      type="text"
                      required
                      maxLength={8}
                      value={last4Id}
                      onChange={(e) => setLast4Id(e.target.value)}
                      placeholder="e.g. 4829"
                      className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-zinc-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={acceptPolicy}
                    onChange={(e) => setAcceptPolicy(e.target.checked)}
                    className="mt-0.5 accent-red-600"
                  />
                  <span>
                    I confirm all uploaded audio/video masters respect copyright and comply with VIBER Monetization Policies (no synthetic views or click fraud).
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
                >
                  {elig.identityVerificationStatus === 'pending'
                    ? 'Update Verification Submission'
                    : 'Submit Identity Verification'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5 & TAB 10: BOOST VIDEO / PROMOTIONS */}
      {(activeTab === 'boost_video' || activeTab === 'promotions') && (
        <BoostVideoView
          currentUser={currentUser}
          myMedia={analytics?.media || []}
          onRequireAuth={onRequireAuth}
          onNavigateUpload={() => setActiveTab('upload_video')}
        />
      )}

      {/* TAB 6: EARNINGS */}
      {activeTab === 'earnings' && monetization && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              {
                label: 'Estimated Earnings',
                value: formatCents(monetization.estimatedEarningsCents),
                sub: 'Includes pending impressions',
              },
              {
                label: 'Confirmed Earnings',
                value: formatCents(monetization.confirmedEarningsCents),
                sub: `${monetization.revSharePct}% Creator Split`,
              },
              {
                label: 'Available Balance',
                value: formatCents(monetization.availableBalanceCents),
                sub: 'Ready for withdrawal',
              },
              {
                label: 'Pending Payments',
                value: formatCents(monetization.pendingPaymentsCents),
                sub: 'In payout processing',
              },
              {
                label: 'Eligible Watch Time',
                value: `${monetization.eligibility.eligibleWatchHours.toFixed(2)} hrs`,
                sub: `${monetization.eligibility.totalViews.toLocaleString()} total views`,
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl bg-[#111115] border border-white/10 p-5"
              >
                <p className="text-xs text-zinc-400">{card.label}</p>
                <p className="text-xl font-bold text-white font-mono tabular-nums mt-1">
                  {card.value}
                </p>
                <p className="text-[11px] text-zinc-500 mt-1">{card.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl bg-[#111115] border border-white/10 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-white">Verified Revenue Ledger</h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('withdrawals')}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Withdraw Funds
                </button>
              </div>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {monetization.ledger.map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between p-3 rounded-lg bg-[#09090c] border border-white/8 text-xs"
                  >
                    <div>
                      <p className="font-medium text-white capitalize">
                        {l.sourceType.replace(/_/g, ' ')} · {l.impressions} impressions
                      </p>
                      <p className="text-zinc-500">
                        {formatRelativeDate(l.createdAt)} · Status: {l.status}
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                      +{formatCents(l.amountCents)}
                    </span>
                  </div>
                ))}
                {monetization.ledger.length === 0 && (
                  <p className="text-xs text-zinc-500 py-4">
                    No verified ad revenue recorded yet. Revenue accrues strictly from real ad-enabled streams on active campaigns ({monetization.activeCampaigns.length} active).
                  </p>
                )}
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl bg-[#111115] border border-white/10 p-6 space-y-4">
              <h2 className="text-base font-bold text-white">Recent Payout History</h2>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {monetization.withdrawals.map((w) => (
                  <div
                    key={w.id}
                    className="flex items-center justify-between p-3 rounded-lg bg-[#09090c] border border-white/8 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">{w.payoutMethod}</p>
                      <p className="text-zinc-500 truncate max-w-[200px]">
                        {w.payoutDestination}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono font-bold text-white tabular-nums">
                        {formatCents(w.amountCents)}
                      </p>
                      <p className="text-zinc-400 capitalize">{w.status}</p>
                    </div>
                  </div>
                ))}
                {monetization.withdrawals.length === 0 && (
                  <p className="text-xs text-zinc-500 py-4">No withdrawal history yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: WITHDRAWALS (PayPal, EcoCash, OneMoney, Bank Transfer, Stripe) */}
      {activeTab === 'withdrawals' && monetization && (
        <div className="space-y-6">
          {/* Country-Aware Gateway Availability */}
          <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white">
                Supported Payout Gateways for Your Country ({monetization.eligibility.country})
              </h2>
              <span className="text-xs text-zinc-400">
                Available Balance:{' '}
                <strong className="text-white font-mono tabular-nums">
                  {formatCents(monetization.availableBalanceCents)}
                </strong>
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
              {monetization.gateways.map((g) => (
                <div
                  key={g.gateway}
                  className={`p-3 rounded-lg border ${
                    g.countryEligible
                      ? 'bg-[#09090c] border-emerald-500/30'
                      : 'bg-[#09090c] border-white/8 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-white">{g.gateway}</span>
                    <span
                      className={`text-[11px] font-medium ${
                        g.countryEligible ? 'text-emerald-400' : 'text-zinc-500'
                      }`}
                    >
                      {g.countryEligible ? 'Eligible' : 'Restricted'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-1 font-mono tabular-nums">
                    Min {formatCents(g.minWithdrawalCents)} · Fee {g.feePct}%
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Add Payment Method */}
            <div className="lg:col-span-5 rounded-xl bg-[#111115] border border-white/10 p-6 space-y-4">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-red-500" />
                <span>Saved Payment Methods</span>
              </h2>

              <div className="space-y-2">
                {monetization.paymentMethods.map((pm) => (
                  <div
                    key={pm.id}
                    className="flex items-center justify-between p-3 rounded-lg bg-[#09090c] border border-white/10 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">
                        {pm.method} · {pm.accountLabel}{' '}
                        {pm.isDefault && <span className="text-emerald-400">(Default)</span>}
                      </p>
                      <p className="text-zinc-500 font-mono">
                        {pm.accountDetailsMasked} · {pm.countryCode}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeletePaymentMethod(pm.id)}
                      className="p-1.5 text-zinc-500 hover:text-red-400 cursor-pointer"
                      aria-label={`Remove ${pm.accountLabel}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {monetization.paymentMethods.length === 0 && (
                  <p className="text-xs text-zinc-500">No saved payout methods yet.</p>
                )}
              </div>

              <form onSubmit={handleAddPaymentMethod} className="space-y-3 pt-3 border-t border-white/10">
                <p className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-red-500" />
                  <span>Add Encrypted Payment Method</span>
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={newMethodType}
                    onChange={(e) =>
                      setNewMethodType(
                        e.target.value as (typeof PAYMENT_METHOD_OPTIONS)[number],
                      )
                    }
                    className="px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                  >
                    {PAYMENT_METHOD_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newMethodCountry}
                    onChange={(e) => setNewMethodCountry(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  required
                  value={newMethodLabel}
                  onChange={(e) => setNewMethodLabel(e.target.value)}
                  placeholder="Account label (e.g. Primary EcoCash Wallet)"
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                />
                <input
                  type="text"
                  required
                  value={newMethodDetails}
                  onChange={(e) => setNewMethodDetails(e.target.value)}
                  placeholder={
                    newMethodType === 'EcoCash' || newMethodType === 'OneMoney'
                      ? 'Mobile number (+263 77...)'
                      : newMethodType === 'PayPal'
                        ? 'PayPal email address'
                        : newMethodType === 'Stripe'
                          ? 'Stripe Connect Account ID (acct_...)'
                          : 'Bank name, account number / IBAN & SWIFT'
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                />
                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newMethodDefault}
                    onChange={(e) => setNewMethodDefault(e.target.checked)}
                    className="accent-red-600"
                  />
                  <span>Set as default payout method</span>
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
                >
                  Save Payment Method
                </button>
              </form>
            </div>

            {/* Request Withdrawal & History */}
            <div className="lg:col-span-7 space-y-6">
              <div className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-4">
                <h2 className="text-base font-bold text-white">Request Withdrawal</h2>
                {!monetization.eligibility.monetizationEligible ? (
                  <div className="p-4 rounded-lg bg-[#09090c] border border-amber-500/30 text-xs text-amber-200 space-y-2">
                    <p className="font-semibold">Monetization Approval Required</p>
                    <p className="text-zinc-400">
                      Only approved monetized creators can withdraw confirmed earnings. Check your progress under the Monetization tab.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('monetization')}
                      className="px-3.5 py-1.5 rounded bg-red-600 text-white font-semibold cursor-pointer"
                    >
                      Check Eligibility
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleWithdraw} className="space-y-3">
                    {monetization.paymentMethods.length > 0 ? (
                      <div>
                        <label className="block text-xs text-zinc-300 mb-1">
                          Select Saved Payment Method
                        </label>
                        <select
                          value={selectedPaymentMethodId}
                          onChange={(e) => setSelectedPaymentMethodId(Number(e.target.value))}
                          className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                        >
                          {monetization.paymentMethods.map((pm) => (
                            <option key={pm.id} value={pm.id}>
                              {pm.method} — {pm.accountLabel} ({pm.accountDetailsMasked})
                            </option>
                          ))}
                          <option value={0}>Enter destination manually</option>
                        </select>
                      </div>
                    ) : null}

                    {selectedPaymentMethodId === 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-zinc-300 mb-1">
                            Payment Gateway
                          </label>
                          <select
                            value={withdrawManualMethod}
                            onChange={(e) => setWithdrawManualMethod(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                          >
                            {monetization.gateways
                              .filter((g) => g.countryEligible)
                              .map((g) => (
                                <option key={g.gateway} value={g.gateway}>
                                  {g.gateway}
                                </option>
                              ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-zinc-300 mb-1">
                            Destination Details
                          </label>
                          <input
                            type="text"
                            required
                            value={withdrawDestination}
                            onChange={(e) => setWithdrawDestination(e.target.value)}
                            placeholder="Phone, email, or IBAN"
                            className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs text-zinc-300 mb-1">
                        Withdrawal Amount (USD, global minimum{' '}
                        {formatCents(monetization.minWithdrawalCents)})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={1}
                        required
                        value={withdrawAmountDollars}
                        onChange={(e) => setWithdrawAmountDollars(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono tabular-nums"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                    >
                      Submit Withdrawal Request
                    </button>
                  </form>
                )}
              </div>

              <div className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-3">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-red-500" />
                  <span>Withdrawal & Transaction History</span>
                </h2>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {monetization.withdrawals.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between p-3 rounded-lg bg-[#09090c] border border-white/8 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-white">
                          {w.payoutMethod} · {w.payoutDestination}
                        </p>
                        <p className="text-zinc-500">
                          {formatRelativeDate(w.createdAt)}
                          {w.adminNote ? ` · Note: ${w.adminNote}` : ''}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono font-bold text-white tabular-nums">
                          {formatCents(w.amountCents)}
                        </p>
                        <p
                          className={`capitalize font-semibold ${
                            w.status === 'paid' || w.status === 'completed'
                              ? 'text-emerald-400'
                              : w.status === 'rejected'
                                ? 'text-red-400'
                                : 'text-amber-400'
                          }`}
                        >
                          {w.status}
                        </p>
                      </div>
                    </div>
                  ))}
                  {monetization.withdrawals.length === 0 && (
                    <p className="text-xs text-zinc-500">No withdrawals submitted yet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 8: ANALYTICS & CONTENT CATALOG */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { label: 'Total Views', value: formatViews(sum?.totalViews ?? 0), icon: Eye },
              { label: 'Subscribers', value: formatViews(sum?.subscribers ?? 0), icon: Users },
              { label: 'Total Likes', value: formatViews(sum?.totalLikes ?? 0), icon: Heart },
              {
                label: 'Watch Time',
                value: `${(sum?.eligibleWatchHours ?? 0).toFixed(2)} hrs`,
                icon: Clock,
              },
              {
                label: 'Verified Earnings',
                value: formatCents(monetization?.confirmedEarningsCents ?? 0),
                icon: DollarSign,
              },
            ].map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div
                  key={kpi.label}
                  className="rounded-xl bg-[#111115] border border-white/10 p-5"
                >
                  <div className="flex items-center justify-between text-zinc-400 text-xs mb-2">
                    <span>{kpi.label}</span>
                    <Icon className="w-4 h-4 text-red-500" />
                  </div>
                  <p className="text-2xl font-bold text-white font-mono tabular-nums">
                    {kpi.value}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl bg-[#111115] border border-white/10 p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-white">Your Content Catalog</h2>
              <button
                type="button"
                onClick={() => setActiveTab('upload_video')}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
              >
                Upload Content
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-zinc-500">
                    <th className="py-2.5 pr-4 font-medium">Title</th>
                    <th className="py-2.5 pr-4 font-medium">Type</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Views</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Likes</th>
                    <th className="py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {(analytics?.media || []).map((m) => (
                    <tr key={m.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 pr-4">
                        <button
                          type="button"
                          onClick={() => onOpenWatch(m)}
                          className="font-medium text-white hover:underline text-left cursor-pointer"
                        >
                          {m.title}
                        </button>
                      </td>
                      <td className="py-3 pr-4 text-zinc-400 capitalize">{m.mediaType}</td>
                      <td className="py-3 pr-4 text-zinc-300 capitalize">
                        {m.moderationStatus}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-200">
                        {m.viewsCount.toLocaleString()}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-200">
                        {m.likesCount.toLocaleString()}
                      </td>
                      <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                        {m.mediaType !== 'music' && (
                          <button
                            type="button"
                            onClick={() => openThumbEditor(m)}
                            className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer inline-flex items-center gap-1"
                          >
                            <ImageIcon className="w-3 h-3" />
                            <span>Thumbnail</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setActiveTab('boost_video')}
                          className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer"
                        >
                          Boost
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMedia(m.id)}
                          aria-label={`Delete ${m.title}`}
                          className="p-1.5 text-zinc-500 hover:text-red-400 cursor-pointer inline-flex align-middle"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {(analytics?.media || []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-zinc-500">
                        You have not uploaded any tracks or videos yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 9: SUBSCRIBERS */}
      {activeTab === 'subscribers' && (
        <div className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-white">Channel Subscribers</h2>
              <p className="text-xs text-zinc-400">
                Real verified subscribers on your channel ({sum?.subscribers ?? 0} total).
              </p>
            </div>
          </div>
          {(analytics?.subscribersList || []).length === 0 ? (
            <p className="text-xs text-zinc-500 py-6 text-center">
              No subscribers yet. Publish videos, music, or go live to grow your audience.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {analytics!.subscribersList.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => onOpenChannel(sub.id)}
                  className="flex items-center gap-3 p-3.5 rounded-lg bg-[#09090c] border border-white/10 hover:border-white/25 text-left cursor-pointer"
                >
                  <img
                    src={
                      sub.avatarUrl ||
                      '/src/assets/images/cover_midnight_pulse_1797005892722.jpg'
                    }
                    alt={sub.displayName}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {sub.displayName}
                    </p>
                    <p className="text-[11px] text-zinc-500 truncate capitalize">
                      @{sub.username} · {sub.accountType} · {formatRelativeDate(sub.subscribedAt)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Thumbnail Editor Modal */}
      {editingThumbMedia && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl bg-[#111115] border border-white/15 p-5 space-y-4 my-8">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white">
                  Edit Video Thumbnail
                </h2>
                <p className="text-xs text-zinc-400 truncate max-w-xl">
                  {editingThumbMedia.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingThumbMedia(null)}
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
              videoUrl={editingThumbMedia.mediaUrl}
              videoTitle={editingThumbMedia.title}
              generatingAuto={regeneratingThumb}
              isEditModal
              savingExisting={savingThumb}
              onReanalyzeVideo={handleRegenerateThumbModal}
              onSaveExisting={handleSaveThumbModal}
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
