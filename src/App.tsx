import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Compass,
  Disc3,
  Film,
  Flame,
  Globe,
  Home,
  Menu,
  MessageSquare,
  Music,
  Play,
  Radio,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Tv,
  Upload,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import { authFetch, optionalAuthFetch } from './lib/api-client';
import type { MediaItem, NavRoute, SiteConfig, UserProfile } from './types/viber';
import { MediaCard } from './components/MediaCard';
import { AuthModal } from './components/AuthModal';
import { BottomMusicPlayer } from './components/BottomMusicPlayer';
import { WatchView } from './components/WatchView';
import { ShortsView } from './components/ShortsView';
import { UploadView } from './components/UploadView';
import { DistributeView } from './components/DistributeView';
import { StudioAndAnalyticsView } from './components/StudioAndAnalyticsView';
import { ChannelAndLibraryView } from './components/ChannelAndLibraryView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { LiveStreamView } from './components/LiveStreamView';
import { MessagesView } from './components/MessagesView';
import {
  NotificationsView,
  SettingsView,
} from './components/SettingsAndNotificationsView';
import { ViberAiWidget } from './components/ViberAiWidget';

interface NavItem {
  id: NavRoute;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  section: 'discover' | 'create' | 'manage';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Home', icon: Home, section: 'discover' },
  { id: 'explore', label: 'Explore', icon: Compass, section: 'discover' },
  { id: 'trending', label: 'Trending', icon: Flame, section: 'discover' },
  { id: 'live', label: 'Live', icon: Radio, section: 'discover' },
  { id: 'music', label: 'Music', icon: Music, section: 'discover' },
  { id: 'videos', label: 'Videos', icon: Film, section: 'discover' },
  { id: 'shorts', label: 'Shorts', icon: Smartphone, section: 'discover' },
  { id: 'upload', label: 'Upload', icon: Upload, section: 'create' },
  { id: 'distribute', label: 'Distribute Music', icon: Globe, section: 'create' },
  { id: 'channel', label: 'My Channel', icon: Tv, section: 'create' },
  { id: 'subscriptions', label: 'Subscriptions', icon: Users, section: 'create' },
  { id: 'messages', label: 'Messages', icon: MessageSquare, section: 'manage' },
  { id: 'notifications', label: 'Notifications', icon: Bell, section: 'manage' },
  { id: 'studio', label: 'Creator Studio', icon: Disc3, section: 'manage' },
  { id: 'analytics', label: 'Analytics', icon: BarChart3, section: 'manage' },
  { id: 'settings', label: 'Settings', icon: Settings, section: 'manage' },
  { id: 'admin', label: 'Admin Dashboard', icon: ShieldCheck, section: 'manage' },
];

const CATEGORIES = [
  'All',
  'Studio Sessions',
  'Live Performances',
  'Production',
  'Electronic',
  'Ambient Soul',
  'Hip-Hop / Beats',
];

function getInitialRoute(): NavRoute {
  if (typeof window !== 'undefined') {
    const path = window.location.pathname.toLowerCase();
    if (path === '/admin' || path.startsWith('/admin/')) {
      return 'admin';
    }
    const params = new URLSearchParams(window.location.search);
    const watchParam = Number(params.get('watch'));
    if (Number.isInteger(watchParam) && watchParam > 0) {
      return 'watch';
    }
  }
  return 'home';
}

