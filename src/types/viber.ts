export type NavRoute =
  | 'home'
  | 'explore'
  | 'trending'
  | 'live'
  | 'music'
  | 'videos'
  | 'shorts'
  | 'upload'
  | 'distribute'
  | 'channel'
  | 'subscriptions'
  | 'notifications'
  | 'studio'
  | 'analytics'
  | 'settings'
  | 'messages'
  | 'admin'
  | 'watch';

export type StudioTab =
  | 'upload_video'
  | 'upload_music'
  | 'go_live'
  | 'monetization'
  | 'boost_video'
  | 'earnings'
  | 'withdrawals'
  | 'analytics'
  | 'subscribers'
  | 'promotions';

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
  coverUrl: string;
  accountType: 'listener' | 'artist' | 'creator';
  role: 'user' | 'admin';
  isVerified: boolean;
  isSuspended: boolean;
  monetizationEligible: boolean;
  monetizationStatus: 'not_applied' | 'pending' | 'approved' | 'rejected' | 'suspended';
  payoutMethod: string;
  country?: string;
  identityVerificationStatus?: 'unverified' | 'pending' | 'verified' | 'rejected';
  identityDocSummary?: string;
  monetizationPolicyAccepted?: boolean;
  adCreditCents?: number;
  emailVerified?: boolean;
  followersCount?: number;
  followingCount?: number;
  unreadNotifications?: number;
  unreadMessages?: number;
  createdAt?: string;
}

export interface MediaItem {
  id: number;
  creatorId: number;
  mediaType: 'video' | 'short' | 'music';
  title: string;
  description: string;
  category: string;
  genre: string;
  artistName: string;
  featuringArtists: string;
  releaseDate: string;
  mediaUrl: string;
  audioUrl: string;
  thumbnailUrl: string;
  thumbnailMobileUrl?: string;
  thumbnailMetadataJson?: string;
  durationSeconds: number;
  viewsCount: number;
  likesCount: number;
  dislikesCount: number;
  moderationStatus: 'pending' | 'approved' | 'rejected';
  isAdEnabled: boolean;
  createdAt: string;
  creatorName: string;
  creatorUsername: string;
  creatorAvatar: string;
  creatorVerified: boolean;
  creatorFollowersCount?: number;
  userReaction?: 'like' | 'dislike' | null;
  isSubscribed?: boolean;
  boostCampaignId?: number;
}

export type ThumbnailStylePreset =
  | 'cinematic_bold'
  | 'editorial_minimal'
  | 'neon_accent'
  | 'magazine_split';

export type ThumbnailTextPosition = 'bottom-left' | 'bottom-center' | 'top-left';

export interface ThumbnailCandidateFrame {
  index: number;
  timestampSec: number;
  url: string;
  score: number;
  label: string;
  reason: string;
  isAiBest?: boolean;
}

export interface ThumbnailDesignConfig {
  baseImageUrl: string;
  titleText: string;
  subtitleTag: string;
  stylePreset: ThumbnailStylePreset;
  accentColor: string;
  textPosition: ThumbnailTextPosition;
  showTextOverlay: boolean;
  isCustomUpload?: boolean;
}

export interface ThumbnailGenerationMetadata {
  frames: ThumbnailCandidateFrame[];
  design: ThumbnailDesignConfig;
  aiUsed: boolean;
  aiNotice?: string;
  width: number;
  height: number;
}

export interface CommentItem {
  id: number;
  mediaItemId: number;
  userId: number;
  parentId: number | null;
  body: string;
  createdAt: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  authorVerified: boolean;
}

export interface DistributionTarget {
  id: number;
  releaseId: number;
  platform: string;
  status:
    | 'not_connected'
    | 'pending_api_submission'
    | 'in_review'
    | 'published'
    | 'failed';
  externalUrl: string;
  statusNote: string;
  updatedAt: string;
}

export interface MusicRelease {
  id: number;
  artistId: number;
  mediaItemId: number | null;
  songTitle: string;
  artistName: string;
  featuringArtists: string;
  releaseDate: string;
  genre: string;
  description: string;
  audioUrl: string;
  audioFormat: string;
  coverUrl: string;
  isrc: string;
  upc: string;
  overallStatus: string;
  createdAt: string;
  targets: DistributionTarget[];
}

