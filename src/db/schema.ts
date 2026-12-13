import { relations } from 'drizzle-orm';
import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const nowDate = () => new Date();

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull().default(''),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  bio: text('bio').notNull().default(''),
  avatarUrl: text('avatar_url').notNull().default(''),
  coverUrl: text('cover_url').notNull().default(''),
  accountType: text('account_type').notNull().default('creator'), // 'listener' | 'artist' | 'creator'
  role: text('role').notNull().default('user'), // 'user' | 'admin'
  isVerified: integer('is_verified', { mode: 'boolean' }).notNull().default(false),
  isSuspended: integer('is_suspended', { mode: 'boolean' }).notNull().default(false),
  monetizationEligible: integer('monetization_eligible', { mode: 'boolean' })
    .notNull()
    .default(false),
  monetizationStatus: text('monetization_status').notNull().default('not_applied'), // 'not_applied' | 'pending' | 'approved' | 'rejected' | 'suspended'
  payoutMethod: text('payout_method').notNull().default(''),
  country: text('country').notNull().default('US'),
  identityVerificationStatus: text('identity_verification_status')
    .notNull()
    .default('unverified'), // 'unverified' | 'pending' | 'verified' | 'rejected'
  identityDocSummary: text('identity_doc_summary').notNull().default(''),
  monetizationPolicyAccepted: integer('monetization_policy_accepted', { mode: 'boolean' })
    .notNull()
    .default(false),
  adCreditCents: integer('ad_credit_cents').notNull().default(0),
  lastLoginAt: integer('last_login_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const userSessions = sqliteTable('user_sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  userAgent: text('user_agent').notNull().default(''),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const passwordResetTokens = sqliteTable('password_reset_tokens', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  usedAt: integer('used_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const uploadedAssets = sqliteTable('uploaded_assets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  folder: text('folder').notNull(), // 'video' | 'audio' | 'images'
  filename: text('filename').notNull(),
  originalName: text('original_name').notNull().default(''),
  url: text('url').notNull().unique(),
  mimeType: text('mime_type').notNull().default(''),
  format: text('format').notNull().default(''),
  sizeBytes: integer('size_bytes').notNull().default(0),
  purpose: text('purpose').notNull().default('general'), // 'video' | 'music' | 'thumbnail' | 'avatar' | 'cover' | 'album_cover' | 'general'
  width: integer('width').notNull().default(0),
  height: integer('height').notNull().default(0),
  durationSeconds: integer('duration_seconds').notNull().default(0),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const mediaItems = sqliteTable('media_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  mediaType: text('media_type').notNull(), // 'video' | 'short' | 'music'
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  category: text('category').notNull().default('Music'),
  genre: text('genre').notNull().default(''),
  artistName: text('artist_name').notNull().default(''),
  featuringArtists: text('featuring_artists').notNull().default(''),
  releaseDate: text('release_date').notNull().default(''),
  mediaUrl: text('media_url').notNull(),
  audioUrl: text('audio_url').notNull().default(''),
  thumbnailUrl: text('thumbnail_url').notNull().default(''),
  thumbnailMobileUrl: text('thumbnail_mobile_url').notNull().default(''),
  thumbnailMetadataJson: text('thumbnail_metadata_json').notNull().default('{}'),
  durationSeconds: integer('duration_seconds').notNull().default(0),
  viewsCount: integer('views_count').notNull().default(0),
  likesCount: integer('likes_count').notNull().default(0),
  dislikesCount: integer('dislikes_count').notNull().default(0),
  moderationStatus: text('moderation_status').notNull().default('approved'), // 'pending' | 'approved' | 'rejected'
  isAdEnabled: integer('is_ad_enabled', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const musicReleases = sqliteTable('music_releases', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  artistId: integer('artist_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  mediaItemId: integer('media_item_id').references(() => mediaItems.id, {
    onDelete: 'set null',
  }),
  songTitle: text('song_title').notNull(),
  artistName: text('artist_name').notNull(),
  featuringArtists: text('featuring_artists').notNull().default(''),
  releaseDate: text('release_date').notNull(),
  genre: text('genre').notNull(),
  description: text('description').notNull().default(''),
  audioUrl: text('audio_url').notNull(),
  audioFormat: text('audio_format').notNull().default('MP3'), // 'MP3' | 'WAV'
  coverUrl: text('cover_url').notNull().default(''),
  isrc: text('isrc').notNull().default(''),
  upc: text('upc').notNull().default(''),
  overallStatus: text('overall_status').notNull().default('submitted'), // 'draft' | 'submitted' | 'in_review' | 'requires_connection' | 'distributed' | 'rejected'
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const distributionTargets = sqliteTable('distribution_targets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  releaseId: integer('release_id')
    .references(() => musicReleases.id, { onDelete: 'cascade' })
    .notNull(),
  platform: text('platform').notNull(),
  status: text('status').notNull().default('not_connected'), // 'not_connected' | 'pending_api_submission' | 'in_review' | 'published' | 'failed'
  externalUrl: text('external_url').notNull().default(''),
  statusNote: text('status_note').notNull().default(''),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const connectedAccounts = sqliteTable(
  'connected_accounts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    platform: text('platform').notNull(),
    accountHandle: text('account_handle').notNull().default(''),
    connectionType: text('connection_type').notNull().default('distributor_api'),
    isConnected: integer('is_connected', { mode: 'boolean' }).notNull().default(false),
    connectedAt: integer('connected_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  },
  (table) => [
    uniqueIndex('connected_accounts_user_platform_idx').on(
      table.userId,
      table.platform,
    ),
  ],
);

export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    subscriberId: integer('subscriber_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    creatorId: integer('creator_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  },
  (table) => [
    uniqueIndex('subscriptions_pair_idx').on(table.subscriberId, table.creatorId),
  ],
);

export const mediaReactions = sqliteTable(
  'media_reactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    mediaItemId: integer('media_item_id')
      .references(() => mediaItems.id, { onDelete: 'cascade' })
      .notNull(),
    reaction: text('reaction').notNull(), // 'like' | 'dislike'
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  },
  (table) => [
    uniqueIndex('media_reactions_user_media_idx').on(table.userId, table.mediaItemId),
  ],
);

export const comments = sqliteTable('comments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  mediaItemId: integer('media_item_id')
    .references(() => mediaItems.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  parentId: integer('parent_id'),
  body: text('body').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const directMessages = sqliteTable('direct_messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  senderId: integer('sender_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  recipientId: integer('recipient_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  body: text('body').notNull(),
  mediaItemId: integer('media_item_id').references(() => mediaItems.id, {
    onDelete: 'set null',
  }),
  isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const playlists = sqliteTable('playlists', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const playlistItems = sqliteTable(
  'playlist_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    playlistId: integer('playlist_id')
      .references(() => playlists.id, { onDelete: 'cascade' })
      .notNull(),
    mediaItemId: integer('media_item_id')
      .references(() => mediaItems.id, { onDelete: 'cascade' })
      .notNull(),
    position: integer('position').notNull().default(0),
    addedAt: integer('added_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  },
  (table) => [
    uniqueIndex('playlist_items_unique_idx').on(
      table.playlistId,
      table.mediaItemId,
    ),
  ],
);

export const watchHistory = sqliteTable('watch_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  mediaItemId: integer('media_item_id')
    .references(() => mediaItems.id, { onDelete: 'cascade' })
    .notNull(),
  watchedSeconds: integer('watched_seconds').notNull().default(0),
  watchedAt: integer('watched_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const notifications = sqliteTable('notifications', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  actorId: integer('actor_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  type: text('type').notNull(), // 'subscription' | 'comment' | 'distribution' | 'monetization' | 'moderation' | 'message' | 'system'
  title: text('title').notNull(),
  message: text('message').notNull(),
  linkRoute: text('link_route').notNull().default('home'),
  isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const reports = sqliteTable('reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  reporterId: integer('reporter_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  mediaItemId: integer('media_item_id').references(() => mediaItems.id, {
    onDelete: 'cascade',
  }),
  targetUserId: integer('target_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  reason: text('reason').notNull(),
  details: text('details').notNull().default(''),
  status: text('status').notNull().default('open'), // 'open' | 'reviewing' | 'resolved' | 'dismissed'
  adminNote: text('admin_note').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const adminAuditLogs = sqliteTable('admin_audit_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  adminUserId: integer('admin_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull().default(''),
  summary: text('summary').notNull(),
  detailsJson: text('details_json').notNull().default('{}'),
  ipAddress: text('ip_address').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const adCampaigns = sqliteTable('ad_campaigns', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  advertiserName: text('advertiser_name').notNull(),
  campaignTitle: text('campaign_title').notNull(),
  budgetCents: integer('budget_cents').notNull().default(0),
  cpmCents: integer('cpm_cents').notNull().default(450),
  impressionsDelivered: integer('impressions_delivered').notNull().default(0),
  status: text('status').notNull().default('active'), // 'active' | 'paused' | 'completed'
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const revenueLedger = sqliteTable('revenue_ledger', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  mediaItemId: integer('media_item_id').references(() => mediaItems.id, {
    onDelete: 'set null',
  }),
  campaignId: integer('campaign_id').references(() => adCampaigns.id, {
    onDelete: 'set null',
  }),
  sourceType: text('source_type').notNull(), // 'ad_impression' | 'verified_sponsor'
  impressions: integer('impressions').notNull().default(0),
  amountCents: integer('amount_cents').notNull().default(0),
  status: text('status').notNull().default('verified'), // 'verified' | 'pending_verification'
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const withdrawalRequests = sqliteTable('withdrawal_requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  amountCents: integer('amount_cents').notNull(),
  payoutMethod: text('payout_method').notNull(),
  payoutDestination: text('payout_destination').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'paid' | 'rejected'
  adminNote: text('admin_note').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  processedAt: integer('processed_at', { mode: 'timestamp_ms' }),
});

export const platformSettings = sqliteTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const aiKnowledgeBase = sqliteTable('ai_knowledge_base', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  category: text('category').notNull().default('General'),
  content: text('content').notNull(),
  keywords: text('keywords').notNull().default(''),
  isFaq: integer('is_faq', { mode: 'boolean' }).notNull().default(false),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const aiConversations = sqliteTable('ai_conversations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  sessionToken: text('session_token').notNull(),
  title: text('title').notNull().default('VIBER AI Support'),
  status: text('status').notNull().default('ai_active'), // 'ai_active' | 'human_requested' | 'escalated' | 'resolved'
  topicTag: text('topic_tag').notNull().default('General'),
  unresolvedFlag: integer('unresolved_flag', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const aiMessages = sqliteTable('ai_messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  conversationId: integer('conversation_id')
    .references(() => aiConversations.id, { onDelete: 'cascade' })
    .notNull(),
  sender: text('sender').notNull(), // 'user' | 'ai' | 'admin'
  body: text('body').notNull(),
  sourcesUsed: text('sources_used').notNull().default('[]'),
  needsEscalation: integer('needs_escalation', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const supportTickets = sqliteTable('support_tickets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  conversationId: integer('conversation_id').references(() => aiConversations.id, {
    onDelete: 'set null',
  }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userEmail: text('user_email').notNull().default(''),
  subject: text('subject').notNull(),
  description: text('description').notNull(),
  category: text('category').notNull().default('General'),
  priority: text('priority').notNull().default('normal'), // 'low' | 'normal' | 'high'
  status: text('status').notNull().default('open'), // 'open' | 'in_progress' | 'resolved' | 'closed'
  createdByAi: integer('created_by_ai', { mode: 'boolean' }).notNull().default(false),
  adminReply: text('admin_reply').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const platformIntegrations = sqliteTable('platform_integrations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  platform: text('platform').notNull().unique(),
  category: text('category').notNull().default('social'), // 'youtube' | 'social' | 'streaming'
  providerName: text('provider_name').notNull(),
  envVarName: text('env_var_name').notNull(),
  isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
  connectionMode: text('connection_mode').notNull().default('distributor_api'), // 'oauth_app' | 'distributor_api' | 'api_key' | 'disabled'
  channelOrAccountId: text('channel_or_account_id').notNull().default(''),
  oauthClientId: text('oauth_client_id').notNull().default(''),
  redirectUri: text('redirect_uri').notNull().default(''),
  scopes: text('scopes').notNull().default(''),
  webhookUrl: text('webhook_url').notNull().default(''),
  notes: text('notes').notNull().default(''),
  lastTestedAt: integer('last_tested_at', { mode: 'timestamp_ms' }),
  lastTestStatus: text('last_test_status').notNull().default('not_tested'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  mediaItems: many(mediaItems),
  musicReleases: many(musicReleases),
  playlists: many(playlists),
  notifications: many(notifications),
}));

export const mediaItemsRelations = relations(mediaItems, ({ one, many }) => ({
  creator: one(users, {
    fields: [mediaItems.creatorId],
    references: [users.id],
  }),
  comments: many(comments),
}));

export const musicReleasesRelations = relations(musicReleases, ({ one, many }) => ({
  artist: one(users, {
    fields: [musicReleases.artistId],
    references: [users.id],
  }),
  targets: many(distributionTargets),
}));

export const distributionTargetsRelations = relations(
  distributionTargets,
  ({ one }) => ({
    release: one(musicReleases, {
      fields: [distributionTargets.releaseId],
      references: [musicReleases.id],
    }),
  }),
);

// LIVE STREAMING TABLES
export const liveStreams = sqliteTable('live_streams', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  category: text('category').notNull().default('Live Music'),
  thumbnailUrl: text('thumbnail_url').notNull().default(''),
  streamKey: text('stream_key').notNull(),
  streamMode: text('stream_mode').notNull().default('browser_webcam'), // 'browser_webcam' | 'rtmp_ingest'
  adaptiveQualities: text('adaptive_qualities').notNull().default('1080p,720p,360p'),
  status: text('status').notNull().default('live'), // 'live' | 'ended' | 'suspended'
  viewerCount: integer('viewer_count').notNull().default(0),
  peakViewers: integer('peak_viewers').notNull().default(0),
  likesCount: integer('likes_count').notNull().default(0),
  recordingUrl: text('recording_url').notNull().default(''),
  replayMediaId: integer('replay_media_id').references(() => mediaItems.id, {
    onDelete: 'set null',
  }),
  startedAt: integer('started_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  endedAt: integer('ended_at', { mode: 'timestamp_ms' }),
});

export const liveChatMessages = sqliteTable('live_chat_messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  streamId: integer('stream_id')
    .references(() => liveStreams.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  senderName: text('sender_name').notNull(),
  senderAvatar: text('sender_avatar').notNull().default(''),
  body: text('body').notNull(),
  isPinned: integer('is_pinned', { mode: 'boolean' }).notNull().default(false),
  isDeleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const liveStreamLikes = sqliteTable(
  'live_stream_likes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    streamId: integer('stream_id')
      .references(() => liveStreams.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  },
  (table) => [
    uniqueIndex('live_stream_likes_unique_idx').on(table.streamId, table.userId),
  ],
);

export const userBlocks = sqliteTable(
  'user_blocks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    blockerId: integer('blocker_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    blockedUserId: integer('blocked_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    reason: text('reason').notNull().default(''),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  },
  (table) => [
    uniqueIndex('user_blocks_unique_idx').on(table.blockerId, table.blockedUserId),
  ],
);

// MONETIZATION & PAYMENT GATEWAYS / METHODS / TRANSACTIONS
export const creatorPaymentMethods = sqliteTable('creator_payment_methods', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  method: text('method').notNull(), // 'PayPal' | 'EcoCash' | 'OneMoney' | 'Bank Transfer' | 'Stripe'
  countryCode: text('country_code').notNull().default('US'),
  accountLabel: text('account_label').notNull(),
  accountDetailsMasked: text('account_details_masked').notNull(),
  accountDetailsEncrypted: text('account_details_encrypted').notNull().default(''),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  isVerified: integer('is_verified', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const paymentGateways = sqliteTable('payment_gateways', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  gateway: text('gateway').notNull().unique(), // 'PayPal' | 'EcoCash' | 'OneMoney' | 'Bank Transfer' | 'Stripe'
  isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
  supportedCountries: text('supported_countries').notNull().default('ALL'),
  minWithdrawalCents: integer('min_withdrawal_cents').notNull().default(2500),
  feePct: integer('fee_pct').notNull().default(0),
  envVarName: text('env_var_name').notNull().default(''),
  notes: text('notes').notNull().default(''),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const paymentTransactions = sqliteTable('payment_transactions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  direction: text('direction').notNull(), // 'boost_payment' | 'withdrawal' | 'ad_credit' | 'boost_refund'
  gateway: text('gateway').notNull(),
  externalRef: text('external_ref').notNull().default(''),
  amountCents: integer('amount_cents').notNull(),
  currency: text('currency').notNull().default('USD'),
  status: text('status').notNull().default('pending'), // 'pending' | 'verified' | 'completed' | 'failed' | 'refunded'
  webhookVerified: integer('webhook_verified', { mode: 'boolean' }).notNull().default(false),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

// VIBER BOOST SYSTEM
export const boostPackages = sqliteTable('boost_packages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  priceCents: integer('price_cents').notNull(),
  targetViews: integer('target_views').notNull(),
  durationHours: integer('duration_hours').notNull(),
  description: text('description').notNull().default(''),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const videoBoostCampaigns = sqliteTable('video_boost_campaigns', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  creatorId: integer('creator_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  mediaItemId: integer('media_item_id')
    .references(() => mediaItems.id, { onDelete: 'cascade' })
    .notNull(),
  packageId: integer('package_id').references(() => boostPackages.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  budgetCents: integer('budget_cents').notNull(),
  targetViews: integer('target_views').notNull(),
  durationHours: integer('duration_hours').notNull(),
  targetAudience: text('target_audience').notNull().default('All Music & Video Fans'),
  targetCountry: text('target_country').notNull().default('Global'),
  paymentGateway: text('payment_gateway').notNull().default('Stripe'),
  paymentStatus: text('payment_status').notNull().default('unpaid'), // 'unpaid' | 'verified' | 'refunded' | 'credited'
  status: text('status').notNull().default('pending_payment'), // 'pending_payment' | 'pending_approval' | 'active' | 'paused' | 'completed' | 'rejected' | 'expired' | 'refunded'
  impressionsCount: integer('impressions_count').notNull().default(0),
  legitimateViewsCount: integer('legitimate_views_count').notNull().default(0),
  engagementCount: integer('engagement_count').notNull().default(0),
  suspiciousEventsCount: integer('suspicious_events_count').notNull().default(0),
  underdeliveryPolicy: text('underdelivery_policy').notNull().default('ad_credit'), // 'extend' | 'ad_credit' | 'refund'
  startsAt: integer('starts_at', { mode: 'timestamp_ms' }),
  endsAt: integer('ends_at', { mode: 'timestamp_ms' }),
  adminNote: text('admin_note').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});

export const boostEvents = sqliteTable('boost_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  campaignId: integer('campaign_id')
    .references(() => videoBoostCampaigns.id, { onDelete: 'cascade' })
    .notNull(),
  viewerUserId: integer('viewer_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  viewerHash: text('viewer_hash').notNull(),
  eventType: text('event_type').notNull(), // 'impression' | 'view' | 'engagement'
  isSuspicious: integer('is_suspicious', { mode: 'boolean' }).notNull().default(false),
  suspicionReason: text('suspicion_reason').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).$defaultFn(nowDate).notNull(),
});
