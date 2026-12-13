import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Bot,
  CheckCircle2,
  CreditCard,
  Database,
  Disc3,
  Download,
  ExternalLink,
  Film,
  Globe,
  HardDrive,
  Link2,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  Trash2,
  Users,
  X,
  Youtube,
} from 'lucide-react';
import {
  AuthApiError,
  authFetch,
  claimInitialAdminPassword,
  loginWithLocalAccount,
  logoutLocalAccount,
} from '../lib/api-client';
import { firebaseConfig, useFirebase } from '../lib/firebase';
import {
  bulkSyncExistingDataToFirestore,
  syncAdminAuditLogToFirestore,
  syncSiteSettingsToFirestore,
} from '../lib/firebase-sync';
import type {
  AdCampaign,
  AdminAuditLog,
  BoostPackage,
  MusicRelease,
  PaymentGatewayConfig,
  PaymentTransaction,
  PlatformIntegration,
  RevenueEntry,
  SupportTicket,
  UploadedAsset,
  UserProfile,
  VideoBoostCampaign,
  WithdrawalRequest,
} from '../types/viber';
import { formatCents } from '../utils/format';
import { AdminAiSection } from './AdminAiSection';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AdminDashboardViewProps {
  currentUser: UserProfile | null;
  siteName?: string;
  onRequireAuth: () => void;
  onAuthUpdated: () => void;
  onExitAdmin: () => void;
  onSiteConfigUpdated: () => void;
}

type AdminSection =
  | 'analytics'
  | 'users'
  | 'media'
  | 'boost'
  | 'ai'
  | 'payments'
  | 'ads'
  | 'tickets'
  | 'records'
  | 'integrations'
  | 'settings';

interface EnrichedAdminUser extends UserProfile {
  uploadsCount: number;
  totalViews: number;
  totalLikes: number;
  followersCount: number;
  verifiedEarningsCents: number;
}

interface AdminMediaRow {
  id: number;
  creatorId: number;
  mediaType: string;
  title: string;
  description: string;
  category: string;
  genre: string;
  artistName: string;
  thumbnailUrl: string;
  viewsCount: number;
  likesCount: number;
  dislikesCount: number;
  moderationStatus: string;
  isAdEnabled: boolean;
  createdAt: string;
  creatorName: string;
}

interface AdminReportRow {
  id: number;
  reporterId: number;
  mediaItemId: number | null;
  reason: string;
  details: string;
  status: string;
  adminNote: string;
  createdAt: string;
  reporterName?: string | null;
  mediaTitle?: string;
}

interface EnrichedLedgerEntry extends RevenueEntry {
  creatorName?: string | null;
}

interface AdminLiveStreamRow {
  id: number;
  creatorId: number;
  title: string;
  category: string;
  status: string;
  viewerCount: number;
  peakViewers: number;
  likesCount: number;
  startedAt: string;
  endedAt: string | null;
  creatorName: string;
}

interface AdminMonetizationReview {
  id: number;
  displayName: string;
  email: string;
  username: string;
  country: string;
  isSuspended: boolean;
  subscribersCount: number;
  minSubscribersRequired: number;
  eligibleWatchHours: number;
  identityVerificationStatus: string;
  identityDocSummary: string;
  monetizationPolicyAccepted: boolean;
  monetizationEligible: boolean;
  monetizationStatus: string;
  payoutMethod: string;
  adCreditCents: number;
  meetsAllGates: boolean;
}

interface AdminSuspiciousBoostEvent {
  id: number;
  campaignId: number;
  eventType: string;
  suspicionReason: string;
  viewerHash: string;
  createdAt: string;
  campaignTitle: string;
}

interface AdminBoostMonetizationData {
  packages: BoostPackage[];
  campaigns: VideoBoostCampaign[];
  suspiciousEvents: AdminSuspiciousBoostEvent[];
  gateways: PaymentGatewayConfig[];
  transactions: PaymentTransaction[];
  monetizationReviews: AdminMonetizationReview[];
  totalBoostRevenueCents: number;
}