export interface ConnectedAccount {
  platform: string;
  isConnected: boolean;
  accountHandle: string;
  connectionType: string;
  apiConfigured: boolean;
  isEnabled?: boolean;
  providerName: string;
  connectedAt: string | null;
}

export interface PlaylistItemEntry {
  playlistId: number;
  mediaId: number;
  title: string;
  mediaType: string;
  thumbnailUrl: string;
  mediaUrl: string;
  audioUrl: string;
  artistName: string;
  durationSeconds: number;
}

export interface Playlist {
  id: number;
  userId: number;
  title: string;
  description: string;
  isPublic: boolean;
  createdAt: string;
  items: PlaylistItemEntry[];
}

export interface NotificationItem {
  id: number;
  userId: number;
  actorId: number | null;
  type: string;
  title: string;
  message: string;
  linkRoute: string;
  isRead: boolean;
  createdAt: string;
}

export interface AdCampaign {
  id: number;
  advertiserName: string;
  campaignTitle: string;
  budgetCents: number;
  cpmCents: number;
  impressionsDelivered: number;
  status: string;
  createdAt: string;
}

export interface RevenueEntry {
  id: number;
  creatorId: number;
  mediaItemId: number | null;
  campaignId: number | null;
  sourceType: string;
  impressions: number;
  amountCents: number;
  status: string;
  createdAt: string;
}

export interface WithdrawalRequest {
  id: number;
  creatorId: number;
  amountCents: number;
  payoutMethod: string;
  payoutDestination: string;
  status: string;
  adminNote: string;
  createdAt: string;
  processedAt: string | null;
  creatorName?: string;
  creatorEmail?: string;
}

export interface CreatorPaymentMethod {
  id: number;
  method: 'PayPal' | 'EcoCash' | 'OneMoney' | 'Bank Transfer' | 'Stripe';
  countryCode: string;
  accountLabel: string;
  accountDetailsMasked: string;
  isDefault: boolean;
  isVerified: boolean;
  createdAt: string;
}

export interface PaymentGatewayConfig {
  id: number;
  gateway: string;
  isEnabled: boolean;
  supportedCountries: string;
  minWithdrawalCents: number;
  feePct: number;
  notes: string;
  countryEligible?: boolean;
  apiConfigured?: boolean;
  secretConfigured?: boolean;
}

export interface PaymentTransaction {
  id: number;
  userId: number;
  direction: string;
  gateway: string;
  externalRef: string;
  amountCents: number;
  currency: string;
  status: string;
  webhookVerified: boolean;
  metadataJson?: string;
  createdAt: string;
  userName?: string;
  userEmail?: string;
}

export interface MonetizationSummary {
  eligibility: {
    monetizationEligible: boolean;
    monetizationStatus: string;
    payoutMethod: string;
    country: string;
    identityVerificationStatus: 'unverified' | 'pending' | 'verified' | 'rejected';
    identityDocSummary: string;
    monetizationPolicyAccepted: boolean;
    subscribersCount: number;
    minSubscribersRequired: number;
    totalViews: number;
    eligibleWatchHours: number;
    gates: {
      hasMinSubscribers: boolean;
      isGoodStanding: boolean;
      hasIdentityVerified: boolean;
      hasPolicyAccepted: boolean;
      allRequirementsMet: boolean;
    };
  };
  verifiedEarningsCents: number;
  confirmedEarningsCents: number;
  estimatedEarningsCents: number;
  pendingPaymentsCents: number;
  reservedOrPaidCents: number;
  availableBalanceCents: number;
  adCreditCents: number;
  minWithdrawalCents: number;
  revSharePct: number;
  ledger: RevenueEntry[];
  withdrawals: WithdrawalRequest[];
  paymentMethods: CreatorPaymentMethod[];
  gateways: PaymentGatewayConfig[];
  transactions: PaymentTransaction[];
  activeCampaigns: AdCampaign[];
}

export interface LiveStreamItem {
  id: number;
  creatorId: number;
  title: string;
  description: string;
  category: string;
  thumbnailUrl: string;
  streamKey?: string;
  streamMode: string;
  adaptiveQualities: string;
  status: 'live' | 'ended' | 'suspended';
  viewerCount: number;
  peakViewers: number;
  likesCount: number;
  recordingUrl: string;
  replayMediaId: number | null;
  startedAt: string;
  endedAt: string | null;
  creatorName: string;
  creatorUsername: string;
  creatorAvatar: string;
  creatorVerified: boolean;
  creatorFollowersCount?: number;
  isSubscribed?: boolean;
  userLiked?: boolean;
}

