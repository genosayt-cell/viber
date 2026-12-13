import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Globe,
  Info,
  Rocket,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { authFetch } from '../lib/api-client';
import type {
  BoostPackage,
  MediaItem,
  UserProfile,
  VideoBoostCampaign,
} from '../types/viber';
import { formatCents, formatRelativeDate } from '../utils/format';

interface BoostVideoViewProps {
  currentUser: UserProfile | null;
  myMedia: MediaItem[];
  onRequireAuth: () => void;
  onNavigateUpload?: () => void;
}

const AUDIENCES = [
  'All Music & Video Fans',
  'Electronic & Analog Producers',
  'Afrobeats, Soul & R&B',
  'Hip-Hop & Beat Makers',
  'Live Sessions & Concerts',
];

const TARGET_COUNTRIES = [
  'Global',
  'Zimbabwe (ZW)',
  'South Africa (ZA)',
  'United States (US)',
  'United Kingdom (GB)',
  'Nigeria (NG)',
  'Kenya (KE)',
  'Europe (EU)',
];

const PAYMENT_GATEWAYS = ['Stripe', 'PayPal', 'EcoCash', 'OneMoney', 'Bank Transfer'];

export const BoostVideoView: React.FC<BoostVideoViewProps> = ({
  currentUser,
  myMedia,
  onRequireAuth,
  onNavigateUpload,
}) => {
  const [packages, setPackages] = useState<BoostPackage[]>([]);
  const [campaigns, setCampaigns] = useState<VideoBoostCampaign[]>([]);
  const [adCreditCents, setAdCreditCents] = useState(0);
  const [loading, setLoading] = useState(true);

  const [selectedMediaId, setSelectedMediaId] = useState<number>(myMedia[0]?.id || 0);
  const [selectedPackageId, setSelectedPackageId] = useState<number>(0);
  const [targetAudience, setTargetAudience] = useState(AUDIENCES[0]);
  const [targetCountry, setTargetCountry] = useState(TARGET_COUNTRIES[0]);
  const [paymentGateway, setPaymentGateway] = useState('Stripe');
  const [useAdCredit, setUseAdCredit] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [checkoutInfo, setCheckoutInfo] = useState<{
    reference: string;
    gateway: string;
    amountCents: number;
    message: string;
  } | null>(null);
  const [successMsg, setSuccessMsg] = useState('');

  const loadBoostData = async () => {
    setLoading(true);
    try {
      const [pkgRes, campRes] = await Promise.all([
        fetch('/api/boost/packages'),
        currentUser ? authFetch('/api/boost/campaigns') : Promise.resolve(null),
      ]);
      if (pkgRes.ok) {
        const pkgData = await pkgRes.json();
        const list: BoostPackage[] = pkgData.packages || [];
        setPackages(list);
        if (list.length > 0 && !selectedPackageId) {
          setSelectedPackageId(list[0].id);
        }
      }
      if (campRes && campRes.ok) {
        const cData = await campRes.json();
        setCampaigns(cData.campaigns || []);
        setAdCreditCents(Number(cData.adCreditCents || 0));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBoostData();
  }, [currentUser?.id]);

  useEffect(() => {
    if (myMedia.length > 0 && !selectedMediaId) {
      setSelectedMediaId(myMedia[0].id);
    }
  }, [myMedia.length]);

  if (!currentUser) {
    return (
      <div className="max-w-xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center space-y-4">
        <Rocket className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="text-xl font-bold text-white">VIBER BOOST</h2>
        <p className="text-xs text-zinc-400">
          Sign in to promote your videos and tracks to real listeners across VIBER.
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

  const selectedMedia = myMedia.find((m) => m.id === selectedMediaId) || myMedia[0] || null;
  const selectedPkg = packages.find((p) => p.id === selectedPackageId) || packages[0] || null;

  const handleLaunchBoost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMedia || !selectedPkg) return;
    setErrorMsg('');
    setSuccessMsg('');
    setCheckoutInfo(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/boost/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          mediaItemId: selectedMedia.id,
          packageId: selectedPkg.id,
          targetAudience,
          targetCountry,
          paymentGateway,
          paymentMode: useAdCredit ? 'ad_credit' : 'gateway_checkout',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create promotion.');

      if (data.paymentVerified) {
        setSuccessMsg(
          'Promotion funded via verified Ad Credits and submitted for delivery.',
        );
      } else if (data.checkoutSession) {
        setCheckoutInfo(data.checkoutSession);
      }
      await loadBoostData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Promotion launch failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Honest Target Disclosure */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
            <Rocket className="w-6 h-6 text-red-500" />
            <span>VIBER BOOST — Paid Video Promotion</span>
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Promote your music videos, Shorts, and tracks in VIBER discovery placements.
          </p>
        </div>
        <div className="px-4 py-2 rounded-lg bg-[#111115] border border-white/10 text-xs">
          <span className="text-zinc-400">Available Ad Credits: </span>
          <span className="font-mono font-bold text-emerald-400 tabular-nums">
            {formatCents(adCreditCents)}
          </span>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-[#111115] border border-amber-500/30 flex items-start gap-3 text-xs text-zinc-300">
        <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold text-white">
            Transparent Promotional Target Policy (Real Viewers Only)
          </p>
          <p className="text-zinc-400 leading-relaxed">
            Package reach figures (e.g., $1 = target 5,000 views within 12 hours) are{' '}
            <strong className="text-zinc-200">promotional targets, not guaranteed views</strong>.
            Actual results may vary depending on audience interest and content fit. VIBER never uses fake bots, duplicates, or artificial traffic—only deduplicated human viewer events count, and under-delivered campaigns qualify for admin extension, ad credit, or refund.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}
      {checkoutInfo && (
        <div className="p-4 rounded-xl bg-[#14141a] border border-emerald-500/30 text-xs space-y-1.5">
          <p className="font-bold text-white">
            Checkout Reference Created: <code className="font-mono text-emerald-400">{checkoutInfo.reference}</code>
          </p>
          <p className="text-zinc-300">
            Gateway: {checkoutInfo.gateway} · Amount:{' '}
            <span className="font-mono tabular-nums">{formatCents(checkoutInfo.amountCents)}</span>
          </p>
          <p className="text-zinc-400">{checkoutInfo.message}</p>
        </div>
      )}

      {myMedia.length === 0 ? (
        <div className="rounded-xl bg-[#111115] border border-white/10 p-10 text-center space-y-3">
          <p className="text-sm text-zinc-300">
            Upload a video, Short, or music release first to promote it with VIBER BOOST.
          </p>
          {onNavigateUpload && (
            <button
              type="button"
              onClick={onNavigateUpload}
              className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
            >
              Upload Video or Track
            </button>
          )}
        </div>
      ) : (
        <form onSubmit={handleLaunchBoost} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-5">
            {/* Step 1: Video Selection */}
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
              <label className="block text-sm font-bold text-white">
                1. Select Video or Track to Promote
              </label>
              <select
                value={selectedMedia?.id || ''}
                onChange={(e) => setSelectedMediaId(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
              >
                {myMedia.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({m.mediaType.toUpperCase()} · {m.viewsCount.toLocaleString()} views)
                  </option>
                ))}
              </select>
            </div>

            {/* Step 2: Package Grid */}
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
              <h2 className="text-sm font-bold text-white">
                2. Choose Promotional Budget & Target Window
              </h2>
              {loading ? (
                <p className="text-xs text-zinc-500">Loading boost packages...</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {packages.map((pkg) => {
                    const selected = selectedPkg?.id === pkg.id;
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        onClick={() => setSelectedPackageId(pkg.id)}
                        className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
                          selected
                            ? 'bg-red-600/15 border-red-500 text-white'
                            : 'bg-[#09090c] border-white/10 text-zinc-300 hover:border-white/25'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold">{pkg.name}</span>
                          <span className="text-base font-extrabold font-mono tabular-nums text-white">
                            {formatCents(pkg.priceCents)}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-200 font-medium mt-1.5 tabular-nums">
                          Target up to {pkg.targetViews.toLocaleString()} views · {pkg.durationHours}h
                        </p>
                        <p className="text-[11px] text-zinc-500 mt-1 leading-snug">
                          {pkg.description || 'Promotional target; actual results may vary.'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 3: Audience & Country */}
            <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
              <h2 className="text-sm font-bold text-white">
                3. Audience & Country Targeting
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    Target Audience Segment
                  </label>
                  <select
                    value={targetAudience}
                    onChange={(e) => setTargetAudience(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                  >
                    {AUDIENCES.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    Country / Region
                  </label>
                  <select
                    value={targetCountry}
                    onChange={(e) => setTargetCountry(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                  >
                    {TARGET_COUNTRIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Live Promotion Preview + Secure Checkout */}
          <div className="lg:col-span-5 space-y-5">
            {selectedMedia && (
              <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
                <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wide">
                  Live Placement Preview
                </p>
                <div className="rounded-xl bg-[#09090c] border border-white/10 overflow-hidden">
                  <div className="relative aspect-video bg-black">
                    <img
                      src={selectedMedia.thumbnailUrl}
                      alt={selectedMedia.title}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/85 border border-white/15 text-[10px] font-semibold text-amber-300">
                      Promoted
                    </span>
                  </div>
                  <div className="p-3.5">
                    <p className="text-sm font-semibold text-white line-clamp-2">
                      {selectedMedia.title}
                    </p>
                    <p className="text-xs text-zinc-400 mt-1">
                      {selectedMedia.artistName || currentUser.displayName} · {targetCountry}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>4. Verified Checkout</span>
              </h2>

              {selectedPkg && (
                <div className="p-3.5 rounded-lg bg-[#09090c] border border-white/10 text-xs space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Package</span>
                    <span className="font-semibold text-white">{selectedPkg.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Promotional Target (Est.)</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {selectedPkg.targetViews.toLocaleString()} views / {selectedPkg.durationHours}h
                    </span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-white/10">
                    <span className="text-zinc-300 font-semibold">Total Budget</span>
                    <span className="font-mono font-bold text-white tabular-nums">
                      {formatCents(selectedPkg.priceCents)}
                    </span>
                  </div>
                </div>
              )}

              {adCreditCents > 0 && selectedPkg && adCreditCents >= selectedPkg.priceCents && (
                <label className="flex items-center gap-2 text-xs text-emerald-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useAdCredit}
                    onChange={(e) => setUseAdCredit(e.target.checked)}
                    className="accent-red-600"
                  />
                  <span>
                    Pay immediately using verified Ad Credits ({formatCents(adCreditCents)} available)
                  </span>
                </label>
              )}

              {!useAdCredit && (
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    Payment Gateway
                  </label>
                  <select
                    value={paymentGateway}
                    onChange={(e) => setPaymentGateway(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                  >
                    {PAYMENT_GATEWAYS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !selectedPkg || !selectedMedia}
                className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
              >
                {submitting
                  ? 'Processing Verified Checkout...'
                  : useAdCredit
                    ? `Boost Now with Ad Credit (${selectedPkg ? formatCents(selectedPkg.priceCents) : ''})`
                    : `Create Checkout & Boost (${selectedPkg ? formatCents(selectedPkg.priceCents) : ''})`}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Campaign Performance Tracker */}
      <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4 overflow-x-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-red-500" />
            <span>Your VIBER BOOST Campaigns ({campaigns.length})</span>
          </h2>
        </div>

        {campaigns.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">
            No boost campaigns launched yet.
          </p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-zinc-500">
                <th className="py-2 pr-4 font-medium">Campaign & Target</th>
                <th className="py-2 pr-4 font-medium">Payment</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 pr-4 font-medium text-right">Impressions</th>
                <th className="py-2 pr-4 font-medium text-right">Real Views / Target</th>
                <th className="py-2 pr-4 font-medium text-right">Filtered Bots</th>
                <th className="py-2 text-right font-medium">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="py-3 pr-4">
                    <p className="font-semibold text-white">{c.title}</p>
                    <p className="text-zinc-500 flex items-center gap-1.5 mt-0.5">
                      <Globe className="w-3 h-3" />
                      {c.targetCountry} · {c.targetAudience} ·{' '}
                      <Clock className="w-3 h-3" />
                      {c.durationHours}h
                    </p>
                  </td>
                  <td className="py-3 pr-4">
                    <span className="font-mono tabular-nums text-white">
                      {formatCents(c.budgetCents)}
                    </span>
                    <p className="text-[11px] text-zinc-500 capitalize">
                      {c.paymentGateway} · {c.paymentStatus}
                    </p>
                  </td>
                  <td className="py-3 pr-4 capitalize text-zinc-200 font-medium">
                    {c.status.replace(/_/g, ' ')}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                    {c.impressionsCount.toLocaleString()}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono tabular-nums text-white">
                    {c.legitimateViewsCount.toLocaleString()} / {c.targetViews.toLocaleString()}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono tabular-nums text-amber-400">
                    {c.suspiciousEventsCount}
                  </td>
                  <td className="py-3 text-right text-zinc-500">
                    {formatRelativeDate(c.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