interface AdminOverviewData {
  stats: {
    totalUsers: number;
    totalCreators: number;
    verifiedUsers: number;
    suspendedUsers: number;
    totalMedia: number;
    totalVideos: number;
    totalMusic: number;
    totalShorts: number;
    pendingModeration: number;
    totalReleases: number;
    openReports: number;
    pendingWithdrawals: number;
    openSupportTickets: number;
    totalPlatformViews: number;
    totalPlatformLikes: number;
    totalComments: number;
    totalVerifiedRevenueCents: number;
    totalPaidWithdrawalsCents: number;
    activeCampaigns: number;
  };
  analytics: {
    mediaBreakdown: Array<{ type: string; count: number; views: number; likes: number }>;
    topMedia: AdminMediaRow[];
    topCreators: EnrichedAdminUser[];
  };
  users: EnrichedAdminUser[];
  media: AdminMediaRow[];
  liveStreams?: AdminLiveStreamRow[];
  releases: MusicRelease[];
  reports: AdminReportRow[];
  campaigns: AdCampaign[];
  revenueLedger: EnrichedLedgerEntry[];
  withdrawals: WithdrawalRequest[];
  integrations: PlatformIntegration[];
  auditLogs?: AdminAuditLog[];
  uploadedAssets?: UploadedAsset[];
  storageSummary?: {
    totalFiles: number;
    totalBytes: number;
    videoFiles: number;
    audioFiles: number;
    imageFiles: number;
  };
  settings: Record<string, string>;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  currentUser,
  siteName = 'VIBER',
  onAuthUpdated,
  onExitAdmin,
  onSiteConfigUpdated,
}) => {
  const {
    firebaseUser,
    connectionStatus,
    connectionError,
    recheckConnection,
  } = useFirebase();
  const [section, setSection] = useState<AdminSection>('analytics');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [boostData, setBoostData] = useState<AdminBoostMonetizationData | null>(null);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [syncingFirebase, setSyncingFirebase] = useState(false);
  const [firebaseSyncSummary, setFirebaseSyncSummary] = useState('');

  // Boost Package creation state
  const [newPkgName, setNewPkgName] = useState('');
  const [newPkgPriceDollars, setNewPkgPriceDollars] = useState('1.00');
  const [newPkgTargetViews, setNewPkgTargetViews] = useState('5000');
  const [newPkgDurationHours, setNewPkgDurationHours] = useState('12');
  const [newPkgDesc, setNewPkgDesc] = useState('');

  // Gateway drafts
  const [gatewayDrafts, setGatewayDrafts] = useState<Record<string, PaymentGatewayConfig>>({});

  // Dedicated Admin Sign-In form (when unauthenticated on /admin)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginPasscode, setLoginPasscode] = useState('');
  const [claimMode, setClaimMode] = useState(false);
  const [loginError, setLoginError] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('google_auth_error') || '';
  });
  const [loginInfo, setLoginInfo] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('google_auth_error')) {
      params.delete('google_auth_error');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  // User management filters & inline editing
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<
    'all' | 'creators' | 'pending_partner' | 'admins' | 'suspended'
  >('all');
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserType, setEditUserType] = useState<'listener' | 'artist' | 'creator'>('creator');
  const [editUserRole, setEditUserRole] = useState<'user' | 'admin'>('user');

  // Videos & Music filters & editing
  const [mediaSearch, setMediaSearch] = useState('');
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | 'video' | 'music' | 'short'>('all');
  const [mediaModFilter, setMediaModFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [editingMediaId, setEditingMediaId] = useState<number | null>(null);
  const [editMediaTitle, setEditMediaTitle] = useState('');
  const [editMediaCategory, setEditMediaCategory] = useState('');
  const [editMediaGenre, setEditMediaGenre] = useState('');

  // Payments / Withdrawals notes
  const [withdrawalNotes, setWithdrawalNotes] = useState<Record<number, string>>({});

  // Ad Campaign create & edit
  const [advertiserName, setAdvertiserName] = useState('');
  const [campaignTitle, setCampaignTitle] = useState('');
  const [budgetDollars, setBudgetDollars] = useState('500');
  const [cpmDollars, setCpmDollars] = useState('6.00');

  // Support Tickets & Reports notes
  const [ticketFilter, setTicketFilter] = useState<'open' | 'all'>('open');
  const [ticketReplies, setTicketReplies] = useState<Record<number, string>>({});
  const [reportNotes, setReportNotes] = useState<Record<number, string>>({});

  // Integrations draft state
  const [integrationDrafts, setIntegrationDrafts] = useState<Record<string, PlatformIntegration>>({});
  const [savingIntegration, setSavingIntegration] = useState<string | null>(null);
  const [youtubeTestResult, setYoutubeTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingYoutube, setTestingYoutube] = useState(false);

  // Website Settings state
  const [siteForm, setSiteForm] = useState({
    site_name: 'VIBER',
    site_tagline: '',
    site_description: '',
    hero_cta_primary: '',
    hero_cta_secondary: '',
    featured_announcement: '',
    support_email: '',
    maintenance_mode: 'false',
    allow_new_registrations: 'true',
    allow_public_uploads: 'true',
    require_content_approval: 'false',
    creator_rev_share_pct: '55',
    min_withdrawal_dollars: '25',
    min_monetization_subs: '1000',
    boost_underdelivery_policy: 'ad_credit',
    boost_auto_approve: 'false',
    distributor_mode: 'authorized_api_only',
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const loadAdmin = async () => {
    setLoading(true);
    setError('');
    try {
      const [overviewRes, aiRes, monBoostRes] = await Promise.all([
        authFetch('/api/admin/overview'),
        authFetch('/api/admin/ai/overview'),
        authFetch('/api/admin/monetization-boost'),
      ]);
      const payload = (await overviewRes.json()) as AdminOverviewData & { error?: string };
      if (!overviewRes.ok) {
        throw new Error(payload.error || 'Administrator privileges required.');
      }
      setData(payload);

      if (aiRes.ok) {
        const aiPayload = (await aiRes.json()) as { tickets?: SupportTicket[] };
        setTickets(aiPayload.tickets || []);
      }

      if (monBoostRes.ok) {
        const mbPayload = (await monBoostRes.json()) as AdminBoostMonetizationData;
        setBoostData(mbPayload);
        const gwMap: Record<string, PaymentGatewayConfig> = {};
        for (const gw of mbPayload.gateways || []) {
          gwMap[gw.gateway] = gw;
        }
        setGatewayDrafts(gwMap);
      }

      const integMap: Record<string, PlatformIntegration> = {};
      for (const integ of payload.integrations || []) {
        integMap[integ.platform] = integ;
      }
      setIntegrationDrafts(integMap);

      const s = payload.settings || {};
      setSiteForm({
        site_name: s['site_name'] ?? 'VIBER',
        site_tagline:
          s['site_tagline'] ??
          'Stream Music, Publish HD Video, and Distribute Worldwide.',
        site_description: s['site_description'] ?? '',
        hero_cta_primary: s['hero_cta_primary'] ?? 'Upload Video or Track',
        hero_cta_secondary: s['hero_cta_secondary'] ?? 'Distribute Music',
        featured_announcement: s['featured_announcement'] ?? '',
        support_email: s['support_email'] ?? 'support@viber.example',
        maintenance_mode: s['maintenance_mode'] ?? 'false',
        allow_new_registrations: s['allow_new_registrations'] ?? 'true',
        allow_public_uploads: s['allow_public_uploads'] ?? 'true',
        require_content_approval: s['require_content_approval'] ?? 'false',
        creator_rev_share_pct: s['creator_rev_share_pct'] ?? '55',
        min_withdrawal_dollars: String(
          Number(s['min_withdrawal_cents'] ?? '2500') / 100,
        ),
        min_monetization_subs: s['min_monetization_subs'] ?? '1000',
        boost_underdelivery_policy: s['boost_underdelivery_policy'] ?? 'ad_credit',
        boost_auto_approve: s['boost_auto_approve'] ?? 'false',
        distributor_mode: s['distributor_mode'] ?? 'authorized_api_only',
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load Super Admin dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (currentUser) {
      void loadAdmin();
    } else {
      setLoading(false);
    }
  }, [currentUser?.id, currentUser?.role]);

  const handleAdminEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoginInfo('');
    setLoginBusy(true);
    try {
      if (claimMode) {
        await claimInitialAdminPassword({
          email: loginEmail.trim(),
          password: loginPassword,
          passcode: loginPasscode.trim() || undefined,
        });
      } else {
        await loginWithLocalAccount(loginEmail.trim(), loginPassword);
      }
      onAuthUpdated();
    } catch (err: unknown) {
      if (err instanceof AuthApiError && err.needsPasswordSetup) {
        setClaimMode(true);
        setLoginInfo(err.message);
        return;
      }
      setLoginError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoginBusy(false);
    }
  };

  // Unauthenticated Administrator Portal at /admin
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[#070709] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl bg-[#111115] border border-white/10 p-7 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-lg bg-red-600 flex items-center justify-center text-white font-bold">
                <Lock className="w-4 h-4" />
              </span>
              <div>
                <h1 className="text-lg font-bold text-white tracking-tight">
                  {siteName} ADMIN PANEL
                </h1>
                <p className="text-xs text-zinc-400">
                  {claimMode ? 'Set Initial Administrator Password' : 'Authorized Administrator Login'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onExitAdmin}
              className="text-xs text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Site
            </button>
          </div>

          <p className="text-xs text-zinc-400 leading-relaxed">
            Access to <span className="text-zinc-200 font-mono">/admin</span> is restricted to verified platform administrators stored in your local database.
          </p>

          {loginError && (
            <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200">
              {loginError}
            </div>
          )}

          {loginInfo && (
            <div className="p-3 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-200">
              {loginInfo}
            </div>
          )}

          {!claimMode && (
            <>
              <GoogleSignInButton
                label="Continue with Google (Admin)"
                disabled={loginBusy}
                onSuccess={() => onAuthUpdated()}
                onError={(msg) => setLoginError(msg)}
              />
              <div className="flex items-center gap-3 text-[11px] text-zinc-500">
                <div className="h-px flex-1 bg-white/10" />
                <span>or administrator email</span>
                <div className="h-px flex-1 bg-white/10" />
              </div>
            </>
          )}

          <form onSubmit={handleAdminEmailSignIn} className="space-y-3">
            <input
              type="email"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="admin@yourdomain.com"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
            />
            <input
              type="password"
              required
              minLength={claimMode ? 8 : 1}
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder={claimMode ? 'Choose password (8+ characters)' : 'Password'}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
            />
            {claimMode && (
              <input
                type="password"
                value={loginPasscode}
                onChange={(e) => setLoginPasscode(e.target.value)}
                placeholder="Admin setup passcode (optional if not set)"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
              />
            )}
            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              {loginBusy
                ? 'Authenticating...'
                : claimMode
                  ? 'Set Password & Open Admin Panel'
                  : 'Sign In to Admin Panel'}
            </button>
          </form>

          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <button
              type="button"
              onClick={() => {
                setClaimMode((v) => !v);
                setLoginError('');
                setLoginInfo('');
              }}
              className="hover:text-white cursor-pointer"
            >
              {claimMode ? 'Back to standard login' : 'First-time admin? Set initial password'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-[#070709] flex items-center justify-center p-6 text-sm text-zinc-400">
        Verifying administrator permissions and loading {siteName} Super Admin Panel...
      </div>
    );
  }

  if (!data || currentUser.role !== 'admin') {
    return (
      <div className="min-h-screen bg-[#070709] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-xl bg-[#111115] border border-red-500/30 p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-red-500 mx-auto" />
          <h1 className="text-xl font-bold text-white">Restricted Admin Area</h1>
          <p className="text-xs text-zinc-400 leading-relaxed">
            {error || 'Only authorized administrator accounts can access the Super Admin Dashboard.'}
          </p>
          <p className="text-xs text-zinc-500">
            Signed in as: <span className="text-zinc-300">{currentUser.email}</span> (Role: {currentUser.role})
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onExitAdmin}
              className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
            >
              Return to Website
            </button>
            <button
              type="button"
              onClick={() => void logoutLocalAccount().then(onAuthUpdated)}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
            >
              Switch Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Action Handlers
  const updateUser = async (id: number, body: Record<string, unknown>, msg?: string) => {
    const res = await authFetch(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    const payload = await res.json();
    if (!res.ok) {
      setError(payload.error || 'User update failed.');
      return;
    }
    if (msg) flashNotice(msg);
    void syncAdminAuditLogToFirestore({
      action: 'admin_update_user',
      targetType: 'user',
      targetId: id,
      summary: msg || `Updated user #${id}`,
    }).catch(() => undefined);
    await loadAdmin();
  };

  const deleteUser = async (id: number, name: string) => {
    const res = await authFetch(`/api/admin/users/${id}`, { method: 'DELETE' });
    const payload = await res.json();
    if (!res.ok) {
      setError(payload.error || 'Unable to delete user.');
      return;
    }
    flashNotice(`Removed user account "${name}".`);
    void syncAdminAuditLogToFirestore({
      action: 'admin_delete_user',
      targetType: 'user',
      targetId: id,
      summary: `Deleted user account ${name}`,
    }).catch(() => undefined);
    await loadAdmin();
  };

  const updateMedia = async (id: number, body: Record<string, unknown>, msg?: string) => {
    const res = await authFetch(`/api/admin/media/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    const payload = await res.json();
    if (!res.ok) {
      setError(payload.error || 'Media update failed.');
      return;
    }
    if (msg) flashNotice(msg);
    void syncAdminAuditLogToFirestore({
      action: 'admin_update_media',
      targetType: 'media',
      targetId: id,
      summary: msg || `Moderated media #${id}`,
    }).catch(() => undefined);
    await loadAdmin();
  };

  const deleteMedia = async (id: number) => {
    const res = await authFetch(`/api/media/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      setError('Failed to remove media item.');
      return;
    }
    flashNotice('Media item permanently deleted.');
    await loadAdmin();
  };

  const updateRelease = async (id: number, overallStatus: string) => {
    await authFetch(`/api/admin/releases/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ overallStatus }),
    });
    flashNotice(`Release #${id} status updated to ${overallStatus.replace(/_/g, ' ')}.`);
    await loadAdmin();
  };

  const updateReport = async (id: number, status: string) => {
    await authFetch(`/api/admin/reports/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, adminNote: reportNotes[id] ?? '' }),
    });
    flashNotice(`Report #${id} marked ${status}.`);
    await loadAdmin();
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/campaigns', {
      method: 'POST',
      body: JSON.stringify({
        advertiserName,
        campaignTitle,
        budgetCents: Math.round(parseFloat(budgetDollars || '0') * 100),
        cpmCents: Math.round(parseFloat(cpmDollars || '0') * 100),
      }),
    });
    if (!res.ok) {
      setError('Failed to create campaign.');
      return;
    }
    setAdvertiserName('');
    setCampaignTitle('');
    flashNotice('New advertising campaign launched.');
    await loadAdmin();
  };

  const updateCampaign = async (id: number, body: Record<string, unknown>) => {
    await authFetch(`/api/admin/campaigns/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    flashNotice('Advertising campaign updated.');
    await loadAdmin();
  };

  const deleteCampaign = async (id: number) => {
    await authFetch(`/api/admin/campaigns/${id}`, { method: 'DELETE' });
    flashNotice('Advertising campaign deleted.');
    await loadAdmin();
  };

  const updateWithdrawal = async (id: number, status: 'approved' | 'paid' | 'rejected') => {
    await authFetch(`/api/admin/withdrawals/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, adminNote: withdrawalNotes[id] ?? '' }),
    });
    flashNotice(`Withdrawal #${id} marked ${status}.`);
    await loadAdmin();
  };

  const handleUpdateTicket = async (
    ticketId: number,
    status: 'open' | 'in_progress' | 'resolved' | 'closed',
    existingReply: string,
  ) => {
    const reply = ticketReplies[ticketId] !== undefined ? ticketReplies[ticketId] : existingReply;
    await authFetch(`/api/admin/ai/tickets/${ticketId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, adminReply: reply }),
    });
    flashNotice(`Ticket #${ticketId} updated to ${status}.`);
    await loadAdmin();
  };

  const handleSaveIntegration = async (platform: string) => {
    const draft = integrationDrafts[platform];
    if (!draft) return;
    setSavingIntegration(platform);
    setError('');
    try {
      const res = await authFetch(`/api/admin/integrations/${encodeURIComponent(platform)}`, {
        method: 'PUT',
        body: JSON.stringify({
          isEnabled: draft.isEnabled,
          connectionMode: draft.connectionMode,
          channelOrAccountId: draft.channelOrAccountId,
          oauthClientId: draft.oauthClientId,
          redirectUri: draft.redirectUri,
          scopes: draft.scopes,
          webhookUrl: draft.webhookUrl,
          notes: draft.notes,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Failed to save integration.');
      flashNotice(`${platform} integration settings saved to local database.`);
      await loadAdmin();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Integration update failed.');
    } finally {
      setSavingIntegration(null);
    }
  };

  const handleTestYouTubeApi = async () => {
    setTestingYoutube(true);
    setYoutubeTestResult(null);
    try {
      const channelId = integrationDrafts['YouTube']?.channelOrAccountId || '';
      const res = await authFetch('/api/admin/integrations/youtube/test', {
        method: 'POST',
        body: JSON.stringify({ channelOrAccountId: channelId }),
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        error?: string;
        channel?: { title: string; subscribers: string; videos: string };
      };
      if (!res.ok || !payload.ok) {
        setYoutubeTestResult({
          ok: false,
          message: payload.error || 'YouTube API check failed.',
        });
      } else {
        setYoutubeTestResult({
          ok: true,
          message: `Verified Channel: ${payload.channel?.title} · ${Number(payload.channel?.subscribers || 0).toLocaleString()} subscribers · ${Number(payload.channel?.videos || 0).toLocaleString()} videos`,
        });
      }
      await loadAdmin();
    } catch (err: unknown) {
      setYoutubeTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'YouTube API test error.',
      });
    } finally {
      setTestingYoutube(false);
    }
  };

  const handleModerateLive = async (streamId: number, action: 'end' | 'suspend') => {
    const res = await authFetch(`/api/admin/live/${streamId}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      setError('Failed to moderate live stream.');
      return;
    }
    flashNotice(`Live stream #${streamId} ${action === 'suspend' ? 'suspended' : 'ended'}.`);
    await loadAdmin();
  };

  const handleCreateBoostPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/boost/packages', {
      method: 'POST',
      body: JSON.stringify({
        name: newPkgName,
        priceCents: Math.round(parseFloat(newPkgPriceDollars || '1') * 100),
        targetViews: Number(newPkgTargetViews) || 5000,
        durationHours: Number(newPkgDurationHours) || 12,
        description: newPkgDesc,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Could not create boost package.');
      return;
    }
    setNewPkgName('');
    setNewPkgDesc('');
    flashNotice('New VIBER BOOST package created.');
    await loadAdmin();
  };

  const handleToggleBoostPackage = async (pkg: BoostPackage) => {
    await authFetch(`/api/admin/boost/packages/${pkg.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !pkg.isActive }),
    });
    flashNotice(`Package "${pkg.name}" ${!pkg.isActive ? 'activated' : 'disabled'}.`);
    await loadAdmin();
  };

  const handleDeleteBoostPackage = async (id: number) => {
    await authFetch(`/api/admin/boost/packages/${id}`, { method: 'DELETE' });
    flashNotice('Boost package removed.');
    await loadAdmin();
  };

  const handleUpdateBoostCampaign = async (id: number, status: string) => {
    const res = await authFetch(`/api/admin/boost/campaigns/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Campaign update rejected.');
      return;
    }
    flashNotice(`Boost campaign #${id} updated to ${status}.`);
    await loadAdmin();
  };

  const handleReconcileBoost = async (
    id: number,
    action: 'extend' | 'ad_credit' | 'refund' | 'verify_payment',
  ) => {
    const res = await authFetch(`/api/admin/boost/campaigns/${id}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ action, extraHours: 12 }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Reconciliation failed.');
      return;
    }
    flashNotice(`Boost campaign #${id}: ${action.replace(/_/g, ' ')} applied.`);
    await loadAdmin();
  };

  const handleMonetizationReview = async (
    userId: number,
    action:
      | 'approve_identity'
      | 'reject_identity'
      | 'approve_monetization'
      | 'reject_monetization'
      | 'suspend_monetization',
  ) => {
    const res = await authFetch(`/api/admin/monetization/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Monetization action rejected.');
      return;
    }
    flashNotice(`Creator #${userId}: ${action.replace(/_/g, ' ')} completed.`);
    await loadAdmin();
  };

  const handleSaveGateway = async (gatewayName: string) => {
    const draft = gatewayDrafts[gatewayName];
    if (!draft) return;
    const res = await authFetch(`/api/admin/gateways/${encodeURIComponent(gatewayName)}`, {
      method: 'PUT',
      body: JSON.stringify({
        isEnabled: draft.isEnabled,
        supportedCountries: draft.supportedCountries,
        minWithdrawalCents: draft.minWithdrawalCents,
        feePct: draft.feePct,
        notes: draft.notes,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Failed to save payment gateway.');
      return;
    }
    flashNotice(`${gatewayName} gateway rules saved.`);
    await loadAdmin();
  };

  const handleDownloadFinancialCsv = async () => {
    try {
      const res = await authFetch('/api/admin/financial-report?format=csv');
      if (!res.ok) {
        setError('Could not download financial report.');
        return;
      }
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `viber-financial-report-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      flashNotice('Financial CSV report downloaded.');
    } catch {
      setError('Failed to export financial CSV.');
    }
  };

  const handleSaveWebsiteSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setError('');
    try {
      const res = await authFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          site_name: siteForm.site_name,
          site_tagline: siteForm.site_tagline,
          site_description: siteForm.site_description,
          hero_cta_primary: siteForm.hero_cta_primary,
          hero_cta_secondary: siteForm.hero_cta_secondary,
          featured_announcement: siteForm.featured_announcement,
          support_email: siteForm.support_email,
          maintenance_mode: siteForm.maintenance_mode,
          allow_new_registrations: siteForm.allow_new_registrations,
          allow_public_uploads: siteForm.allow_public_uploads,
          require_content_approval: siteForm.require_content_approval,
          creator_rev_share_pct: siteForm.creator_rev_share_pct,
          min_withdrawal_cents: String(
            Math.round(parseFloat(siteForm.min_withdrawal_dollars || '25') * 100),
          ),
          min_monetization_subs: siteForm.min_monetization_subs,
          boost_underdelivery_policy: siteForm.boost_underdelivery_policy,
          boost_auto_approve: siteForm.boost_auto_approve,
          distributor_mode: siteForm.distributor_mode,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || 'Failed to save settings.');
      void syncSiteSettingsToFirestore({
        siteName: siteForm.site_name,
        siteTagline: siteForm.site_tagline,
        siteDescription: siteForm.site_description,
        heroCtaPrimary: siteForm.hero_cta_primary,
        heroCtaSecondary: siteForm.hero_cta_secondary,
        featuredAnnouncement: siteForm.featured_announcement,
        supportEmail: siteForm.support_email,
        maintenanceMode: siteForm.maintenance_mode === 'true',
        allowNewRegistrations: siteForm.allow_new_registrations === 'true',
        allowPublicUploads: siteForm.allow_public_uploads === 'true',
        requireContentApproval: siteForm.require_content_approval === 'true',
        creatorRevSharePct: Number(siteForm.creator_rev_share_pct) || 55,
        minWithdrawalCents: Math.round(
          parseFloat(siteForm.min_withdrawal_dollars || '25') * 100,
        ),
      }).catch(() => undefined);
      flashNotice('Website settings saved and synced live.');
      onSiteConfigUpdated();
      await loadAdmin();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleBulkSyncToFirebase = async () => {
    if (!data) return;
    setSyncingFirebase(true);
    setError('');
    setFirebaseSyncSummary('');
    try {
      const result = await bulkSyncExistingDataToFirestore({
        users: data.users,
        media: data.media.map((m) => ({
          id: m.id,
          creatorId: m.creatorId,
          mediaType:
            m.mediaType === 'video' || m.mediaType === 'short' || m.mediaType === 'music'
              ? m.mediaType
              : 'video',
          title: m.title,
          description: m.description || '',
          category: m.category || '',
          genre: m.genre || '',
          artistName: m.artistName || m.creatorName,
          featuringArtists: '',
          releaseDate: '',
          mediaUrl: `/api/media/${m.id}/download`,
          audioUrl: '',
          thumbnailUrl: m.thumbnailUrl || '',
          durationSeconds: 0,
          viewsCount: m.viewsCount,
          likesCount: m.likesCount,
          dislikesCount: m.dislikesCount,
          moderationStatus:
            m.moderationStatus === 'pending' ||
            m.moderationStatus === 'approved' ||
            m.moderationStatus === 'rejected'
              ? m.moderationStatus
              : 'approved',
          isAdEnabled: Boolean(m.isAdEnabled),
          createdAt: m.createdAt,
          creatorName: m.creatorName,
          creatorUsername: '',
          creatorAvatar: '',
          creatorVerified: true,
        })),
        siteConfig: {
          siteName: siteForm.site_name,
          siteTagline: siteForm.site_tagline,
          siteDescription: siteForm.site_description,
          heroCtaPrimary: siteForm.hero_cta_primary,
          heroCtaSecondary: siteForm.hero_cta_secondary,
          featuredAnnouncement: siteForm.featured_announcement,
          supportEmail: siteForm.support_email,
          maintenanceMode: siteForm.maintenance_mode === 'true',
          allowNewRegistrations: siteForm.allow_new_registrations === 'true',
          allowPublicUploads: siteForm.allow_public_uploads === 'true',
          requireContentApproval: siteForm.require_content_approval === 'true',
          creatorRevSharePct: Number(siteForm.creator_rev_share_pct) || 55,
          minWithdrawalCents: Math.round(
            parseFloat(siteForm.min_withdrawal_dollars || '25') * 100,
          ),
        },
      });
      const summary = `Synced ${result.syncedUsers} accounts, ${result.syncedMedia} media items, and ${result.syncedSettings} site settings to Cloud Firestore.`;
      setFirebaseSyncSummary(summary);
      flashNotice(summary);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not sync existing data to Cloud Firestore.',
      );
    } finally {
      setSyncingFirebase(false);
    }
  };

  // Derived filtered views
  const filteredUsers = data.users.filter((u) => {
    if (userFilter === 'creators' && u.accountType === 'listener') return false;
    if (userFilter === 'pending_partner' && u.monetizationStatus !== 'pending') return false;
    if (userFilter === 'admins' && u.role !== 'admin') return false;
    if (userFilter === 'suspended' && !u.isSuspended) return false;
    if (!userSearch.trim()) return true;
    const q = userSearch.toLowerCase();
    return (
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q)
    );
  });

  const filteredMedia = data.media.filter((m) => {
    if (mediaTypeFilter !== 'all' && m.mediaType !== mediaTypeFilter) return false;
    if (mediaModFilter !== 'all' && m.moderationStatus !== mediaModFilter) return false;
    if (!mediaSearch.trim()) return true;
    const q = mediaSearch.toLowerCase();
    return (
      m.title.toLowerCase().includes(q) ||
      m.creatorName.toLowerCase().includes(q) ||
      m.genre.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q)
    );
  });

  const visibleTickets =
    ticketFilter === 'open'
      ? tickets.filter((t) => t.status === 'open' || t.status === 'in_progress')
      : tickets;

  const pendingBoostCount = (boostData?.campaigns || []).filter(
    (c) => c.status === 'pending_approval' || c.status === 'pending_payment',
  ).length;

  const handleDeleteAsset = async (assetId: number) => {
    const res = await authFetch(`/api/admin/assets/${assetId}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      setError('Failed to delete uploaded asset.');
      return;
    }
    flashNotice(`Uploaded asset #${assetId} deleted from local disk and database.`);
    await loadAdmin();
  };

  const NAV_SECTIONS: Array<{
    id: AdminSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    countBadge?: number;
  }> = [
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'users', label: 'Manage Users', icon: Users, countBadge: data.stats.totalUsers },
    { id: 'media', label: 'Videos, Music & Live', icon: Film, countBadge: data.stats.pendingModeration || undefined },
    { id: 'boost', label: 'Boost Management', icon: Rocket, countBadge: pendingBoostCount || undefined },
    { id: 'ai', label: 'Manage VIBER AI', icon: Bot },
    { id: 'payments', label: 'Payments & Payouts', icon: CreditCard, countBadge: data.stats.pendingWithdrawals || undefined },
    { id: 'ads', label: 'Advertisements', icon: Megaphone },
    { id: 'tickets', label: 'Support Tickets', icon: Ticket, countBadge: (data.stats.openSupportTickets + data.stats.openReports) || undefined },
    { id: 'records', label: 'Records & Storage', icon: Database, countBadge: data.storageSummary?.totalFiles || undefined },
    { id: 'integrations', label: 'YouTube & Social APIs', icon: Link2 },
    { id: 'settings', label: 'Website Settings', icon: Settings },
  ];

  const maxBreakdownViews = Math.max(
    1,
    ...(data.analytics?.mediaBreakdown.map((b) => b.views) || [1]),
  );

  return (
    <div className="min-h-screen bg-[#070709] text-zinc-100 flex flex-col">
      {/* Top Admin Header */}
      <header className="sticky top-0 z-30 h-16 bg-[#09090c] border-b border-white/10 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((o) => !o)}
            className="p-2 rounded-lg text-zinc-300 hover:bg-white/5 lg:hidden cursor-pointer shrink-0"
            aria-label="Toggle admin sidebar"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-red-600 flex items-center justify-center text-white font-bold text-sm shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <span className="text-sm font-bold text-white tracking-tight block leading-none truncate">
                {siteName} ADMIN PANEL
              </span>
              <span className="text-[11px] text-zinc-400 block truncate">
                Administrator · {currentUser.email}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadAdmin()}
            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 cursor-pointer"
            title="Refresh live database state"
            aria-label="Refresh live database state"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onExitAdmin}
            className="px-2.5 sm:px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            title="View Website"
          >
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">View Website</span>
          </button>
          <button
            type="button"
            onClick={() => void logoutLocalAccount().then(onAuthUpdated)}
            className="px-2.5 sm:px-3 py-2 rounded-lg bg-red-600/15 hover:bg-red-600/25 border border-red-500/30 text-xs font-semibold text-red-300 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            title="Sign Out"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {mobileNavOpen && (
          <div
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 top-16 z-10 bg-black/60 lg:hidden"
            aria-hidden="true"
          />
        )}
        {/* Super Admin Sidebar */}
        <aside
          className={`fixed lg:sticky top-16 left-0 z-20 h-[calc(100vh-4rem)] w-64 bg-[#09090c] border-r border-white/10 overflow-y-auto p-3 flex flex-col justify-between gap-4 transition-transform lg:translate-x-0 shrink-0 ${
            mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <nav className="space-y-1">
            {NAV_SECTIONS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-300 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.countBadge !== undefined && item.countBadge > 0 && (
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        active ? 'text-white/90' : 'text-zinc-400'
                      }`}
                    >
                      {item.countBadge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-3 rounded-lg bg-[#111115] border border-white/10 text-[11px] text-zinc-400 space-y-1">
            <p className="font-semibold text-zinc-200">Hybrid SQLite + Firebase</p>
            <p>
              Firestore:{' '}
              <span
                className={
                  connectionStatus === 'connected'
                    ? 'text-emerald-400 font-semibold'
                    : 'text-amber-400 font-semibold'
                }
              >
                {connectionStatus}
              </span>
            </p>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 p-4 md:p-8">
          <div className="max-w-[1380px] mx-auto space-y-6">
            {error && (
              <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {error}
                </span>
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

            {/* 1. ANALYTICS & REPORTS */}
            {section === 'analytics' && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    Platform Analytics & Overview
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    Real-time metrics aggregated directly from your local SQLite database.
                  </p>
                </div>

                {/* Primary KPI Grid */}
                <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
                  {[
                    { label: 'Total Users', value: data.stats.totalUsers },
                    { label: 'Creators & Artists', value: data.stats.totalCreators },
                    { label: 'Published Media', value: data.stats.totalMedia },
                    {
                      label: 'Platform Views',
                      value: data.stats.totalPlatformViews.toLocaleString(),
                    },
                    {
                      label: 'Verified Ad Revenue',
                      value: formatCents(data.stats.totalVerifiedRevenueCents),
                    },
                    {
                      label: 'Pending Payouts',
                      value: data.stats.pendingWithdrawals,
                    },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-xl bg-[#111115] border border-white/10 p-4"
                    >
                      <p className="text-xs text-zinc-400">{kpi.label}</p>
                      <p className="text-xl font-bold text-white font-mono tabular-nums mt-1">
                        {kpi.value}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Format Performance Breakdown + Top Media */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                    <div>
                      <h2 className="text-sm font-bold text-white">
                        Content Format Breakdown
                      </h2>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Videos vs Music Tracks vs Vertical Shorts
                      </p>
                    </div>
                    <div className="space-y-4">
                      {data.analytics.mediaBreakdown.map((item) => {
                        const widthPct = Math.max(
                          6,
                          Math.round((item.views / maxBreakdownViews) * 100),
                        );
                        return (
                          <div key={item.type} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-white capitalize">
                                {item.type === 'short' ? 'Shorts' : `${item.type}s`} ({item.count})
                              </span>
                              <span className="font-mono tabular-nums text-zinc-300">
                                {item.views.toLocaleString()} views · {item.likes.toLocaleString()} likes
                              </span>
                            </div>
                            <div className="h-2 rounded bg-white/5 overflow-hidden">
                              <div
                                className="h-full bg-red-600"
                                style={{ width: `${widthPct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-3 border-t border-white/10 grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <p className="text-zinc-500">Total Likes</p>
                        <p className="font-mono tabular-nums font-semibold text-white">
                          {data.stats.totalPlatformLikes.toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-zinc-500">Total Comments</p>
                        <p className="font-mono tabular-nums font-semibold text-white">
                          {data.stats.totalComments.toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-zinc-500">Music Releases</p>
                        <p className="font-mono tabular-nums font-semibold text-white">
                          {data.stats.totalReleases}
                        </p>
                      </div>
                      <div>
                        <p className="text-zinc-500">Paid Out</p>
                        <p className="font-mono tabular-nums font-semibold text-emerald-400">
                          {formatCents(data.stats.totalPaidWithdrawalsCents)}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Top Performing Content */}
                  <div className="lg:col-span-2 rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4 overflow-x-auto">
                    <h2 className="text-sm font-bold text-white">
                      Top Performing Videos & Music
                    </h2>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/10 text-zinc-500">
                          <th className="py-2 pr-4 font-medium">Title</th>
                          <th className="py-2 pr-4 font-medium">Creator</th>
                          <th className="py-2 pr-4 font-medium">Type</th>
                          <th className="py-2 pr-4 font-medium text-right">Views</th>
                          <th className="py-2 font-medium text-right">Likes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {data.analytics.topMedia.map((m) => (
                          <tr key={m.id}>
                            <td className="py-2.5 pr-4 font-medium text-white max-w-[260px] truncate">
                              {m.title}
                            </td>
                            <td className="py-2.5 pr-4 text-zinc-400">{m.creatorName}</td>
                            <td className="py-2.5 pr-4 text-zinc-400 capitalize">{m.mediaType}</td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-white">
                              {m.viewsCount.toLocaleString()}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-zinc-300">
                              {m.likesCount.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Top Creators Leaderboard */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3 overflow-x-auto">
                  <h2 className="text-sm font-bold text-white">
                    Top Artists & Creators
                  </h2>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-zinc-500">
                        <th className="py-2 pr-4 font-medium">Creator</th>
                        <th className="py-2 pr-4 font-medium">Account Type</th>
                        <th className="py-2 pr-4 font-medium text-right">Uploads</th>
                        <th className="py-2 pr-4 font-medium text-right">Followers</th>
                        <th className="py-2 pr-4 font-medium text-right">Total Views</th>
                        <th className="py-2 font-medium text-right">Verified Earnings</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {data.analytics.topCreators.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2.5 pr-4">
                            <span className="font-semibold text-white">{c.displayName}</span>
                            <span className="text-zinc-500 ml-2">@{c.username}</span>
                          </td>
                          <td className="py-2.5 pr-4 text-zinc-300 capitalize">
                            {c.accountType}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-300">
                            {c.uploadsCount}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-300">
                            {c.followersCount}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-white">
                            {c.totalViews.toLocaleString()}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-emerald-400">
                            {formatCents(c.verifiedEarningsCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 2. MANAGE USERS & CREATOR ACCOUNTS */}
            {section === 'users' && (
              <div className="space-y-5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-bold text-white tracking-tight">
                      Manage Users & Creator Accounts
                    </h1>
                    <p className="text-xs text-zinc-400 mt-1">
                      Control roles, verification, creator monetization eligibility, and suspensions.
                    </p>
                  </div>
                  <div className="relative w-full md:w-72">
                    <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search by name, @username, or email..."
                      className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#111115] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 p-1 rounded-lg bg-[#111115] border border-white/10 w-fit">
                  {[
                    { id: 'all' as const, label: `All (${data.users.length})` },
                    { id: 'creators' as const, label: `Creators & Artists (${data.stats.totalCreators})` },
                    { id: 'pending_partner' as const, label: 'Monetization Pending' },
                    { id: 'admins' as const, label: 'Admins' },
                    { id: 'suspended' as const, label: `Suspended (${data.stats.suspendedUsers})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setUserFilter(f.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        userFilter === f.id
                          ? 'bg-red-600 text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-zinc-500">
                        <th className="py-2 pr-4 font-medium">User / Account</th>
                        <th className="py-2 pr-4 font-medium">Type & Role</th>
                        <th className="py-2 pr-4 font-medium text-right">Uploads / Views</th>
                        <th className="py-2 pr-4 font-medium">Monetization Partner</th>
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredUsers.map((u) => (
                        <tr key={u.id}>
                          <td className="py-3 pr-4">
                            {editingUserId === u.id ? (
                              <div className="space-y-1.5">
                                <input
                                  type="text"
                                  value={editUserName}
                                  onChange={(e) => setEditUserName(e.target.value)}
                                  className="px-2.5 py-1 rounded bg-[#09090c] border border-white/15 text-xs text-white w-48"
                                />
                                <p className="text-[11px] text-zinc-500">{u.email}</p>
                              </div>
                            ) : (
                              <>
                                <p className="font-semibold text-white">{u.displayName}</p>
                                <p className="text-zinc-500">@{u.username} · {u.email}</p>
                              </>
                            )}
                          </td>
                          <td className="py-3 pr-4">
                            {editingUserId === u.id ? (
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={editUserType}
                                  onChange={(e) =>
                                    setEditUserType(
                                      e.target.value as 'listener' | 'artist' | 'creator',
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#09090c] border border-white/15 text-xs text-white"
                                >
                                  <option value="listener">listener</option>
                                  <option value="artist">artist</option>
                                  <option value="creator">creator</option>
                                </select>
                                <select
                                  value={editUserRole}
                                  disabled={u.id === currentUser.id}
                                  onChange={(e) =>
                                    setEditUserRole(e.target.value as 'user' | 'admin')
                                  }
                                  className="px-2 py-1 rounded bg-[#09090c] border border-white/15 text-xs text-white disabled:opacity-50"
                                >
                                  <option value="user">user</option>
                                  <option value="admin">admin</option>
                                </select>
                              </div>
                            ) : (
                              <span className="text-zinc-300 capitalize">
                                {u.accountType} · {u.role}
                              </span>
                            )}
                          </td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                            {u.uploadsCount} / {u.totalViews.toLocaleString()}
                          </td>
                          <td className="py-3 pr-4">
                            <button
                              type="button"
                              onClick={() =>
                                void updateUser(
                                  u.id,
                                  { monetizationEligible: !u.monetizationEligible },
                                  `${u.displayName} partner status updated.`,
                                )
                              }
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                u.monetizationEligible
                                  ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/30'
                                  : u.monetizationStatus === 'pending'
                                    ? 'bg-amber-950 text-amber-300 border border-amber-500/30'
                                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                              }`}
                            >
                              {u.monetizationEligible
                                ? 'Partner Approved'
                                : u.monetizationStatus === 'pending'
                                  ? 'Approve Application'
                                  : 'Enable Partner'}
                            </button>
                          </td>
                          <td className="py-3 pr-4 text-zinc-300">
                            {u.isSuspended
                              ? 'Suspended'
                              : u.isVerified
                                ? 'Verified'
                                : 'Active'}
                          </td>
                          <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                            {editingUserId === u.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void updateUser(
                                      u.id,
                                      {
                                        displayName: editUserName,
                                        accountType: editUserType,
                                        role: editUserRole,
                                      },
                                      'User profile updated.',
                                    );
                                    setEditingUserId(null);
                                  }}
                                  className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingUserId(null)}
                                  className="px-2.5 py-1 rounded bg-white/10 text-zinc-300 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingUserId(u.id);
                                    setEditUserName(u.displayName);
                                    setEditUserType(u.accountType);
                                    setEditUserRole(u.role);
                                  }}
                                  className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-zinc-200 cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateUser(u.id, { isVerified: !u.isVerified })
                                  }
                                  className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-zinc-200 cursor-pointer"
                                >
                                  {u.isVerified ? 'Unverify' : 'Verify'}
                                </button>
                                {u.id !== currentUser.id && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void updateUser(u.id, { isSuspended: !u.isSuspended })
                                      }
                                      className="px-2.5 py-1 rounded bg-amber-950/60 text-amber-300 hover:bg-amber-900/70 cursor-pointer"
                                    >
                                      {u.isSuspended ? 'Unsuspend' : 'Suspend'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void deleteUser(u.id, u.displayName)}
                                      className="p-1.5 rounded bg-red-950/60 text-red-300 hover:bg-red-900 cursor-pointer inline-flex items-center align-middle"
                                      title={`Delete ${u.displayName}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 3. VIDEOS, MUSIC & RELEASES MANAGEMENT + MODERATION */}
            {section === 'media' && (
              <div className="space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-bold text-white tracking-tight">
                      Videos, Music & Content Moderation
                    </h1>
                    <p className="text-xs text-zinc-400 mt-1">
                      Edit metadata, approve or reject uploads, toggle ad eligibility, and oversee music releases.
                    </p>
                  </div>
                  <div className="relative w-full md:w-72">
                    <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={mediaSearch}
                      onChange={(e) => setMediaSearch(e.target.value)}
                      placeholder="Search title, creator, genre..."
                      className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#111115] border border-white/12 text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex gap-1 p-1 rounded-lg bg-[#111115] border border-white/10">
                    {(['all', 'video', 'music', 'short'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setMediaTypeFilter(t)}
                        className={`px-3 py-1 rounded text-xs font-semibold capitalize cursor-pointer ${
                          mediaTypeFilter === t
                            ? 'bg-red-600 text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {t === 'all' ? 'All Formats' : `${t}s`}
                      </button>
                    ))}
                  </div>

                  <div className="flex gap-1 p-1 rounded-lg bg-[#111115] border border-white/10">
                    {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setMediaModFilter(st)}
                        className={`px-3 py-1 rounded text-xs font-semibold capitalize cursor-pointer ${
                          mediaModFilter === st
                            ? 'bg-white text-black'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-zinc-500">
                        <th className="py-2 pr-4 font-medium">Title & Category</th>
                        <th className="py-2 pr-4 font-medium">Creator</th>
                        <th className="py-2 pr-4 font-medium">Type</th>
                        <th className="py-2 pr-4 font-medium text-right">Views</th>
                        <th className="py-2 pr-4 font-medium">Ads</th>
                        <th className="py-2 pr-4 font-medium">Moderation</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredMedia.map((m) => (
                        <tr key={m.id}>
                          <td className="py-3 pr-4">
                            {editingMediaId === m.id ? (
                              <div className="space-y-1.5">
                                <input
                                  type="text"
                                  value={editMediaTitle}
                                  onChange={(e) => setEditMediaTitle(e.target.value)}
                                  className="px-2.5 py-1 rounded bg-[#09090c] border border-white/15 text-xs text-white w-60"
                                />
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    value={editMediaCategory}
                                    onChange={(e) => setEditMediaCategory(e.target.value)}
                                    placeholder="Category"
                                    className="px-2 py-1 rounded bg-[#09090c] border border-white/15 text-[11px] text-white w-28"
                                  />
                                  <input
                                    type="text"
                                    value={editMediaGenre}
                                    onChange={(e) => setEditMediaGenre(e.target.value)}
                                    placeholder="Genre"
                                    className="px-2 py-1 rounded bg-[#09090c] border border-white/15 text-[11px] text-white w-28"
                                  />
                                </div>
                              </div>
                            ) : (
                              <>
                                <p className="font-semibold text-white">{m.title}</p>
                                <p className="text-zinc-500">
                                  {m.category} {m.genre ? `· ${m.genre}` : ''}
                                </p>
                              </>
                            )}
                          </td>
                          <td className="py-3 pr-4 text-zinc-400">{m.creatorName}</td>
                          <td className="py-3 pr-4 text-zinc-400 capitalize">{m.mediaType}</td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-200">
                            {m.viewsCount.toLocaleString()}
                          </td>
                          <td className="py-3 pr-4">
                            <button
                              type="button"
                              onClick={() =>
                                void updateMedia(
                                  m.id,
                                  { isAdEnabled: !m.isAdEnabled },
                                  `Ad monetization ${!m.isAdEnabled ? 'enabled' : 'disabled'} for "${m.title}".`,
                                )
                              }
                              className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                                m.isAdEnabled
                                  ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-white/5 text-zinc-400'
                              }`}
                            >
                              {m.isAdEnabled ? 'Ads On' : 'Ads Off'}
                            </button>
                          </td>
                          <td className="py-3 pr-4 capitalize text-zinc-300">
                            {m.moderationStatus}
                          </td>
                          <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                            {editingMediaId === m.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void updateMedia(
                                      m.id,
                                      {
                                        title: editMediaTitle,
                                        category: editMediaCategory,
                                        genre: editMediaGenre,
                                      },
                                      'Media metadata saved.',
                                    );
                                    setEditingMediaId(null);
                                  }}
                                  className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingMediaId(null)}
                                  className="px-2.5 py-1 rounded bg-white/10 text-zinc-300 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMediaId(m.id);
                                    setEditMediaTitle(m.title);
                                    setEditMediaCategory(m.category);
                                    setEditMediaGenre(m.genre);
                                  }}
                                  className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-zinc-200 cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateMedia(m.id, { moderationStatus: 'approved' })
                                  }
                                  className="px-2.5 py-1 rounded bg-emerald-950/70 text-emerald-300 cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateMedia(m.id, { moderationStatus: 'rejected' })
                                  }
                                  className="px-2.5 py-1 rounded bg-amber-950/70 text-amber-300 cursor-pointer"
                                >
                                  Reject
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteMedia(m.id)}
                                  className="p-1.5 rounded bg-red-950/70 text-red-300 cursor-pointer inline-flex items-center align-middle"
                                  aria-label={`Remove ${m.title}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Live Streams Moderation */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4 overflow-x-auto">
                  <div className="flex items-center gap-2">
                    <Radio className="w-4 h-4 text-red-500" />
                    <h2 className="text-sm font-bold text-white">
                      Live Stream Broadcasts & Moderation ({(data.liveStreams || []).length})
                    </h2>
                  </div>
                  {(data.liveStreams || []).length === 0 ? (
                    <p className="text-xs text-zinc-500">No live streams recorded yet.</p>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/10 text-zinc-500">
                          <th className="py-2 pr-4 font-medium">Broadcast Title</th>
                          <th className="py-2 pr-4 font-medium">Creator</th>
                          <th className="py-2 pr-4 font-medium">Status</th>
                          <th className="py-2 pr-4 font-medium text-right">Viewers / Peak</th>
                          <th className="py-2 text-right font-medium">Moderation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {(data.liveStreams || []).map((ls) => (
                          <tr key={ls.id}>
                            <td className="py-3 pr-4 font-semibold text-white">
                              {ls.title}
                            </td>
                            <td className="py-3 pr-4 text-zinc-400">{ls.creatorName}</td>
                            <td className="py-3 pr-4 capitalize text-zinc-300">
                              {ls.status}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {ls.viewerCount} / {ls.peakViewers}
                            </td>
                            <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                              {ls.status === 'live' && (
                                <button
                                  type="button"
                                  onClick={() => void handleModerateLive(ls.id, 'end')}
                                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-zinc-200 cursor-pointer"
                                >
                                  End Stream
                                </button>
                              )}
                              {ls.status !== 'suspended' && (
                                <button
                                  type="button"
                                  onClick={() => void handleModerateLive(ls.id, 'suspend')}
                                  className="px-2.5 py-1 rounded bg-red-950/70 text-red-300 cursor-pointer"
                                >
                                  Suspend
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Music Distribution Releases */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4 overflow-x-auto">
                  <div className="flex items-center gap-2">
                    <Disc3 className="w-4 h-4 text-red-500" />
                    <h2 className="text-sm font-bold text-white">
                      Music Distribution Releases ({data.releases.length})
                    </h2>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-zinc-500">
                        <th className="py-2 pr-4 font-medium">Release Title</th>
                        <th className="py-2 pr-4 font-medium">Artist & Genre</th>
                        <th className="py-2 pr-4 font-medium">Format / ISRC</th>
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 text-right font-medium">Distribution Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {data.releases.map((r) => (
                        <tr key={r.id}>
                          <td className="py-3 pr-4 font-semibold text-white">
                            {r.songTitle}
                          </td>
                          <td className="py-3 pr-4 text-zinc-400">
                            {r.artistName} · {r.genre}
                          </td>
                          <td className="py-3 pr-4 text-zinc-400 font-mono">
                            {r.audioFormat} · {r.isrc || 'No ISRC'}
                          </td>
                          <td className="py-3 pr-4 text-zinc-300 capitalize">
                            {r.overallStatus.replace(/_/g, ' ')}
                          </td>
                          <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void updateRelease(r.id, 'in_review')}
                              className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-zinc-200 cursor-pointer"
                            >
                              In Review
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateRelease(r.id, 'distributed')}
                              className="px-2.5 py-1 rounded bg-emerald-950/70 text-emerald-300 cursor-pointer"
                            >
                              Mark Distributed
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateRelease(r.id, 'rejected')}
                              className="px-2.5 py-1 rounded bg-red-950/70 text-red-300 cursor-pointer"
                            >
                              Reject
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 3B. VIBER BOOST MANAGEMENT */}
            {section === 'boost' && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    VIBER BOOST Management
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    Configure promotional video packages, verify campaign payments, audit anti-bot traffic filters, and reconcile under-delivered campaigns.
                  </p>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
                    <p className="text-xs text-zinc-400">Verified Boost Revenue</p>
                    <p className="text-xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
                      {formatCents(boostData?.totalBoostRevenueCents ?? 0)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
                    <p className="text-xs text-zinc-400">Active / Queued Campaigns</p>
                    <p className="text-xl font-bold text-white font-mono tabular-nums mt-1">
                      {(boostData?.campaigns || []).length}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
                    <p className="text-xs text-zinc-400">Active Packages</p>
                    <p className="text-xl font-bold text-white font-mono tabular-nums mt-1">
                      {(boostData?.packages || []).filter((p) => p.isActive).length}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
                    <p className="text-xs text-zinc-400">Bot / Burst Filtered</p>
                    <p className="text-xl font-bold text-amber-400 font-mono tabular-nums mt-1">
                      {(boostData?.suspiciousEvents || []).length}
                    </p>
                  </div>
                </div>

                {/* Boost Packages CRUD */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <form
                    onSubmit={handleCreateBoostPackage}
                    className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3 h-fit"
                  >
                    <h2 className="text-sm font-bold text-white">Create Boost Package</h2>
                    <input
                      type="text"
                      required
                      value={newPkgName}
                      onChange={(e) => setNewPkgName(e.target.value)}
                      placeholder="e.g. Starter 5K Push"
                      className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Price ($)</label>
                        <input
                          type="number"
                          step="0.5"
                          min={1}
                          value={newPkgPriceDollars}
                          onChange={(e) => setNewPkgPriceDollars(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Target Views</label>
                        <input
                          type="number"
                          min={100}
                          value={newPkgTargetViews}
                          onChange={(e) => setNewPkgTargetViews(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-zinc-400 mb-1">Hours</label>
                        <input
                          type="number"
                          min={1}
                          value={newPkgDurationHours}
                          onChange={(e) => setNewPkgDurationHours(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={newPkgDesc}
                      onChange={(e) => setNewPkgDesc(e.target.value)}
                      placeholder="Package summary..."
                      className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                    />
                    <button
                      type="submit"
                      className="w-full py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                    >
                      Add Boost Package
                    </button>
                  </form>

                  <div className="lg:col-span-2 rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3 overflow-x-auto">
                    <h2 className="text-sm font-bold text-white">Configured Boost Packages</h2>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/10 text-zinc-500">
                          <th className="py-2 pr-4 font-medium">Package</th>
                          <th className="py-2 pr-4 font-medium text-right">Price</th>
                          <th className="py-2 pr-4 font-medium text-right">Target Views</th>
                          <th className="py-2 pr-4 font-medium text-right">Duration</th>
                          <th className="py-2 text-right font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {(boostData?.packages || []).map((pkg) => (
                          <tr key={pkg.id}>
                            <td className="py-2.5 pr-4">
                              <p className="font-semibold text-white">{pkg.name}</p>
                              <p className="text-zinc-500">{pkg.description}</p>
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-white">
                              {formatCents(pkg.priceCents)}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {pkg.targetViews.toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {pkg.durationHours}h
                            </td>
                            <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => void handleToggleBoostPackage(pkg)}
                                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                                  pkg.isActive
                                    ? 'bg-emerald-950 text-emerald-300'
                                    : 'bg-white/10 text-zinc-400'
                                }`}
                              >
                                {pkg.isActive ? 'Active' : 'Disabled'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteBoostPackage(pkg.id)}
                                className="p-1.5 rounded bg-red-950/70 text-red-300 cursor-pointer inline-flex align-middle"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Boost Campaigns Queue & Under-Delivery Reconciliation */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
                  <h2 className="text-sm font-bold text-white">
                    Creator Boost Campaigns & Under-Delivery Reconciliation
                  </h2>
                  {(boostData?.campaigns || []).length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4">
                      No VIBER BOOST campaigns submitted yet.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {(boostData?.campaigns || []).map((c) => (
                        <div
                          key={c.id}
                          className="p-4 rounded-lg bg-[#09090c] border border-white/10 flex flex-col xl:flex-row xl:items-center justify-between gap-4 text-xs"
                        >
                          <div className="space-y-1">
                            <p className="font-semibold text-white">
                              #{c.id} · {c.title}{' '}
                              <span className="text-zinc-400 font-normal">
                                ({c.creatorName})
                              </span>
                            </p>
                            <p className="text-zinc-400 font-mono tabular-nums">
                              Budget {formatCents(c.budgetCents)} · {c.paymentGateway} (
                              {c.paymentStatus}) · Status:{' '}
                              <span className="text-white font-semibold">{c.status}</span>
                            </p>
                            <p className="text-zinc-500 font-mono tabular-nums">
                              Verified Views: {c.legitimateViewsCount.toLocaleString()} /{' '}
                              {c.targetViews.toLocaleString()} · Impressions:{' '}
                              {c.impressionsCount.toLocaleString()} · Filtered Bot/Burst:{' '}
                              {c.suspiciousEventsCount}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {c.paymentStatus !== 'verified' && c.paymentStatus !== 'refunded' && (
                              <button
                                type="button"
                                onClick={() => void handleReconcileBoost(c.id, 'verify_payment')}
                                className="px-2.5 py-1.5 rounded bg-emerald-600 text-white font-semibold cursor-pointer"
                              >
                                Verify Payment & Activate
                              </button>
                            )}
                            {c.paymentStatus === 'verified' && c.status !== 'active' && (
                              <button
                                type="button"
                                onClick={() => void handleUpdateBoostCampaign(c.id, 'active')}
                                className="px-2.5 py-1.5 rounded bg-emerald-950 text-emerald-300 font-semibold cursor-pointer"
                              >
                                Approve
                              </button>
                            )}
                            {c.status === 'active' && (
                              <button
                                type="button"
                                onClick={() => void handleUpdateBoostCampaign(c.id, 'paused')}
                                className="px-2.5 py-1.5 rounded bg-amber-950 text-amber-300 font-semibold cursor-pointer"
                              >
                                Pause
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleReconcileBoost(c.id, 'extend')}
                              className="px-2.5 py-1.5 rounded bg-white/10 text-zinc-200 font-semibold cursor-pointer"
                            >
                              Extend +12h
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReconcileBoost(c.id, 'ad_credit')}
                              className="px-2.5 py-1.5 rounded bg-white/10 text-amber-300 font-semibold cursor-pointer"
                            >
                              Issue Ad Credit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReconcileBoost(c.id, 'refund')}
                              className="px-2.5 py-1.5 rounded bg-red-950/70 text-red-300 font-semibold cursor-pointer"
                            >
                              Refund
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Suspicious Bot Traffic Audit */}
                {(boostData?.suspiciousEvents || []).length > 0 && (
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
                    <h2 className="text-sm font-bold text-white">
                      Filtered Suspicious Traffic Log
                    </h2>
                    <div className="space-y-1.5 text-xs">
                      {boostData!.suspiciousEvents.slice(0, 12).map((ev) => (
                        <div
                          key={ev.id}
                          className="flex items-center justify-between p-2.5 rounded bg-[#09090c] border border-white/8"
                        >
                          <span className="text-zinc-300">
                            {ev.campaignTitle} · {ev.eventType} ({ev.suspicionReason})
                          </span>
                          <span className="text-zinc-500 font-mono">
                            {ev.viewerHash.slice(0, 12)}…
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 4. MANAGE VIBER AI */}
            {section === 'ai' && <AdminAiSection />}

            {/* 5. PAYMENTS, CREATOR MONETIZATION & GATEWAYS */}
            {section === 'payments' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold text-white tracking-tight">
                      Payments, Monetization & Gateways
                    </h1>
                    <p className="text-xs text-zinc-400 mt-1">
                      Verify creator identity & monetization applications, configure country-eligible payout gateways, process withdrawals, and export CSV reports.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadFinancialCsv()}
                    className="px-4 py-2 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Financial Report (CSV)</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
                    <p className="text-xs text-zinc-400">Verified Ad Revenue Ledger</p>
                    <p className="text-xl font-bold text-white font-mono tabular-nums mt-1">
                      {formatCents(data.stats.totalVerifiedRevenueCents)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
                    <p className="text-xs text-zinc-400">Approved / Paid Withdrawals</p>
                    <p className="text-xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
                      {formatCents(data.stats.totalPaidWithdrawalsCents)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-4">
                    <p className="text-xs text-zinc-400">Pending Payout Requests</p>
                    <p className="text-xl font-bold text-amber-400 font-mono tabular-nums mt-1">
                      {data.stats.pendingWithdrawals}
                    </p>
                  </div>
                </div>

                {/* Creator Monetization Eligibility & Identity Verification Queue */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4 overflow-x-auto">
                  <div>
                    <h2 className="text-sm font-bold text-white">
                      Creator Monetization & Identity Review Queue
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Approving monetization enforces minimum subscribers, verified identity, policy acceptance, and good account standing.
                    </p>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-zinc-500">
                        <th className="py-2 pr-4 font-medium">Creator</th>
                        <th className="py-2 pr-4 font-medium text-right">Subs / Watch Hrs</th>
                        <th className="py-2 pr-4 font-medium">Identity Check</th>
                        <th className="py-2 pr-4 font-medium">Partner Status</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {(boostData?.monetizationReviews || []).map((mr) => (
                        <tr key={mr.id}>
                          <td className="py-3 pr-4">
                            <p className="font-semibold text-white">
                              {mr.displayName}{' '}
                              <span className="text-zinc-500 font-normal">({mr.country})</span>
                            </p>
                            <p className="text-zinc-500">{mr.email}</p>
                          </td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                            {mr.subscribersCount} / {mr.minSubscribersRequired} ·{' '}
                            {mr.eligibleWatchHours.toFixed(1)}h
                          </td>
                          <td className="py-3 pr-4">
                            <p className="capitalize text-zinc-200 font-semibold">
                              {mr.identityVerificationStatus}
                            </p>
                            <p className="text-zinc-500 text-[11px] truncate max-w-[180px]">
                              {mr.identityDocSummary || 'No document submitted'}
                            </p>
                          </td>
                          <td className="py-3 pr-4 capitalize text-zinc-300">
                            {mr.monetizationEligible
                              ? 'Approved Partner'
                              : mr.monetizationStatus.replace(/_/g, ' ')}
                          </td>
                          <td className="py-3 text-right space-x-1 whitespace-nowrap">
                            {mr.identityVerificationStatus !== 'verified' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleMonetizationReview(mr.id, 'approve_identity')
                                }
                                className="px-2 py-1 rounded bg-white/10 hover:bg-white/15 text-zinc-200 cursor-pointer"
                              >
                                Verify ID
                              </button>
                            )}
                            {mr.identityVerificationStatus === 'pending' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleMonetizationReview(mr.id, 'reject_identity')
                                }
                                className="px-2 py-1 rounded bg-amber-950 text-amber-300 cursor-pointer"
                              >
                                Reject ID
                              </button>
                            )}
                            {!mr.monetizationEligible ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleMonetizationReview(mr.id, 'approve_monetization')
                                }
                                className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold cursor-pointer"
                              >
                                Approve Partner
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleMonetizationReview(mr.id, 'suspend_monetization')
                                }
                                className="px-2 py-1 rounded bg-red-950/70 text-red-300 cursor-pointer"
                              >
                                Suspend Partner
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Withdrawal Queue */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                  <h2 className="text-sm font-bold text-white">
                    Creator Withdrawal Requests ({data.withdrawals.length})
                  </h2>
                  {data.withdrawals.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-6 text-center">
                      No withdrawal requests submitted yet.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {data.withdrawals.map((w) => (
                        <div
                          key={w.id}
                          className="p-4 rounded-lg bg-[#09090c] border border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                        >
                          <div className="space-y-1">
                            <p className="font-semibold text-white">
                              {w.creatorName} ({w.creatorEmail}) —{' '}
                              <span className="font-mono tabular-nums text-emerald-400">
                                {formatCents(w.amountCents)}
                              </span>
                            </p>
                            <p className="text-zinc-400">
                              Method: {w.payoutMethod} · Destination: {w.payoutDestination} · Status:{' '}
                              <span className="text-white font-semibold capitalize">{w.status}</span>
                            </p>
                            <p className="text-zinc-500">
                              Requested {new Date(w.createdAt).toLocaleString()}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={
                                withdrawalNotes[w.id] !== undefined
                                  ? withdrawalNotes[w.id]
                                  : w.adminNote
                              }
                              onChange={(e) =>
                                setWithdrawalNotes((prev) => ({
                                  ...prev,
                                  [w.id]: e.target.value,
                                }))
                              }
                              placeholder="Admin payout note..."
                              className="px-3 py-1.5 rounded-lg bg-[#111115] border border-white/12 text-xs text-white w-48"
                            />
                            <button
                              type="button"
                              onClick={() => void updateWithdrawal(w.id, 'approved')}
                              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateWithdrawal(w.id, 'paid')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                            >
                              Mark Paid
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateWithdrawal(w.id, 'rejected')}
                              className="px-3 py-1.5 rounded-lg bg-red-950/70 hover:bg-red-900 text-xs font-semibold text-red-200 cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Country-Aware Payment Gateways Config */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                  <h2 className="text-sm font-bold text-white">
                    Payment Gateways & Country Eligibility (PayPal, EcoCash, OneMoney, Bank Transfer, Stripe)
                  </h2>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {(boostData?.gateways || []).map((gw) => {
                      const draft = gatewayDrafts[gw.gateway] || gw;
                      const updateGw = (patch: Partial<PaymentGatewayConfig>) =>
                        setGatewayDrafts((prev) => ({
                          ...prev,
                          [gw.gateway]: { ...draft, ...patch },
                        }));

                      return (
                        <div
                          key={gw.gateway}
                          className="p-4 rounded-lg bg-[#09090c] border border-white/10 space-y-3 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <div>
                              <span className="text-sm font-bold text-white">{gw.gateway}</span>
                              <span className="ml-2 text-[11px] text-zinc-500">
                                {gw.secretConfigured ? 'Server Secret Configured' : 'Manual / Env Key Needed'}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => updateGw({ isEnabled: !draft.isEnabled })}
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                                draft.isEnabled
                                  ? 'bg-emerald-950 text-emerald-300'
                                  : 'bg-white/10 text-zinc-400'
                              }`}
                            >
                              {draft.isEnabled ? 'Enabled' : 'Disabled'}
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <div className="col-span-2">
                              <label className="block text-[11px] text-zinc-400 mb-1">
                                Supported Countries (ISO or ALL)
                              </label>
                              <input
                                type="text"
                                value={draft.supportedCountries}
                                onChange={(e) =>
                                  updateGw({ supportedCountries: e.target.value })
                                }
                                className="w-full px-2.5 py-1.5 rounded bg-[#111115] border border-white/12 text-xs text-white font-mono"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-zinc-400 mb-1">
                                Min ($)
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={Math.round(draft.minWithdrawalCents / 100)}
                                onChange={(e) =>
                                  updateGw({
                                    minWithdrawalCents: (Number(e.target.value) || 5) * 100,
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded bg-[#111115] border border-white/12 text-xs text-white font-mono"
                              />
                            </div>
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => void handleSaveGateway(gw.gateway)}
                              className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white font-semibold cursor-pointer"
                            >
                              Save Gateway Rules
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Payment Transactions & Verified Revenue Ledger */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3 overflow-x-auto">
                    <h2 className="text-sm font-bold text-white">
                      Payment Transactions Ledger ({(boostData?.transactions || []).length})
                    </h2>
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/10 text-zinc-500">
                          <th className="py-2 pr-3 font-medium">User / Ref</th>
                          <th className="py-2 pr-3 font-medium">Type</th>
                          <th className="py-2 pr-3 font-medium text-right">Amount</th>
                          <th className="py-2 text-right font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {(boostData?.transactions || []).slice(0, 15).map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-2 pr-3">
                              <p className="text-white font-medium">{tx.userName || `User #${tx.userId}`}</p>
                              <p className="text-[11px] text-zinc-500 font-mono">{tx.externalRef}</p>
                            </td>
                            <td className="py-2 pr-3 text-zinc-400">
                              {tx.gateway} · {tx.direction.replace(/_/g, ' ')}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono tabular-nums text-white">
                              {formatCents(tx.amountCents)}
                            </td>
                            <td className="py-2 text-right capitalize text-zinc-300">
                              {tx.status}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3 overflow-x-auto">
                    <h2 className="text-sm font-bold text-white">
                      Verified Revenue Ledger (Recent Entries)
                    </h2>
                    {data.revenueLedger.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4">
                        No verified ad impressions recorded yet.
                      </p>
                    ) : (
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-white/10 text-zinc-500">
                            <th className="py-2 pr-4 font-medium">Creator</th>
                            <th className="py-2 pr-4 font-medium">Source</th>
                            <th className="py-2 pr-4 font-medium text-right">Impressions</th>
                            <th className="py-2 pr-4 font-medium text-right">Creator Share</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {data.revenueLedger.map((entry) => (
                            <tr key={entry.id}>
                              <td className="py-2.5 pr-4 font-medium text-white">
                                {entry.creatorName || `Creator #${entry.creatorId}`}
                              </td>
                              <td className="py-2.5 pr-4 text-zinc-400">{entry.sourceType}</td>
                              <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-300">
                                {entry.impressions}
                              </td>
                              <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-emerald-400">
                                {formatCents(entry.amountCents)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 6. ADVERTISEMENTS */}
            {section === 'ads' && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    Advertising Management
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    Launch advertiser campaigns, control CPM rates, pause/resume delivery, and monitor impression spend.
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <form
                    onSubmit={handleCreateCampaign}
                    className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3.5 h-fit"
                  >
                    <h2 className="text-sm font-bold text-white">
                      Launch New Ad Campaign
                    </h2>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        Advertiser Name
                      </label>
                      <input
                        type="text"
                        required
                        value={advertiserName}
                        onChange={(e) => setAdvertiserName(e.target.value)}
                        placeholder="Studio Hardware Co."
                        className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                        Campaign Title
                      </label>
                      <input
                        type="text"
                        required
                        value={campaignTitle}
                        onChange={(e) => setCampaignTitle(e.target.value)}
                        placeholder="Fall Creator Audio Bundle"
                        className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                          Budget (USD)
                        </label>
                        <input
                          type="number"
                          min={10}
                          value={budgetDollars}
                          onChange={(e) => setBudgetDollars(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                          CPM (USD)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0.5}
                          value={cpmDollars}
                          onChange={(e) => setCpmDollars(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="w-full py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                    >
                      Create & Activate Campaign
                    </button>
                  </form>

                  <div className="lg:col-span-2 rounded-xl bg-[#111115] border border-white/10 p-5 space-y-3">
                    <h2 className="text-sm font-bold text-white">
                      Active & Historical Campaigns ({data.campaigns.length})
                    </h2>
                    {data.campaigns.map((c) => {
                      const spentCents = Math.floor(
                        (c.impressionsDelivered * c.cpmCents) / 1000,
                      );
                      const spendPct = Math.min(
                        100,
                        Math.round((spentCents / Math.max(1, c.budgetCents)) * 100),
                      );
                      return (
                        <div
                          key={c.id}
                          className="p-4 rounded-lg bg-[#09090c] border border-white/10 space-y-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-semibold text-white">
                                {c.campaignTitle}
                              </h3>
                              <p className="text-zinc-400">
                                {c.advertiserName} · CPM{' '}
                                <span className="font-mono tabular-nums">
                                  {formatCents(c.cpmCents)}
                                </span>{' '}
                                · Budget{' '}
                                <span className="font-mono tabular-nums">
                                  {formatCents(c.budgetCents)}
                                </span>{' '}
                                · Status:{' '}
                                <span className="text-white font-semibold capitalize">
                                  {c.status}
                                </span>
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {c.status !== 'active' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateCampaign(c.id, { status: 'active' })
                                  }
                                  className="px-2.5 py-1 rounded bg-emerald-950 text-emerald-300 cursor-pointer"
                                >
                                  Activate
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateCampaign(c.id, { status: 'paused' })
                                  }
                                  className="px-2.5 py-1 rounded bg-amber-950 text-amber-300 cursor-pointer"
                                >
                                  Pause
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void deleteCampaign(c.id)}
                                className="p-1.5 rounded bg-red-950/70 text-red-300 cursor-pointer"
                                title="Delete campaign"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between text-[11px] text-zinc-400 font-mono tabular-nums">
                              <span>{c.impressionsDelivered.toLocaleString()} impressions delivered</span>
                              <span>
                                {formatCents(spentCents)} / {formatCents(c.budgetCents)} ({spendPct}%)
                              </span>
                            </div>
                            <div className="h-1.5 rounded bg-white/5 overflow-hidden">
                              <div
                                className="h-full bg-red-600"
                                style={{ width: `${Math.max(2, spendPct)}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* 7. SUPPORT TICKETS & CONTENT REPORTS */}
            {section === 'tickets' && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    Customer Support Tickets & Content Reports
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    Respond to human support escalations from VIBER AI and resolve user content reports.
                  </p>
                </div>

                {/* Support Tickets Queue */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm font-bold text-white">
                      Support Tickets ({visibleTickets.length})
                    </h2>
                    <div className="flex gap-1 p-1 rounded-lg bg-[#09090c] border border-white/10">
                      <button
                        type="button"
                        onClick={() => setTicketFilter('open')}
                        className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                          ticketFilter === 'open'
                            ? 'bg-red-600 text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        Open / Active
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
                        All ({tickets.length})
                      </button>
                    </div>
                  </div>

                  {visibleTickets.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-6 text-center">
                      No support tickets in this queue.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {visibleTickets.map((ticket) => (
                        <div
                          key={ticket.id}
                          className="p-4 rounded-lg bg-[#09090c] border border-white/10 space-y-3 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-zinc-400">
                                #{ticket.id} · {ticket.category} ·{' '}
                                {ticket.createdByAi ? 'AI Escalated' : 'User Requested'} · Status:{' '}
                                <span className="text-white font-semibold">{ticket.status}</span>
                              </p>
                              <h3 className="text-sm font-semibold text-white mt-1">
                                {ticket.subject}
                              </h3>
                              <p className="text-zinc-400 mt-1">{ticket.description}</p>
                              {ticket.userEmail && (
                                <p className="text-zinc-500 mt-1">Contact: {ticket.userEmail}</p>
                              )}
                            </div>
                            <span className="text-zinc-500">
                              {new Date(ticket.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={
                                ticketReplies[ticket.id] !== undefined
                                  ? ticketReplies[ticket.id]
                                  : ticket.adminReply
                              }
                              onChange={(e) =>
                                setTicketReplies((prev) => ({
                                  ...prev,
                                  [ticket.id]: e.target.value,
                                }))
                              }
                              placeholder="Enter customer response..."
                              className="flex-1 px-3 py-2 rounded-lg bg-[#111115] border border-white/12 text-xs text-white"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateTicket(
                                  ticket.id,
                                  'in_progress',
                                  ticket.adminReply,
                                )
                              }
                              className="px-3 py-2 rounded-lg bg-white/10 text-white font-semibold cursor-pointer whitespace-nowrap"
                            >
                              In Progress
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateTicket(
                                  ticket.id,
                                  'resolved',
                                  ticket.adminReply,
                                )
                              }
                              className="px-3 py-2 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Resolve
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* User Content Reports */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                  <h2 className="text-sm font-bold text-white">
                    Content Reports & Abuse Flags ({data.reports.length})
                  </h2>
                  {data.reports.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4">No content reports filed.</p>
                  ) : (
                    <div className="space-y-3">
                      {data.reports.map((rep) => (
                        <div
                          key={rep.id}
                          className="p-4 rounded-lg bg-[#09090c] border border-white/10 space-y-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-white">
                                {rep.reason}{' '}
                                {rep.mediaTitle
                                  ? `— ${rep.mediaTitle}`
                                  : rep.mediaItemId
                                    ? `(Media #${rep.mediaItemId})`
                                    : ''}
                              </p>
                              <p className="text-zinc-400 mt-0.5">
                                {rep.details || 'No details provided'} · Reporter:{' '}
                                {rep.reporterName || 'User'} · Status:{' '}
                                <span className="text-white capitalize">{rep.status}</span>
                              </p>
                            </div>
                            <span className="text-zinc-500">
                              {new Date(rep.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={
                                reportNotes[rep.id] !== undefined
                                  ? reportNotes[rep.id]
                                  : rep.adminNote
                              }
                              onChange={(e) =>
                                setReportNotes((prev) => ({
                                  ...prev,
                                  [rep.id]: e.target.value,
                                }))
                              }
                              placeholder="Moderation note..."
                              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#111115] border border-white/12 text-xs text-white"
                            />
                            {rep.mediaItemId && (
                              <button
                                type="button"
                                onClick={() =>
                                  void updateMedia(
                                    rep.mediaItemId!,
                                    { moderationStatus: 'rejected' },
                                    'Reported media rejected from public feed.',
                                  )
                                }
                                className="px-3 py-1.5 rounded-lg bg-red-950/70 text-red-200 font-semibold cursor-pointer"
                              >
                                Takedown Media
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void updateReport(rep.id, 'resolved')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                            >
                              Resolve
                            </button>
                            <button
                              type="button"
                              onClick={() => void updateReport(rep.id, 'dismissed')}
                              className="px-3 py-1.5 rounded-lg bg-white/10 text-zinc-200 font-semibold cursor-pointer"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 8. YOUTUBE API & SOCIAL MEDIA INTEGRATIONS */}
            {section === 'integrations' && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    YouTube API & Social Media Integrations
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    Enable or disable distribution destinations, configure official OAuth App Client IDs and channel targets, and run live YouTube Data API v3 verification. Server API secrets remain protected in environment Secrets.
                  </p>
                </div>

                {/* Live YouTube API Test Result Banner */}
                {youtubeTestResult && (
                  <div
                    className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                      youtubeTestResult.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                    }`}
                  >
                    <span>{youtubeTestResult.message}</span>
                    <button
                      type="button"
                      onClick={() => setYoutubeTestResult(null)}
                      className="cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {data.integrations.map((integ) => {
                    const draft = integrationDrafts[integ.platform] || integ;
                    const updateDraft = (patch: Partial<PlatformIntegration>) => {
                      setIntegrationDrafts((prev) => ({
                        ...prev,
                        [integ.platform]: { ...draft, ...patch },
                      }));
                    };

                    return (
                      <div
                        key={integ.platform}
                        className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5">
                            {integ.category === 'youtube' ? (
                              <Youtube className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                            ) : (
                              <ExternalLink className="w-4 h-4 text-red-400 shrink-0 mt-1" />
                            )}
                            <div>
                              <h2 className="text-sm font-bold text-white">
                                {integ.platform}
                              </h2>
                              <p className="text-xs text-zinc-400">
                                {integ.providerName} · Server Secret:{' '}
                                <span
                                  className={
                                    integ.secretConfigured
                                      ? 'text-emerald-400 font-mono'
                                      : 'text-amber-400 font-mono'
                                  }
                                >
                                  {integ.envVarName} (
                                  {integ.secretConfigured ? 'Configured' : 'Not set in Secrets'})
                                </span>
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              updateDraft({ isEnabled: !draft.isEnabled })
                            }
                            className={`px-3 py-1 rounded-md text-[11px] font-semibold border cursor-pointer whitespace-nowrap ${
                              draft.isEnabled
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                : 'bg-zinc-900 border-white/10 text-zinc-400'
                            }`}
                          >
                            {draft.isEnabled ? 'Enabled' : 'Disabled'}
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">
                              Connection Mode
                            </label>
                            <select
                              value={draft.connectionMode}
                              onChange={(e) =>
                                updateDraft({ connectionMode: e.target.value })
                              }
                              className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                            >
                              <option value="oauth_app">Official OAuth App</option>
                              <option value="distributor_api">Authorized Distributor DDEX</option>
                              <option value="api_key">Server API Key</option>
                              <option value="disabled">Disabled</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">
                              Official Channel / Account ID
                            </label>
                            <input
                              type="text"
                              value={draft.channelOrAccountId}
                              onChange={(e) =>
                                updateDraft({ channelOrAccountId: e.target.value })
                              }
                              placeholder={
                                integ.platform === 'YouTube'
                                  ? 'UC... or @YourChannel'
                                  : '@viber_official or Partner ID'
                              }
                              className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">
                              Public OAuth Client ID / App ID
                            </label>
                            <input
                              type="text"
                              value={draft.oauthClientId}
                              onChange={(e) =>
                                updateDraft({ oauthClientId: e.target.value })
                              }
                              placeholder="Public Client ID (secrets stay in env)"
                              className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-zinc-400 mb-1">
                              Webhook / Callback URL
                            </label>
                            <input
                              type="url"
                              value={draft.webhookUrl}
                              onChange={(e) =>
                                updateDraft({ webhookUrl: e.target.value })
                              }
                              placeholder="https://yourdomain.com/api/webhooks/..."
                              className="w-full px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                            />
                          </div>
                        </div>

                        <div className="text-xs">
                          <label className="block text-[11px] text-zinc-400 mb-1">
                            API Scopes & Admin Notes
                          </label>
                          <input
                            type="text"
                            value={draft.scopes}
                            onChange={(e) => updateDraft({ scopes: e.target.value })}
                            placeholder="OAuth scopes"
                            className="w-full px-3 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-[11px] text-zinc-300 font-mono mb-2"
                          />
                          <input
                            type="text"
                            value={draft.notes}
                            onChange={(e) => updateDraft({ notes: e.target.value })}
                            placeholder="Internal notes for release managers"
                            className="w-full px-3 py-1.5 rounded-lg bg-[#09090c] border border-white/12 text-xs text-zinc-300"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-zinc-500">
                            Test Status: {integ.lastTestStatus}
                          </span>
                          <div className="flex items-center gap-2">
                            {integ.platform === 'YouTube' && (
                              <button
                                type="button"
                                disabled={testingYoutube}
                                onClick={() => void handleTestYouTubeApi()}
                                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                              >
                                {testingYoutube ? 'Testing...' : 'Test YouTube API'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={savingIntegration === integ.platform}
                              onClick={() => void handleSaveIntegration(integ.platform)}
                              className="px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                            >
                              {savingIntegration === integ.platform
                                ? 'Saving...'
                                : 'Save Integration'}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 9. WEBSITE SETTINGS */}
            {section === 'settings' && (
              <form
                onSubmit={handleSaveWebsiteSettings}
                className="space-y-6"
              >
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    Website Settings & Platform Controls
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    Manage branding, homepage hero copy, global announcements, maintenance mode, registration policies, and monetization thresholds without editing code.
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Branding & Homepage CMS */}
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                    <h2 className="text-sm font-bold text-white">
                      Branding & Homepage Content
                    </h2>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Platform Brand Name
                      </label>
                      <input
                        type="text"
                        required
                        value={siteForm.site_name}
                        onChange={(e) =>
                          setSiteForm((f) => ({ ...f, site_name: e.target.value }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Homepage Hero Headline
                      </label>
                      <input
                        type="text"
                        required
                        value={siteForm.site_tagline}
                        onChange={(e) =>
                          setSiteForm((f) => ({ ...f, site_tagline: e.target.value }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Homepage Hero Description
                      </label>
                      <textarea
                        rows={3}
                        value={siteForm.site_description}
                        onChange={(e) =>
                          setSiteForm((f) => ({ ...f, site_description: e.target.value }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Primary CTA Label
                        </label>
                        <input
                          type="text"
                          value={siteForm.hero_cta_primary}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              hero_cta_primary: e.target.value,
                            }))
                          }
                          className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Secondary CTA Label
                        </label>
                        <input
                          type="text"
                          value={siteForm.hero_cta_secondary}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              hero_cta_secondary: e.target.value,
                            }))
                          }
                          className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Global Top Announcement Banner (leave empty to hide)
                      </label>
                      <input
                        type="text"
                        value={siteForm.featured_announcement}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            featured_announcement: e.target.value,
                          }))
                        }
                        placeholder="e.g. New lossless WAV distribution is now live!"
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Public Support Email
                      </label>
                      <input
                        type="email"
                        value={siteForm.support_email}
                        onChange={(e) =>
                          setSiteForm((f) => ({ ...f, support_email: e.target.value }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      />
                    </div>
                  </div>

                  {/* Governance, Moderation & Payout Rules */}
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                    <h2 className="text-sm font-bold text-white">
                      Access, Moderation & Monetization Policies
                    </h2>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Website Maintenance Mode
                      </label>
                      <select
                        value={siteForm.maintenance_mode}
                        onChange={(e) =>
                          setSiteForm((f) => ({ ...f, maintenance_mode: e.target.value }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      >
                        <option value="false">Live (Publicly Accessible)</option>
                        <option value="true">Maintenance Mode (Admins Only)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        New Account Registrations
                      </label>
                      <select
                        value={siteForm.allow_new_registrations}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            allow_new_registrations: e.target.value,
                          }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      >
                        <option value="true">Open (Allow New Signups)</option>
                        <option value="false">Closed (Existing Accounts Only)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Creator Media & Music Uploads
                      </label>
                      <select
                        value={siteForm.allow_public_uploads}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            allow_public_uploads: e.target.value,
                          }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      >
                        <option value="true">Enabled for Signed-In Creators</option>
                        <option value="false">Paused (Admins Only)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1">
                        Pre-Publish Content Moderation
                      </label>
                      <select
                        value={siteForm.require_content_approval}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            require_content_approval: e.target.value,
                          }))
                        }
                        className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                      >
                        <option value="false">Instant Publish (Post-Moderation)</option>
                        <option value="true">Require Admin Approval Before Public</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Creator Ad Revenue Share (%)
                        </label>
                        <input
                          type="number"
                          min={10}
                          max={90}
                          value={siteForm.creator_rev_share_pct}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              creator_rev_share_pct: e.target.value,
                            }))
                          }
                          className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Minimum Payout (USD)
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={siteForm.min_withdrawal_dollars}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              min_withdrawal_dollars: e.target.value,
                            }))
                          }
                          className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Min Monetization Subs
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={siteForm.min_monetization_subs}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              min_monetization_subs: e.target.value,
                            }))
                          }
                          className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white font-mono tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Boost Under-Delivery Policy
                        </label>
                        <select
                          value={siteForm.boost_underdelivery_policy}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              boost_underdelivery_policy: e.target.value,
                            }))
                          }
                          className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                        >
                          <option value="ad_credit">Issue Ad Credit</option>
                          <option value="extend">Auto-Extend Duration</option>
                          <option value="refund">Manual Refund Review</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-zinc-300 mb-1">
                          Paid Boost Activation
                        </label>
                        <select
                          value={siteForm.boost_auto_approve}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              boost_auto_approve: e.target.value,
                            }))
                          }
                          className="w-full px-3.5 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                        >
                          <option value="false">Require Admin Approval</option>
                          <option value="true">Activate Immediately on Verified Payment</option>
                        </select>
                      </div>
                    </div>

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                      >
                        {savingSettings ? 'Saving Website Settings...' : 'Save All Website Settings'}
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            )}

            {/* 11. RECORDS & STORAGE */}
            {section === 'records' && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    Firebase Cloud, Audit Records & Storage
                  </h1>
                  <p className="text-xs text-zinc-400 mt-1">
                    Inspect Firebase Authentication, Cloud Firestore sync, uploaded files, and administrator action history.
                  </p>
                </div>

                {/* Firebase Cloud Integration & Sync Card */}
                <div className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-white">
                        Firebase Cloud Integration ({firebaseConfig.projectId})
                      </h2>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Firestore DB: <span className="font-mono text-zinc-300">{firebaseConfig.firestoreDatabaseId}</span> · Bucket:{' '}
                        <span className="font-mono text-zinc-300">{firebaseConfig.storageBucket}</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                          connectionStatus === 'connected'
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        Firestore: {connectionStatus}
                      </span>
                      <span className="px-2.5 py-1 rounded-md text-[11px] font-semibold border bg-white/5 border-white/10 text-zinc-300">
                        Firebase Auth: {firebaseUser?.email || 'Local Session Only'}
                      </span>
                    </div>
                  </div>

                  {connectionError && (
                    <p className="text-xs text-amber-300">{connectionError}</p>
                  )}
                  {firebaseSyncSummary && (
                    <p className="text-xs text-emerald-300">{firebaseSyncSummary}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void recheckConnection()}
                      className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                    >
                      Test Firestore Connection
                    </button>
                    <button
                      type="button"
                      disabled={syncingFirebase}
                      onClick={() => void handleBulkSyncToFirebase()}
                      className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                    >
                      {syncingFirebase
                        ? 'Syncing Records to Firestore...'
                        : 'Sync Existing Users, Media & Settings to Firestore'}
                    </button>
                  </div>
                </div>

                {/* Storage Metrics */}
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  {[
                    {
                      label: 'Total Stored Files',
                      value: String(data.storageSummary?.totalFiles ?? 0),
                    },
                    {
                      label: 'Local Disk Usage',
                      value: `${(((data.storageSummary?.totalBytes ?? 0) / (1024 * 1024)) || 0).toFixed(2)} MB`,
                    },
                    {
                      label: 'Video Files',
                      value: String(data.storageSummary?.videoFiles ?? 0),
                    },
                    {
                      label: 'Audio Files',
                      value: String(data.storageSummary?.audioFiles ?? 0),
                    },
                    {
                      label: 'Image / Thumbnails',
                      value: String(data.storageSummary?.imageFiles ?? 0),
                    },
                  ].map((m) => (
                    <div
                      key={m.label}
                      className="rounded-xl bg-[#111115] border border-white/10 p-4"
                    >
                      <p className="text-[11px] text-zinc-400">{m.label}</p>
                      <p className="text-lg font-bold text-white mt-1 tabular-nums">{m.value}</p>
                    </div>
                  ))}
                </div>

                {/* Uploaded Files Table */}
                <div className="rounded-xl bg-[#111115] border border-white/10 overflow-hidden">
                  <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <HardDrive className="w-4 h-4 text-red-500" />
                      <h2 className="text-sm font-bold text-white">
                        Local Uploaded Assets ({data.uploadedAssets?.length ?? 0})
                      </h2>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/5 text-zinc-400 uppercase text-[10px]">
                        <tr>
                          <th className="px-4 py-3">File</th>
                          <th className="px-4 py-3">Folder</th>
                          <th className="px-4 py-3">Purpose</th>
                          <th className="px-4 py-3">Size</th>
                          <th className="px-4 py-3">Uploader</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {(data.uploadedAssets || []).length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                              No uploaded files recorded yet.
                            </td>
                          </tr>
                        ) : (
                          (data.uploadedAssets || []).map((asset) => (
                            <tr key={asset.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-3">
                                <p className="font-medium text-white truncate max-w-[220px]">
                                  {asset.originalName || asset.filename}
                                </p>
                                <p className="text-[10px] text-zinc-500 font-mono truncate max-w-[220px]">
                                  {asset.url}
                                </p>
                              </td>
                              <td className="px-4 py-3 font-mono text-zinc-300">
                                {asset.folder}
                              </td>
                              <td className="px-4 py-3 text-zinc-300">{asset.purpose}</td>
                              <td className="px-4 py-3 font-mono text-zinc-300 tabular-nums">
                                {(asset.sizeBytes / 1024).toFixed(1)} KB
                              </td>
                              <td className="px-4 py-3 text-zinc-400">
                                {asset.uploaderName || asset.uploaderEmail || 'System'}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <a
                                    href={asset.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-zinc-200 inline-flex items-center gap-1"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    Open
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteAsset(asset.id)}
                                    className="px-2.5 py-1 rounded bg-red-600/20 hover:bg-red-600/35 text-red-300 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Admin Audit Logs Table */}
                <div className="rounded-xl bg-[#111115] border border-white/10 overflow-hidden">
                  <div className="px-5 py-4 border-b border-white/10 flex items-center gap-2">
                    <Database className="w-4 h-4 text-emerald-400" />
                    <h2 className="text-sm font-bold text-white">
                      Administrator Audit Trail ({data.auditLogs?.length ?? 0})
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/5 text-zinc-400 uppercase text-[10px]">
                        <tr>
                          <th className="px-4 py-3">Timestamp</th>
                          <th className="px-4 py-3">Administrator</th>
                          <th className="px-4 py-3">Action</th>
                          <th className="px-4 py-3">Target</th>
                          <th className="px-4 py-3">Summary</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {(data.auditLogs || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                              No administrative actions logged yet.
                            </td>
                          </tr>
                        ) : (
                          (data.auditLogs || []).map((log) => (
                            <tr key={log.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-3 text-zinc-400 whitespace-nowrap font-mono">
                                {new Date(log.createdAt).toLocaleString()}
                              </td>
                              <td className="px-4 py-3 text-zinc-200">
                                {log.adminName || log.adminEmail || `Admin #${log.adminUserId}`}
                              </td>
                              <td className="px-4 py-3 font-mono text-amber-300">
                                {log.action}
                              </td>
                              <td className="px-4 py-3 text-zinc-400">
                                {log.targetType}
                                {log.targetId ? ` #${log.targetId}` : ''}
                              </td>
                              <td className="px-4 py-3 text-zinc-300">{log.summary}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