export interface LiveChatMessage {
  id: number;
  streamId: number;
  userId: number;
  senderName: string;
  senderAvatar: string;
  body: string;
  isPinned: boolean;
  isDeleted: boolean;
  createdAt: string;
}

export interface BoostPackage {
  id: number;
  name: string;
  priceCents: number;
  targetViews: number;
  durationHours: number;
  description: string;
  isActive: boolean;
}

export interface VideoBoostCampaign {
  id: number;
  creatorId: number;
  mediaItemId: number;
  packageId: number | null;
  title: string;
  budgetCents: number;
  targetViews: number;
  durationHours: number;
  targetAudience: string;
  targetCountry: string;
  paymentGateway: string;
  paymentStatus: string;
  status: string;
  impressionsCount: number;
  legitimateViewsCount: number;
  engagementCount: number;
  suspiciousEventsCount: number;
  underdeliveryPolicy: string;
  startsAt: string | null;
  endsAt: string | null;
  adminNote: string;
  createdAt: string;
  mediaTitle?: string;
  mediaThumbnail?: string;
  mediaType?: string;
  creatorName?: string;
  creatorEmail?: string;
}

export interface AiKnowledgeDoc {
  id: number;
  title: string;
  category: string;
  content: string;
  keywords: string;
  isFaq: boolean;
  isActive: boolean;
  updatedAt: string;
}

export interface AiChatMessage {
  id: number;
  conversationId: number;
  sender: 'user' | 'ai' | 'admin';
  body: string;
  sourcesUsed: string;
  needsEscalation: boolean;
  createdAt: string;
}

export interface AiConversation {
  id: number;
  userId: number | null;
  sessionToken: string;
  title: string;
  status: string;
  topicTag: string;
  unresolvedFlag: boolean;
  createdAt: string;
  updatedAt: string;
  userName?: string | null;
  userEmail?: string | null;
  messages: AiChatMessage[];
}

export interface SupportTicket {
  id: number;
  conversationId: number | null;
  userId: number | null;
  userEmail: string;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  createdByAi: boolean;
  adminReply: string;
  createdAt: string;
  updatedAt: string;
}

export interface SiteConfig {
  siteName: string;
  siteTagline: string;
  siteDescription: string;
  heroCtaPrimary: string;
  heroCtaSecondary: string;
  featuredAnnouncement: string;
  supportEmail: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowPublicUploads: boolean;
  requireContentApproval: boolean;
  creatorRevSharePct: number;
  minWithdrawalCents: number;
}

export interface PlatformIntegration {
  id: number;
  platform: string;
  category: string;
  providerName: string;
  envVarName: string;
  isEnabled: boolean;
  connectionMode: string;
  channelOrAccountId: string;
  oauthClientId: string;
  redirectUri: string;
  scopes: string;
  webhookUrl: string;
  notes: string;
  lastTestedAt: string | null;
  lastTestStatus: string;
  secretConfigured: boolean;
  updatedAt: string;
}

export interface DirectMessage {
  id: number;
  senderId: number;
  recipientId: number;
  body: string;
  mediaItemId: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface MessageThread {
  partnerId: number;
  partnerName: string;
  partnerUsername: string;
  partnerAvatar: string;
  partnerVerified: boolean;
  partnerAccountType: string;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderId: number;
  unreadCount: number;
}

export interface MessageRecipient {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string;
  accountType: string;
  isVerified: boolean;
}

export interface UploadedAsset {
  id: number;
  userId: number | null;
  folder: string;
  filename: string;
  originalName: string;
  url: string;
  mimeType: string;
  format: string;
  sizeBytes: number;
  purpose: string;
  width: number;
  height: number;
  durationSeconds: number;
  createdAt: string;
  uploaderName?: string | null;
  uploaderEmail?: string | null;
}

export interface AdminAuditLog {
  id: number;
  adminUserId: number | null;
  action: string;
  targetType: string;
  targetId: number | null;
  summary: string;
  detailsJson: string;
  ipAddress: string;
  createdAt: string;
  adminName?: string | null;
  adminEmail?: string | null;
}