export default function App() {
  const [route, setRoute] = useState<NavRoute>(getInitialRoute);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [authModalError, setAuthModalError] = useState(() => {
    if (typeof window === 'undefined') return '';
    const path = window.location.pathname.toLowerCase();
    if (path === '/admin' || path.startsWith('/admin/')) return '';
    return new URLSearchParams(window.location.search).get('google_auth_error') || '';
  });
  const [authModalOpen, setAuthModalOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    if (path === '/admin' || path.startsWith('/admin/')) return false;
    return new URLSearchParams(window.location.search).has('google_auth_error');
  });

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [siteConfig, setSiteConfig] = useState<SiteConfig | null>(null);
  const [mediaFeed, setMediaFeed] = useState<MediaItem[]>([]);
  const [promotedFeed, setPromotedFeed] = useState<MediaItem[]>([]);
  const [subsFeed, setSubsFeed] = useState<{
    channels: { id: number; displayName: string; avatarUrl: string; username: string }[];
    items: MediaItem[];
  }>({ channels: [], items: [] });
  const [creators, setCreators] = useState<
    { id: number; displayName: string; username: string; avatarUrl: string; accountType: string }[]
  >([]);
  const [loadingFeed, setLoadingFeed] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  const [watchMediaId, setWatchMediaId] = useState<number | null>(() => {
    if (typeof window !== 'undefined') {
      const p = Number(new URLSearchParams(window.location.search).get('watch'));
      return Number.isInteger(p) && p > 0 ? p : null;
    }
    return null;
  });
  const [watchBoostCampaignId, setWatchBoostCampaignId] = useState<number | undefined>(
    undefined,
  );
  const [activeLiveStreamId, setActiveLiveStreamId] = useState<number | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<number | null>(null);
  const [activeMessagePartnerId, setActiveMessagePartnerId] = useState<number | null>(null);

  // Persistent Bottom Music Player state
  const [playerTrack, setPlayerTrack] = useState<MediaItem | null>(null);
  const [playerPlaying, setPlayerPlaying] = useState(false);

  const fetchSiteConfig = async () => {
    try {
      const res = await fetch('/api/site-config');
      if (res.ok) {
        const data = (await res.json()) as { config?: SiteConfig };
        if (data.config) {
          setSiteConfig(data.config);
          document.title = `${data.config.siteName} — Music, Video & Distribution`;
        }
      }
    } catch {
      // Fallback to defaults if config fetch fails momentarily
    }
  };

  const fetchCurrentUser = async () => {
    try {
      const res = await optionalAuthFetch('/api/auth/me');
      if (res.ok) {
        const data = await res.json();
        setCurrentUser(data.user || null);
      } else {
        setCurrentUser(null);
      }
    } catch {
      setCurrentUser(null);
    }
  };

  useEffect(() => {
    void fetchCurrentUser();
  }, []);

  const loadFeed = async (
    activeRoute = route,
    q = searchQuery,
    cat = selectedCategory,
  ) => {
    setLoadingFeed(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (cat !== 'All') params.set('category', cat);
      if (activeRoute === 'trending') params.set('sort', 'trending');
      if (activeRoute === 'music') params.set('type', 'music');
      if (activeRoute === 'videos') params.set('type', 'video');
      if (activeRoute === 'shorts') params.set('type', 'short');

      const [feedRes, creatorsRes, promotedRes] = await Promise.all([
        optionalAuthFetch(`/api/media?${params.toString()}`),
        fetch('/api/creators'),
        activeRoute === 'home' || activeRoute === 'explore'
          ? optionalAuthFetch('/api/boost/promoted')
          : Promise.resolve(null),
      ]);

      if (feedRes.ok) {
        const data = await feedRes.json();
        setMediaFeed(data.items || []);
      }
      if (creatorsRes.ok) {
        const cData = await creatorsRes.json();
        setCreators(cData.creators || []);
      }
      if (promotedRes && promotedRes.ok) {
        const pData = (await promotedRes.json()) as {
          promoted?: Array<MediaItem & { campaignId: number }>;
        };
        setPromotedFeed(
          (pData.promoted || []).map((row) => ({
            ...row,
            boostCampaignId: row.campaignId,
          })),
        );
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  useEffect(() => {
    if (
      route === 'home' ||
      route === 'explore' ||
      route === 'trending' ||
      route === 'music' ||
      route === 'videos' ||
      route === 'shorts'
    ) {
      loadFeed(route, searchQuery, selectedCategory);
    }
    if (route === 'subscriptions' && currentUser) {
      authFetch('/api/subscriptions/feed')
        .then((r) => r.json())
        .then((d) => setSubsFeed({ channels: d.channels || [], items: d.items || [] }))
        .catch(() => {});
    }
  }, [route, selectedCategory, currentUser?.id]);

  useEffect(() => {
    void fetchSiteConfig();
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const path = window.location.pathname.toLowerCase();
      if (params.has('google_auth_error') && path !== '/admin' && !path.startsWith('/admin/')) {
        params.delete('google_auth_error');
        const nextSearch = params.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      }
    }
    const handlePopState = () => {
      const path = window.location.pathname.toLowerCase();
      if (path === '/admin' || path.startsWith('/admin/')) {
        setRoute('admin');
      } else {
        const params = new URLSearchParams(window.location.search);
        const watchParam = Number(params.get('watch'));
        if (Number.isInteger(watchParam) && watchParam > 0) {
          setWatchMediaId(watchParam);
          setRoute('watch');
        } else {
          setRoute((prev) => (prev === 'admin' || prev === 'watch' ? 'home' : prev));
        }
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = (nextRoute: NavRoute) => {
    setSidebarOpen(false);
    if (nextRoute === 'channel') {
      setActiveChannelId(null);
    }
    if (nextRoute === 'live') {
      setActiveLiveStreamId(null);
    }
    setRoute(nextRoute);
    if (nextRoute === 'admin') {
      if (window.location.pathname !== '/admin') {
        window.history.pushState(null, '', '/admin');
      }
    } else if (window.location.pathname !== '/' || window.location.search) {
      window.history.pushState(null, '', '/');
    }
  };

  const handleOpenWatch = (item: MediaItem) => {
    if (item.boostCampaignId) {
      void optionalAuthFetch(`/api/boost/campaigns/${item.boostCampaignId}/track`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'impression' }),
      });
    }
    setWatchMediaId(item.id);
    setWatchBoostCampaignId(item.boostCampaignId);
    setRoute('watch');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenNotificationLink = (linkRoute: string) => {
    if (linkRoute.startsWith('live:')) {
      const streamId = Number(linkRoute.slice(5));
      if (Number.isInteger(streamId) && streamId > 0) {
        setActiveLiveStreamId(streamId);
        setRoute('live');
        return;
      }
    }
    if (linkRoute.startsWith('watch:')) {
      const targetMediaId = Number(linkRoute.slice(6));
      if (Number.isInteger(targetMediaId) && targetMediaId > 0) {
        setWatchMediaId(targetMediaId);
        setWatchBoostCampaignId(undefined);
        setRoute('watch');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }
    if (
      linkRoute === 'studio' ||
      linkRoute === 'channel' ||
      linkRoute === 'notifications' ||
      linkRoute === 'messages' ||
      linkRoute === 'distribute'
    ) {
      navigate(linkRoute as NavRoute);
    }
  };

  const handleOpenChannel = (creatorId: number) => {
    setActiveChannelId(creatorId);
    setRoute('channel');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenMessagesWith = (creatorId: number) => {
    setActiveMessagePartnerId(creatorId);
    setRoute('messages');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePlayAudio = (item: MediaItem) => {
    setPlayerTrack(item);
    setPlayerPlaying(true);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (route === 'watch' || route === 'studio' || route === 'admin') {
      setRoute('explore');
    }
    loadFeed(
      route === 'watch' ? 'explore' : route,
      searchQuery,
      selectedCategory,
    );
  };

  const musicQueue = mediaFeed.filter((m) => m.mediaType === 'music' || m.audioUrl);

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => item.id !== 'admin' || currentUser?.role === 'admin',
  );

  const siteName = siteConfig?.siteName || 'VIBER';
  const isMaintenanceBlocked =
    Boolean(siteConfig?.maintenanceMode) &&
    currentUser?.role !== 'admin' &&
    route !== 'admin';

  if (route === 'admin') {
    return (
      <div className="min-h-screen bg-[#070709] text-zinc-100">
        <AdminDashboardView
          currentUser={currentUser}
          siteName={siteName}
          onRequireAuth={() => setAuthModalOpen(true)}
          onAuthUpdated={fetchCurrentUser}
          onExitAdmin={() => navigate('home')}
          onSiteConfigUpdated={fetchSiteConfig}
        />
        <AuthModal
          isOpen={authModalOpen}
          allowRegistrations={siteConfig?.allowNewRegistrations ?? true}
          initialError={authModalError}
          onClose={() => {
            setAuthModalOpen(false);
            setAuthModalError('');
          }}
          onSuccess={() => {
            setAuthModalError('');
            void fetchCurrentUser();
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070709] text-zinc-100 flex flex-col">
      {siteConfig?.featuredAnnouncement && (
        <div className="bg-red-600 text-white text-xs font-medium text-center px-4 py-2">
          {siteConfig.featuredAnnouncement}
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-16 bg-[#070709]/95 backdrop-blur-md border-b border-white/10 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            aria-label="Toggle sidebar menu"
            className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/5 lg:hidden cursor-pointer"
          >
            {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2.5 text-left cursor-pointer shrink-0"
          >
            <span className="w-8 h-8 rounded-lg bg-red-600 flex items-center justify-center text-white font-display font-extrabold text-base tracking-tighter">
              {siteName.slice(0, 1).toUpperCase()}
            </span>
            <span className="text-lg sm:text-xl font-display font-extrabold tracking-tight text-white whitespace-nowrap">
              {siteName}
            </span>
          </button>
        </div>

        {/* Search */}
        <form
          onSubmit={handleSearchSubmit}
          className="flex-1 min-w-0 max-w-xl flex items-center"
        >
          <div className="relative w-full">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search artists, tracks, videos, or genres..."
              className="w-full pl-10 pr-4 py-2 rounded-lg bg-[#111115] border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-500"
            />
          </div>
        </form>

        {/* Primary Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          {currentUser ? (
            <button
              type="button"
              onClick={() => navigate('channel')}
              className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#111115] border border-white/12 hover:border-white/25 transition-colors cursor-pointer"
            >
              {currentUser.avatarUrl ? (
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.displayName}
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full object-cover"
                />
              ) : (
                <UserCircle2 className="w-5 h-5 text-zinc-300" />
              )}
              <span className="hidden sm:inline text-xs font-semibold text-white max-w-[120px] truncate">
                {currentUser.displayName}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 top-16 z-10 bg-black/60 lg:hidden"
            aria-hidden="true"
          />
        )}
        {/* Sidebar Navigation */}
        <aside
          className={`fixed lg:sticky top-16 left-0 z-20 h-[calc(100vh-4rem)] w-60 bg-[#09090c] border-r border-white/10 overflow-y-auto px-3 py-4 transition-transform lg:translate-x-0 shrink-0 ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {(['discover', 'create', 'manage'] as const).map((section) => {
            const group = visibleNavItems.filter((i) => i.section === section);
            if (group.length === 0) return null;
            return (
              <div key={section} className="mb-5">
                <p className="px-3 mb-1.5 text-[11px] font-medium text-zinc-500 capitalize">
                  {section === 'discover'
                    ? 'Discover'
                    : section === 'create'
                      ? 'Studio & Distribution'
                      : 'Account'}
                </p>
                <nav className="space-y-0.5">
                  {group.map((item) => {
                    const Icon = item.icon;
                    const active = route === item.id;
                    const unreadCount =
                      item.id === 'notifications'
                        ? (currentUser?.unreadNotifications ?? 0)
                        : item.id === 'messages'
                          ? (currentUser?.unreadMessages ?? 0)
                          : 0;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(item.id)}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-red-600 text-white'
                            : 'text-zinc-300 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {unreadCount > 0 && (
                          <span className="text-[11px] font-mono tabular-nums text-red-300">
                            {unreadCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </nav>
              </div>
            );
          })}
        </aside>

        {/* Main Viewport */}
        <main className={`flex-1 min-w-0 px-4 md:px-8 py-6 ${playerTrack ? 'pb-28' : 'pb-12'}`}>
          {isMaintenanceBlocked ? (
            <div className="max-w-xl mx-auto my-16 rounded-xl bg-[#111115] border border-white/10 p-10 text-center space-y-4">
              <ShieldCheck className="w-10 h-10 text-red-500 mx-auto" />
              <h1 className="text-2xl font-bold text-white">
                {siteName} Scheduled Maintenance
              </h1>
              <p className="text-sm text-zinc-400">
                The platform is temporarily in maintenance mode while administrators complete updates. Please check back shortly.
              </p>
              {!currentUser && (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="px-5 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
                >
                  Administrator Sign In
                </button>
              )}
            </div>
          ) : (
          <div className="max-w-[1360px] mx-auto">
            {route === 'home' && (
              <div className="space-y-8">
                {/* Editorial Hero Banner */}
                <section className="relative rounded-2xl overflow-hidden bg-[#111115] border border-white/10 min-h-[290px] flex items-end">
                  <img
                    src="/src/assets/images/hero_studio_stage_1797005893395.jpg"
                    alt="VIBER Recording Studio & Live Stage"
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/65 to-black/30" />
                  <div className="relative z-10 p-6 md:p-10 max-w-2xl space-y-4">
                    <h1 className="text-3xl md:text-4xl font-extrabold text-white tracking-tight text-balance">
                      {siteConfig?.siteTagline ||
                        'Stream Music, Publish HD Video, and Distribute Worldwide.'}
                    </h1>
                    <p className="text-sm md:text-base text-zinc-300 leading-relaxed">
                      {siteConfig?.siteDescription ||
                        'Built for independent artists, producers, and video creators—combining studio-grade streaming, vertical Shorts, and transparent multi-platform music distribution.'}
                    </p>
                    <div className="flex flex-wrap gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => navigate('upload')}
                        className="px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                      >
                        {siteConfig?.heroCtaPrimary || 'Upload Video or Track'}
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('distribute')}
                        className="px-5 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                      >
                        {siteConfig?.heroCtaSecondary || 'Distribute Music'}
                      </button>
                    </div>
                  </div>
                </section>

                {/* Category Filter Tabs */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCategory === cat
                          ? 'bg-white text-black'
                          : 'bg-[#111115] border border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                {/* VIBER BOOST Promoted Spotlight */}
                {promotedFeed.length > 0 && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-lg font-bold text-white">
                        VIBER BOOST Spotlight
                      </h2>
                      <span className="text-xs text-zinc-400">
                        Promoted creator videos
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {promotedFeed.slice(0, 4).map((item) => (
                        <MediaCard
                          key={`boost-${item.boostCampaignId}-${item.id}`}
                          item={item}
                          onOpenWatch={handleOpenWatch}
                          onPlayAudio={handlePlayAudio}
                          onOpenChannel={handleOpenChannel}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {/* Featured Grid */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-white">Featured Streams & Releases</h2>
                    <button
                      type="button"
                      onClick={() => navigate('trending')}
                      className="text-xs font-medium text-red-400 hover:underline cursor-pointer"
                    >
                      View Trending
                    </button>
                  </div>
                  {loadingFeed ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {[1, 2, 3, 4].map((n) => (
                        <div key={n} className="aspect-video rounded-xl bg-[#111115] animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                      {mediaFeed.map((item) => (
                        <MediaCard
                          key={item.id}
                          item={item}
                          onOpenWatch={handleOpenWatch}
                          onPlayAudio={handlePlayAudio}
                          onOpenChannel={handleOpenChannel}
                        />
                      ))}
                      {mediaFeed.length === 0 && (
                        <div className="col-span-full rounded-xl bg-[#111115] border border-white/10 p-10 text-center space-y-4">
                          <div className="w-12 h-12 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto">
                            <Film className="w-6 h-6 text-red-500" />
                          </div>
                          <div className="space-y-1 max-w-md mx-auto">
                            <p className="text-base font-semibold text-white">
                              {searchQuery || selectedCategory !== 'All'
                                ? 'No matching videos or tracks found'
                                : 'Your VIBER feed is ready for real uploads'}
                            </p>
                            <p className="text-xs text-zinc-400">
                              {searchQuery || selectedCategory !== 'All'
                                ? 'Try clearing your search query or switching back to all categories.'
                                : 'Upload your first video, music track, or Short, or start a live broadcast to populate the platform.'}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2.5">
                            {searchQuery || selectedCategory !== 'All' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setSelectedCategory('All');
                                  void loadFeed('home', '', 'All');
                                }}
                                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                              >
                                Reset Filters
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => navigate('upload')}
                                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                                >
                                  Upload Video or Track
                                </button>
                                <button
                                  type="button"
                                  onClick={() => navigate('live')}
                                  className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white cursor-pointer"
                                >
                                  Go Live Now
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Featured Artists & Creators */}
                <section className="space-y-4 pt-2 border-t border-white/10">
                  <h2 className="text-lg font-bold text-white">Artists & Creators on VIBER</h2>
                  {creators.length === 0 ? (
                    <div className="rounded-xl bg-[#111115] border border-white/10 p-6 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-white">
                          No creator channels registered yet
                        </p>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Sign in and customize your channel profile in Settings to appear here.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          currentUser ? navigate('settings') : setAuthModalOpen(true)
                        }
                        className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                      >
                        {currentUser ? 'Customize Profile' : 'Sign In'}
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {creators.slice(0, 6).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleOpenChannel(c.id)}
                          className="flex items-center gap-3.5 p-4 rounded-xl bg-[#111115] border border-white/10 hover:border-white/25 text-left transition-colors cursor-pointer"
                        >
                          {c.avatarUrl ? (
                            <img
                              src={c.avatarUrl}
                              alt={c.displayName}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-full object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                              <UserCircle2 className="w-6 h-6 text-zinc-400" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">
                              {c.displayName}
                            </p>
                            <p className="text-xs text-zinc-400 truncate capitalize">
                              @{c.username} · {c.accountType}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {(route === 'explore' ||
              route === 'trending' ||
              route === 'music' ||
              route === 'videos') && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-bold text-white capitalize tracking-tight">
                      {route === 'explore'
                        ? 'Explore VIBER'
                        : route === 'trending'
                          ? 'Trending Now'
                          : route === 'music'
                            ? 'Music Catalog'
                            : 'Videos'}
                    </h1>
                    <p className="text-sm text-zinc-400 mt-1">
                      {searchQuery
                        ? `Showing results for "${searchQuery}"`
                        : 'Stream verified audio masters and creator video releases.'}
                    </p>
                  </div>

                  {route === 'music' && musicQueue.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handlePlayAudio(musicQueue[0])}
                      className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white flex items-center gap-2 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Play All Music</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                  {mediaFeed.map((item) => (
                    <MediaCard
                      key={item.id}
                      item={item}
                      onOpenWatch={handleOpenWatch}
                      onPlayAudio={handlePlayAudio}
                      onOpenChannel={handleOpenChannel}
                    />
                  ))}
                  {!loadingFeed && mediaFeed.length === 0 && (
                    <div className="col-span-full rounded-xl bg-[#111115] border border-white/10 p-10 text-center space-y-3">
                      <p className="text-base font-semibold text-white">
                        {searchQuery
                          ? `No results found for "${searchQuery}"`
                          : route === 'music'
                            ? 'No music tracks uploaded yet'
                            : route === 'videos'
                              ? 'No videos uploaded yet'
                              : 'No published content yet'}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {searchQuery
                          ? 'Try a different keyword or clear the search filter.'
                          : 'Publish real tracks or videos from Upload to feature them here.'}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                        {searchQuery ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSearchQuery('');
                              void loadFeed(route, '', selectedCategory);
                            }}
                            className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                          >
                            Clear Search
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => navigate('upload')}
                            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer"
                          >
                            Upload Now
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {route === 'live' && (
              <LiveStreamView
                key={`live-${activeLiveStreamId || 'hub'}`}
                currentUser={currentUser}
                initialMode="hub"
                initialStreamId={activeLiveStreamId}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenChannel={handleOpenChannel}
                onOpenWatch={handleOpenWatch}
              />
            )}

            {route === 'shorts' && (
              <ShortsView
                items={mediaFeed.filter((m) => m.mediaType === 'short')}
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenWatch={handleOpenWatch}
                onOpenChannel={handleOpenChannel}
              />
            )}

            {route === 'watch' && watchMediaId && (
              <WatchView
                mediaId={watchMediaId}
                boostCampaignId={watchBoostCampaignId}
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenWatch={handleOpenWatch}
                onOpenChannel={handleOpenChannel}
                onPlayAudio={handlePlayAudio}
              />
            )}

            {route === 'upload' && (
              <UploadView
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
                onPublished={(item) => handleOpenWatch(item)}
              />
            )}

            {route === 'distribute' && (
              <DistributeView
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}

            {route === 'channel' && (
              <ChannelAndLibraryView
                channelId={activeChannelId}
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenWatch={handleOpenWatch}
                onPlayAudio={handlePlayAudio}
                onOpenChannel={handleOpenChannel}
                onMessageCreator={handleOpenMessagesWith}
                onNavigateSettings={() => navigate('settings')}
              />
            )}

            {route === 'messages' && (
              <MessagesView
                currentUser={currentUser}
                initialPartnerId={activeMessagePartnerId}
                onRequireAuth={() => setAuthModalOpen(true)}
                onUnreadChanged={() => void fetchCurrentUser()}
                onOpenChannel={handleOpenChannel}
              />
            )}

            {route === 'subscriptions' && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-2xl font-bold text-white tracking-tight">
                    Subscriptions
                  </h1>
                  <p className="text-sm text-zinc-400 mt-1">
                    Latest releases from artists and creators you follow.
                  </p>
                </div>
                {!currentUser ? (
                  <div className="rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
                    <p className="text-sm text-zinc-300 mb-4">
                      Sign in to see uploads from your subscribed channels.
                    </p>
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="px-5 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
                    >
                      Sign In
                    </button>
                  </div>
                ) : (
                  <>
                    {subsFeed.channels.length > 0 && (
                      <div className="flex items-center gap-4 overflow-x-auto pb-2">
                        {subsFeed.channels.map((ch) => (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => handleOpenChannel(ch.id)}
                            className="flex flex-col items-center gap-1.5 shrink-0 w-20 cursor-pointer"
                          >
                            {ch.avatarUrl ? (
                              <img
                                src={ch.avatarUrl}
                                alt={ch.displayName}
                                referrerPolicy="no-referrer"
                                className="w-12 h-12 rounded-full object-cover border border-white/15"
                              />
                            ) : (
                              <div className="w-12 h-12 rounded-full bg-white/5 border border-white/15 flex items-center justify-center">
                                <UserCircle2 className="w-6 h-6 text-zinc-400" />
                              </div>
                            )}
                            <span className="text-[11px] text-zinc-300 truncate w-full text-center">
                              {ch.displayName}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                      {subsFeed.items.map((item) => (
                        <MediaCard
                          key={item.id}
                          item={item}
                          onOpenWatch={handleOpenWatch}
                          onPlayAudio={handlePlayAudio}
                          onOpenChannel={handleOpenChannel}
                        />
                      ))}
                      {subsFeed.items.length === 0 && (
                        <p className="col-span-full text-sm text-zinc-500">
                          Subscribe to artists or creators to populate this feed.
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {route === 'notifications' && (
              <NotificationsView
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
                onNotificationsRead={fetchCurrentUser}
                onOpenNotificationLink={handleOpenNotificationLink}
              />
            )}

            {(route === 'studio' || route === 'analytics') && (
              <StudioAndAnalyticsView
                mode={route}
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenWatch={handleOpenWatch}
                onOpenChannel={handleOpenChannel}
                onNavigateUpload={() => navigate('upload')}
                onNavigateDistribute={() => navigate('distribute')}
              />
            )}

            {route === 'settings' && (
              <SettingsView
                currentUser={currentUser}
                onRequireAuth={() => setAuthModalOpen(true)}
                onProfileUpdated={fetchCurrentUser}
              />
            )}
          </div>
          )}
        </main>
      </div>

      <BottomMusicPlayer
        track={playerTrack}
        queue={musicQueue}
        isPlaying={playerPlaying}
        onTogglePlay={() => setPlayerPlaying((p) => !p)}
        onSelectTrack={(item) => {
          setPlayerTrack(item);
          setPlayerPlaying(true);
        }}
        onOpenWatch={handleOpenWatch}
        onClose={() => {
          setPlayerPlaying(false);
          setPlayerTrack(null);
        }}
      />

      <AuthModal
        isOpen={authModalOpen}
        allowRegistrations={siteConfig?.allowNewRegistrations ?? true}
        initialError={authModalError}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthModalError('');
        }}
        onSuccess={() => {
          setAuthModalError('');
          void fetchCurrentUser();
        }}
      />

      <ViberAiWidget
        currentUser={currentUser}
        hasBottomPlayer={Boolean(playerTrack)}
        onRequireAuth={() => setAuthModalOpen(true)}
      />
    </div>
  );
}
