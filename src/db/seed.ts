import fs from 'fs';
import path from 'path';
import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  aiKnowledgeBase,
  boostPackages,
  paymentGateways,
  platformIntegrations,
  platformSettings,
  users,
} from './schema.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');
const AUDIO_DIR = path.join(UPLOADS_ROOT, 'audio');
const VIDEO_DIR = path.join(UPLOADS_ROOT, 'video');
const IMAGE_DIR = path.join(UPLOADS_ROOT, 'images');

export function ensureUploadDirs() {
  for (const dir of [DATA_DIR, UPLOADS_ROOT, AUDIO_DIR, VIDEO_DIR, IMAGE_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) {
    return seedPromise;
  }
  seedPromise = runSeed().catch((err) => {
    seedPromise = null;
    console.error('Lazy database initialization error:', err);
  });
  return seedPromise;
}

async function ensureOwnerAdminProfileRow(): Promise<void> {
  const adminEmails = Array.from(
    new Set(
      ['genosayt@gmail.com', process.env['ADMIN_EMAIL'] || '']
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  );

  for (const ownerEmail of adminEmails) {
    const [existingOwner] = await db
      .select()
      .from(users)
      .where(eq(users.email, ownerEmail))
      .limit(1);

    if (existingOwner) {
      if (existingOwner.role !== 'admin' || !existingOwner.isVerified) {
        await db
          .update(users)
          .set({ role: 'admin', isVerified: true, emailVerified: true })
          .where(eq(users.id, existingOwner.id));
      }
      continue;
    }

    const baseSlug =
      ownerEmail === 'genosayt@gmail.com'
        ? 'genosay_frick_cyrgx'
        : `${ownerEmail.split('@')[0]?.replace(/[^a-z0-9]/g, '').slice(0, 16) || 'admin'}_owner`;
    const uid =
      ownerEmail === 'genosayt@gmail.com'
        ? 'CyrGxrPF3iNOUiyIiVryoQKoZKw1'
        : `admin_${baseSlug}`;

    // Preserve the platform owner profile row without any hardcoded password.
    // Owner sets their initial local password securely via /api/auth/claim-admin or Google Sign-In.
    await db
      .insert(users)
      .values({
        uid,
        email: ownerEmail,
        passwordHash: '',
        emailVerified: true,
        username: baseSlug,
        displayName: ownerEmail === 'genosayt@gmail.com' ? 'Genosay Frick' : 'Platform Admin',
        bio: '',
        avatarUrl: '',
        coverUrl: '',
        accountType: 'artist',
        role: 'admin',
        isVerified: true,
        country: 'US',
      })
      .onConflictDoNothing();
  }
}

async function runSeed(): Promise<void> {
  ensureUploadDirs();
  await ensureOwnerAdminProfileRow();
  await ensureAiKnowledgeSeeded();
  await ensurePlatformConfigSeeded();

  await db
    .insert(platformSettings)
    .values([
      { key: 'creator_rev_share_pct', value: '55' },
      { key: 'min_withdrawal_cents', value: '2500' },
      { key: 'min_monetization_subs', value: '1000' },
      { key: 'boost_underdelivery_policy', value: 'ad_credit' },
      { key: 'boost_auto_approve', value: 'false' },
      { key: 'require_content_approval', value: 'false' },
      { key: 'distributor_mode', value: 'authorized_api_only' },
    ])
    .onConflictDoNothing();
}

export async function ensureAiKnowledgeSeeded(): Promise<void> {
  await db
    .insert(platformSettings)
    .values([
      { key: 'ai_support_enabled', value: 'true' },
      {
        key: 'ai_system_instructions',
        value:
          'You are VIBER AI, the 24/7 customer support and artist success assistant for VIBER. Be professional, friendly, patient, and step-by-step. Only state verified facts from the VIBER Knowledge Base and Verified Account Context. Never invent earnings, payment statuses, distribution outcomes, or account changes. Always require user confirmation in the UI before sensitive actions.',
      },
      { key: 'admin_online_status', value: 'offline' },
      { key: 'admin_last_seen_at', value: new Date().toISOString() },
    ])
    .onConflictDoNothing();

  const existingDocs = await db.select({ total: count() }).from(aiKnowledgeBase);
  if ((existingDocs[0]?.total ?? 0) > 0) {
    return;
  }

  await db.insert(aiKnowledgeBase).values([
    {
      title: 'Getting Started on VIBER Platform',
      category: 'Features',
      keywords: 'overview navigation home explore trending music videos shorts player search messages',
      isFaq: true,
      content:
        'VIBER combines music streaming, YouTube-style video sharing, vertical 9:16 Shorts, creator messaging, live streaming, and multi-platform music distribution. Main sidebar pages include: Home, Explore, Trending, Live, Music, Videos, Shorts, Upload, Distribute Music, My Channel, Subscriptions, Messages, Notifications, Creator Studio, Analytics, Settings, and Admin Dashboard (for admins). Clicking any music track opens playback in the persistent bottom Music Player, which lets you play/pause, scrub, adjust volume, and jump between queued tracks across pages.',
    },
    {
      title: 'How to Create an Account, Verify Email & Manage Your Profile',
      category: 'Accounts',
      keywords: 'register login sign in email password forgot reset change password verification avatar cover bio profile username',
      isFaq: true,
      content:
        'Step 1: Click "Sign In" in the top-right header to register with your email, display name, and a local password (minimum 8 characters), or sign into an existing account. Step 2: Go to Settings in the left sidebar to verify your email status, change your password, upload a square profile picture, upload a 16:9 channel cover banner, choose your profile type (Music Artist, Video Creator, or Listener), update your display name, unique @username handle, bio, and preferred payout method.',
    },
    {
      title: 'How to Upload Videos, Shorts, and Music Tracks',
      category: 'Uploading',
      keywords: 'upload mp4 webm mov mp3 wav thumbnail cover 9:16 16:9 shorts video music size limit',
      isFaq: true,
      content:
        'Step 1: Sign in and open "Upload" from the sidebar. Step 2: Select your format: Video (16:9), Short (9:16), or Music Track. Step 3: Upload your audio (MP3, WAV, M4A, OGG) or video file (MP4, WebM, MOV) up to 150 MB. For videos, VIBER automatically extracts key frames, selects the strongest frame using AI, and builds a 16:9 thumbnail that you can customize with your own typography or custom uploaded image. Step 4: Fill in Title, Artist/Creator Credit, Category, Genre, Featuring Artists, Release Date, and Description, then click "Publish to VIBER". Uploaded media and images are stored locally on VIBER and stream immediately with HTTP byte-range seeking.',
    },
    {
      title: 'Music Distribution Guide & Connecting Platforms',
      category: 'Distribution',
      keywords: 'distribute spotify apple music youtube music tiktok instagram facebook audiomack isrc upc connect accounts api status',
      isFaq: true,
      content:
        'Open "Distribute Music" in the sidebar to deliver releases. First, go to the "Connected Platforms" tab to link your official handles or Artist IDs for YouTube, YouTube Music, TikTok, Facebook, Instagram, Spotify, Apple Music, and Audiomack. Next, open "New Release" to upload your MP3 or 24-bit WAV master, 1:1 album cover, Song Title, Primary Artist, Featuring Artists, Release Date, Genre, ISRC, UPC, and select target platforms. VIBER publishes immediately to VIBER Music and honestly tracks external delivery status.',
    },
    {
      title: 'Understanding Creator Studio & Channel Analytics',
      category: 'Analytics',
      keywords: 'creator studio analytics views streams subscribers likes comments catalog delete',
      isFaq: true,
      content:
        'Open "Creator Studio" or "Analytics" in the sidebar to track your channel performance in real time. The KPI cards show Total Views & Streams, Subscribers, Total Likes, and Verified Earnings. Below that, the Content Catalog table lists every video, Short, and music track with its type, moderation status, exact view count, and likes, plus thumbnail editing and deletion controls.',
    },
    {
      title: 'Monetization, Advertising Revenue & Withdrawal Procedures',
      category: 'Monetization',
      keywords: 'monetization earn money ad revenue cpm rev share payout withdrawal threshold bank stripe paypal ecocash onemoney',
      isFaq: true,
      content:
        'VIBER requires at least 1,000 subscribers, good account standing, completed identity verification, policy acceptance, and manual administrator approval before enabling monetization. Available balance tracks verified earnings minus pending or paid withdrawals. Supported withdrawal methods include PayPal, EcoCash, OneMoney, Bank Transfer, and Stripe.',
    },
    {
      title: 'Playlists, Watch History, Likes, Messages & Community Interactions',
      category: 'Features',
      keywords: 'playlist save watch history like dislike comment reply subscribe follow share messages inbox',
      isFaq: false,
      content:
        'On any Watch page, you can Like or Dislike, Subscribe to the creator, Copy a share link, Save to Playlists, and post Comments or threaded Replies. Use the Messages section or click "Message Creator" on any channel to send direct messages persisted in the backend database. Review saved Playlists and Watch History inside "My Channel".',
    },
    {
      title: 'Platform Rules, Content Moderation & Reporting',
      category: 'Rules',
      keywords: 'rules policy copyright report moderation suspended approved rejected guidelines',
      isFaq: true,
      content:
        'All creators must own or hold valid distribution rights for uploaded audio, video, and cover artwork. Copyright infringement, spam, misleading metadata, and harmful content are prohibited. Any signed-in user can report content or block abusive users. Administrators review reports, moderate uploads and live streams, and log every administrative action in the Admin Audit Records.',
    },
    {
      title: 'Troubleshooting Playback, Upload & Sign-In Issues',
      category: 'Troubleshooting',
      keywords: 'error upload failed cannot play audio video buffering login problem password',
      isFaq: true,
      content:
        '1. File upload fails: Ensure the file is under 150 MB and uses an allowed format (MP3, WAV, OGG, M4A for audio; MP4, WebM, MOV for video; JPG, PNG, WebP for images). 2. Audio or video does not start: Unmute the player slider and click Play directly. 3. Sign-in issues: Check your email and password or use "Forgot password?" in the Sign In dialog. If an issue persists, request human support in VIBER AI to open a ticket.',
    },
    {
      title: 'Admin Dashboard & AI Support Governance Instructions',
      category: 'Admin',
      keywords: 'admin dashboard moderation payouts campaigns settings ai knowledge base tickets audit records',
      isFaq: false,
      content:
        'Administrators access the Super Admin Dashboard at /admin (server-enforced admin role required). Modules include Analytics, Manage Users & Creators, Videos/Music & Live Moderation, Boost Management, Manage VIBER AI, Payments & Payouts, Advertisements, Support Tickets, Admin Audit Records & Assets, YouTube & Social API Integrations, and Website Settings.',
    },
  ]);
}

export async function ensurePlatformConfigSeeded(): Promise<void> {
  await db
    .insert(platformSettings)
    .values([
      { key: 'site_name', value: 'VIBER' },
      {
        key: 'site_tagline',
        value: 'Stream Music, Publish HD Video, and Distribute Worldwide.',
      },
      {
        key: 'site_description',
        value:
          'Built for independent artists, producers, and video creators—combining studio-grade streaming, vertical Shorts, and transparent multi-platform music distribution.',
      },
      { key: 'hero_cta_primary', value: 'Upload Video or Track' },
      { key: 'hero_cta_secondary', value: 'Distribute Music' },
      { key: 'featured_announcement', value: '' },
      { key: 'support_email', value: 'support@viber.example' },
      { key: 'maintenance_mode', value: 'false' },
      { key: 'allow_new_registrations', value: 'true' },
      { key: 'allow_public_uploads', value: 'true' },
      { key: 'min_monetization_subs', value: '1000' },
      { key: 'boost_underdelivery_policy', value: 'ad_credit' },
      { key: 'boost_auto_approve', value: 'false' },
    ])
    .onConflictDoNothing();

  const existingPackages = await db.select({ total: count() }).from(boostPackages);
  if ((existingPackages[0]?.total ?? 0) === 0) {
    await db.insert(boostPackages).values([
      {
        name: 'Starter Spark',
        priceCents: 100,
        targetViews: 5000,
        durationHours: 12,
        description:
          'Promotional target of up to 5,000 views within 12 hours. Real viewer impressions only; actual results may vary.',
        isActive: true,
      },
      {
        name: 'Creator Pulse',
        priceCents: 200,
        targetViews: 11000,
        durationHours: 24,
        description:
          'Promotional target of up to 11,000 views over 24 hours across Home and Explore discovery slots.',
        isActive: true,
      },
      {
        name: 'Release Momentum',
        priceCents: 500,
        targetViews: 30000,
        durationHours: 48,
        description:
          'Promotional target of up to 30,000 views over 48 hours for music videos and new singles.',
        isActive: true,
      },
      {
        name: 'Spotlight Reach',
        priceCents: 1000,
        targetViews: 65000,
        durationHours: 72,
        description:
          'Promotional target of up to 65,000 views over 72 hours with priority placement.',
        isActive: true,
      },
      {
        name: 'Headliner Campaign',
        priceCents: 2000,
        targetViews: 140000,
        durationHours: 120,
        description:
          'Promotional target of up to 140,000 views over 5 days across VIBER discovery surfaces.',
        isActive: true,
      },
    ]);
  }

  const existingGateways = await db.select({ total: count() }).from(paymentGateways);
  if ((existingGateways[0]?.total ?? 0) === 0) {
    await db
      .insert(paymentGateways)
      .values([
        {
          gateway: 'Stripe',
          isEnabled: true,
          supportedCountries: 'US,GB,CA,AU,DE,FR,NL,SE,SG,ZA',
          minWithdrawalCents: 2500,
          feePct: 2,
          envVarName: 'STRIPE_SECRET_KEY',
          notes: 'Cards & Stripe Connect payouts in supported jurisdictions.',
        },
        {
          gateway: 'PayPal',
          isEnabled: true,
          supportedCountries: 'US,GB,CA,AU,DE,FR,NL,ZA,KE,NG',
          minWithdrawalCents: 2000,
          feePct: 2,
          envVarName: 'PAYPAL_CLIENT_ID',
          notes: 'PayPal Payouts & Checkout where country eligibility permits.',
        },
        {
          gateway: 'EcoCash',
          isEnabled: true,
          supportedCountries: 'ZW',
          minWithdrawalCents: 500,
          feePct: 1,
          envVarName: 'ECOCASH_API_KEY',
          notes: 'Mobile money payouts & boost payments for Zimbabwean users (USD/ZiG wallet).',
        },
        {
          gateway: 'OneMoney',
          isEnabled: true,
          supportedCountries: 'ZW',
          minWithdrawalCents: 500,
          feePct: 1,
          envVarName: 'ONEMONEY_API_KEY',
          notes: 'NetOne OneMoney mobile wallet payouts for Zimbabwean creators.',
        },
        {
          gateway: 'Bank Transfer',
          isEnabled: true,
          supportedCountries: 'ALL',
          minWithdrawalCents: 2500,
          feePct: 0,
          envVarName: '',
          notes: 'Direct local & international bank wire / ZIPIT / RTGS settlement.',
        },
      ])
      .onConflictDoNothing();
  }

  const existingIntegrations = await db
    .select({ total: count() })
    .from(platformIntegrations);
  if ((existingIntegrations[0]?.total ?? 0) > 0) {
    return;
  }

  await db
    .insert(platformIntegrations)
    .values([
      {
        platform: 'YouTube',
        category: 'youtube',
        providerName: 'YouTube Data API v3',
        envVarName: 'YOUTUBE_DATA_API_KEY',
        isEnabled: true,
        connectionMode: 'oauth_app',
        scopes:
          'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload',
        notes: 'Connect official Google Cloud YouTube Data API v3 for channel verification and video metadata sync.',
      },
      {
        platform: 'YouTube Music',
        category: 'youtube',
        providerName: 'YouTube Partner DDEX',
        envVarName: 'YOUTUBE_DATA_API_KEY',
        isEnabled: true,
        connectionMode: 'distributor_api',
        scopes: 'https://www.googleapis.com/auth/youtubepartner',
        notes: 'Requires YouTube CMS / DDEX partner delivery feed approval.',
      },
      {
        platform: 'TikTok',
        category: 'social',
        providerName: 'TikTok Commercial Music API',
        envVarName: 'TIKTOK_MUSIC_API_KEY',
        isEnabled: true,
        connectionMode: 'oauth_app',
        scopes: 'user.info.basic video.list',
        notes: 'TikTok for Developers app credentials and Commercial Sound distribution.',
      },
      {
        platform: 'Instagram',
        category: 'social',
        providerName: 'Meta Audio Library API',
        envVarName: 'META_RIGHTS_API_KEY',
        isEnabled: true,
        connectionMode: 'oauth_app',
        scopes: 'instagram_basic rights_management',
        notes: 'Meta Business / Rights Manager audio catalog integration for Reels & Stories.',
      },
      {
        platform: 'Facebook',
        category: 'social',
        providerName: 'Meta Rights Manager',
        envVarName: 'META_RIGHTS_API_KEY',
        isEnabled: true,
        connectionMode: 'oauth_app',
        scopes: 'pages_read_engagement rights_management',
        notes: 'Meta Rights Manager ownership claims and Facebook Sound Collection.',
      },
      {
        platform: 'Spotify',
        category: 'streaming',
        providerName: 'Authorized DDEX / Spotify Partner',
        envVarName: 'SPOTIFY_DISTRIBUTOR_API_KEY',
        isEnabled: true,
        connectionMode: 'distributor_api',
        scopes: 'user-read-email streaming',
        notes: 'Spotify for Artists / DDEX distributor delivery pipeline.',
      },
      {
        platform: 'Apple Music',
        category: 'streaming',
        providerName: 'Apple Music Delivery API',
        envVarName: 'APPLE_MUSIC_DISTRIBUTOR_KEY',
        isEnabled: true,
        connectionMode: 'distributor_api',
        scopes: 'music-catalog delivery',
        notes: 'Apple Music Transporter / iTunes Producer authorized delivery.',
      },
      {
        platform: 'Audiomack',
        category: 'streaming',
        providerName: 'Audiomack Creator API',
        envVarName: 'AUDIOMACK_API_KEY',
        isEnabled: true,
        connectionMode: 'oauth_app',
        scopes: 'track:upload artist:read',
        notes: 'Audiomack OAuth partner upload & release sync.',
      },
    ])
    .onConflictDoNothing();
}
