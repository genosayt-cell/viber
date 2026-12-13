import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { count, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adCampaigns,
  adminAuditLogs,
  comments,
  distributionTargets,
  liveStreams,
  mediaItems,
  musicReleases,
  notifications,
  paymentTransactions,
  platformIntegrations,
  platformSettings,
  reports,
  revenueLedger,
  subscriptions,
  supportTickets,
  uploadedAssets,
  users,
  withdrawalRequests,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { recordAdminAudit, sanitizeUser } from '../lib/local-auth.ts';
import { requireAdmin, requireAuth, type AuthRequest } from '../middleware/auth.ts';

const router = Router();
const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');

const WEBSITE_SETTING_KEYS = [
  'site_name',
  'site_tagline',
  'site_description',
  'hero_cta_primary',
  'hero_cta_secondary',
  'featured_announcement',
  'support_email',
  'maintenance_mode',
  'allow_new_registrations',
  'allow_public_uploads',
  'creator_rev_share_pct',
  'min_withdrawal_cents',
  'min_monetization_subs',
  'boost_underdelivery_policy',
  'boost_auto_approve',
  'require_content_approval',
  'distributor_mode',
] as const;

function sanitizeOptionalHttpsUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString();
    }
  } catch {
    return '';
  }
  return '';
}

// Public Website Config (live CMS settings driven from Super Admin Dashboard)
router.get('/site-config', async (_req, res) => {
  try {
    await ensureSeeded();
    const rows = await db.select().from(platformSettings);
    const map: Record<string, string> = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }

    res.json({
      config: {
        siteName: map['site_name'] || 'VIBER',
        siteTagline:
          map['site_tagline'] ||
          'Stream Music, Publish HD Video, and Distribute Worldwide.',
        siteDescription:
          map['site_description'] ||
          'Built for independent artists, producers, and video creators—combining studio-grade streaming, vertical Shorts, and transparent multi-platform music distribution.',
        heroCtaPrimary: map['hero_cta_primary'] || 'Upload Video or Track',
        heroCtaSecondary: map['hero_cta_secondary'] || 'Distribute Music',
        featuredAnnouncement: map['featured_announcement'] || '',
        supportEmail: map['support_email'] || 'support@viber.example',
        maintenanceMode: map['maintenance_mode'] === 'true',
        allowNewRegistrations: map['allow_new_registrations'] !== 'false',
        allowPublicUploads: map['allow_public_uploads'] !== 'false',
        requireContentApproval: map['require_content_approval'] === 'true',
        creatorRevSharePct: Number(map['creator_rev_share_pct'] || '55'),
        minWithdrawalCents: Number(map['min_withdrawal_cents'] || '2500'),
      },
    });
  } catch (error) {
    console.error('Failed to load site config:', error);
    res.status(500).json({ error: 'Failed to load site configuration.' });
  }
});

// Complete Super Admin Overview & Analytics
router.get('/admin/overview', requireAuth, requireAdmin, async (_req, res) => {
  try {
    await ensureSeeded();

    const [
      allUsers,
      allMedia,
      allReleases,
      allTargets,
      allReports,
      allCampaigns,
      allWithdrawals,
      allLedger,
      allIntegrations,
      settingsRows,
      commentCountRow,
      openTicketCountRow,
      subCounts,
      allLiveStreams,
      auditLogsRows,
      assetRows,
    ] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db
        .select({
          id: mediaItems.id,
          creatorId: mediaItems.creatorId,
          mediaType: mediaItems.mediaType,
          title: mediaItems.title,
          description: mediaItems.description,
          category: mediaItems.category,
          genre: mediaItems.genre,
          artistName: mediaItems.artistName,
          thumbnailUrl: mediaItems.thumbnailUrl,
          viewsCount: mediaItems.viewsCount,
          likesCount: mediaItems.likesCount,
          dislikesCount: mediaItems.dislikesCount,
          moderationStatus: mediaItems.moderationStatus,
          isAdEnabled: mediaItems.isAdEnabled,
          createdAt: mediaItems.createdAt,
          creatorName: users.displayName,
        })
        .from(mediaItems)
        .innerJoin(users, eq(mediaItems.creatorId, users.id))
        .orderBy(desc(mediaItems.createdAt)),
      db.select().from(musicReleases).orderBy(desc(musicReleases.createdAt)),
      db.select().from(distributionTargets),
      db
        .select({
          id: reports.id,
          reporterId: reports.reporterId,
          mediaItemId: reports.mediaItemId,
          targetUserId: reports.targetUserId,
          reason: reports.reason,
          details: reports.details,
          status: reports.status,
          adminNote: reports.adminNote,
          createdAt: reports.createdAt,
          reporterName: users.displayName,
        })
        .from(reports)
        .leftJoin(users, eq(reports.reporterId, users.id))
        .orderBy(desc(reports.createdAt)),
      db.select().from(adCampaigns).orderBy(desc(adCampaigns.createdAt)),
      db
        .select({
          id: withdrawalRequests.id,
          creatorId: withdrawalRequests.creatorId,
          amountCents: withdrawalRequests.amountCents,
          payoutMethod: withdrawalRequests.payoutMethod,
          payoutDestination: withdrawalRequests.payoutDestination,
          status: withdrawalRequests.status,
          adminNote: withdrawalRequests.adminNote,
          createdAt: withdrawalRequests.createdAt,
          processedAt: withdrawalRequests.processedAt,
          creatorName: users.displayName,
          creatorEmail: users.email,
        })
        .from(withdrawalRequests)
        .innerJoin(users, eq(withdrawalRequests.creatorId, users.id))
        .orderBy(desc(withdrawalRequests.createdAt)),
      db
        .select({
          id: revenueLedger.id,
          creatorId: revenueLedger.creatorId,
          mediaItemId: revenueLedger.mediaItemId,
          campaignId: revenueLedger.campaignId,
          sourceType: revenueLedger.sourceType,
          impressions: revenueLedger.impressions,
          amountCents: revenueLedger.amountCents,
          status: revenueLedger.status,
          createdAt: revenueLedger.createdAt,
          creatorName: users.displayName,
        })
        .from(revenueLedger)
        .leftJoin(users, eq(revenueLedger.creatorId, users.id))
        .orderBy(desc(revenueLedger.createdAt))
        .limit(80),
      db.select().from(platformIntegrations).orderBy(platformIntegrations.id),
      db.select().from(platformSettings),
      db.select({ total: count() }).from(comments),
      db
        .select({ total: count() })
        .from(supportTickets)
        .where(
          sql`${supportTickets.status} IN ('open', 'in_progress')`,
        ),
      db
        .select({
          creatorId: subscriptions.creatorId,
          total: count(),
        })
        .from(subscriptions)
        .groupBy(subscriptions.creatorId),
      db
        .select({
          id: liveStreams.id,
          creatorId: liveStreams.creatorId,
          title: liveStreams.title,
          category: liveStreams.category,
          status: liveStreams.status,
          viewerCount: liveStreams.viewerCount,
          peakViewers: liveStreams.peakViewers,
          likesCount: liveStreams.likesCount,
          startedAt: liveStreams.startedAt,
          endedAt: liveStreams.endedAt,
          creatorName: users.displayName,
        })
        .from(liveStreams)
        .innerJoin(users, eq(liveStreams.creatorId, users.id))
        .orderBy(desc(liveStreams.startedAt))
        .limit(30),
      db
        .select({
          id: adminAuditLogs.id,
          adminUserId: adminAuditLogs.adminUserId,
          action: adminAuditLogs.action,
          targetType: adminAuditLogs.targetType,
          targetId: adminAuditLogs.targetId,
          summary: adminAuditLogs.summary,
          detailsJson: adminAuditLogs.detailsJson,
          ipAddress: adminAuditLogs.ipAddress,
          createdAt: adminAuditLogs.createdAt,
          adminName: users.displayName,
          adminEmail: users.email,
        })
        .from(adminAuditLogs)
        .leftJoin(users, eq(adminAuditLogs.adminUserId, users.id))
        .orderBy(desc(adminAuditLogs.createdAt))
        .limit(120),
      db
        .select({
          id: uploadedAssets.id,
          userId: uploadedAssets.userId,
          folder: uploadedAssets.folder,
          filename: uploadedAssets.filename,
          originalName: uploadedAssets.originalName,
          url: uploadedAssets.url,
          mimeType: uploadedAssets.mimeType,
          format: uploadedAssets.format,
          sizeBytes: uploadedAssets.sizeBytes,
          purpose: uploadedAssets.purpose,
          width: uploadedAssets.width,
          height: uploadedAssets.height,
          durationSeconds: uploadedAssets.durationSeconds,
          createdAt: uploadedAssets.createdAt,
          uploaderName: users.displayName,
          uploaderEmail: users.email,
        })
        .from(uploadedAssets)
        .leftJoin(users, eq(uploadedAssets.userId, users.id))
        .orderBy(desc(uploadedAssets.createdAt))
        .limit(150),
    ]);

    const settings: Record<string, string> = {};
    for (const s of settingsRows) {
      settings[s.key] = s.value;
    }

    const followersByCreator = new Map<number, number>();
    for (const s of subCounts) {
      followersByCreator.set(s.creatorId, Number(s.total) || 0);
    }

    const enrichedUsers = allUsers.map((rawUser) => {
      const u = sanitizeUser(rawUser);
      const userMedia = allMedia.filter((m) => m.creatorId === u.id);
      const userViews = userMedia.reduce((acc, m) => acc + m.viewsCount, 0);
      const userLikes = userMedia.reduce((acc, m) => acc + m.likesCount, 0);
      const userEarnedCents = allLedger
        .filter((l) => l.creatorId === u.id && l.status === 'verified')
        .reduce((acc, l) => acc + l.amountCents, 0);
      return {
        ...u,
        uploadsCount: userMedia.length,
        totalViews: userViews,
        totalLikes: userLikes,
        followersCount: followersByCreator.get(u.id) ?? 0,
        verifiedEarningsCents: userEarnedCents,
      };
    });

    const enrichedReleases = allReleases.map((rel) => ({
      ...rel,
      targets: allTargets.filter((t) => t.releaseId === rel.id),
    }));

    const mediaTitleMap = new Map(allMedia.map((m) => [m.id, m.title]));
    const enrichedReports = allReports.map((rep) => ({
      ...rep,
      mediaTitle: rep.mediaItemId ? mediaTitleMap.get(rep.mediaItemId) || '' : '',
    }));

    const totalPlatformViews = allMedia.reduce((acc, m) => acc + m.viewsCount, 0);
    const totalPlatformLikes = allMedia.reduce((acc, m) => acc + m.likesCount, 0);
    const totalVerifiedRevenueCents = allLedger
      .filter((l) => l.status === 'verified')
      .reduce((acc, l) => acc + l.amountCents, 0);
    const totalPaidWithdrawalsCents = allWithdrawals
      .filter((w) => w.status === 'paid' || w.status === 'approved')
      .reduce((acc, w) => acc + w.amountCents, 0);

    const mediaBreakdown = (['video', 'music', 'short'] as const).map((type) => {
      const subset = allMedia.filter((m) => m.mediaType === type);
      return {
        type,
        count: subset.length,
        views: subset.reduce((s, m) => s + m.viewsCount, 0),
        likes: subset.reduce((s, m) => s + m.likesCount, 0),
      };
    });

    const topMedia = [...allMedia]
      .sort((a, b) => b.viewsCount - a.viewsCount)
      .slice(0, 8);

    const topCreators = [...enrichedUsers]
      .filter((u) => u.accountType === 'artist' || u.accountType === 'creator' || u.uploadsCount > 0)
      .sort((a, b) => b.totalViews - a.totalViews)
      .slice(0, 8);

    const enrichedIntegrations = allIntegrations.map((integ) => ({
      ...integ,
      secretConfigured: Boolean(
        process.env[integ.envVarName] &&
          process.env[integ.envVarName]!.trim().length > 0,
      ),
    }));

    res.json({
      stats: {
        totalUsers: allUsers.length,
        totalCreators: allUsers.filter(
          (u) => u.accountType === 'artist' || u.accountType === 'creator',
        ).length,
        verifiedUsers: allUsers.filter((u) => u.isVerified).length,
        suspendedUsers: allUsers.filter((u) => u.isSuspended).length,
        totalMedia: allMedia.length,
        totalVideos: allMedia.filter((m) => m.mediaType === 'video').length,
        totalMusic: allMedia.filter((m) => m.mediaType === 'music').length,
        totalShorts: allMedia.filter((m) => m.mediaType === 'short').length,
        pendingModeration: allMedia.filter((m) => m.moderationStatus === 'pending').length,
        totalReleases: allReleases.length,
        openReports: allReports.filter((r) => r.status === 'open').length,
        pendingWithdrawals: allWithdrawals.filter((w) => w.status === 'pending').length,
        openSupportTickets: Number(openTicketCountRow[0]?.total ?? 0),
        totalPlatformViews,
        totalPlatformLikes,
        totalComments: Number(commentCountRow[0]?.total ?? 0),
        totalVerifiedRevenueCents,
        totalPaidWithdrawalsCents,
        activeCampaigns: allCampaigns.filter((c) => c.status === 'active').length,
      },
      analytics: {
        mediaBreakdown,
        topMedia,
        topCreators,
      },
      users: enrichedUsers,
      media: allMedia,
      releases: enrichedReleases,
      reports: enrichedReports,
      campaigns: allCampaigns,
      revenueLedger: allLedger,
      withdrawals: allWithdrawals,
      integrations: enrichedIntegrations,
      liveStreams: allLiveStreams,
      auditLogs: auditLogsRows,
      uploadedAssets: assetRows,
      storageSummary: {
        totalFiles: assetRows.length,
        totalBytes: assetRows.reduce((s, a) => s + a.sizeBytes, 0),
        videoFiles: assetRows.filter((a) => a.folder === 'video').length,
        audioFiles: assetRows.filter((a) => a.folder === 'audio').length,
        imageFiles: assetRows.filter((a) => a.folder === 'images').length,
      },
      settings,
    });
  } catch (error) {
    console.error('Admin overview failed:', error);
    res.status(500).json({ error: 'Failed to load Super Admin overview.' });
  }
});

// Update User & Creator Account
router.patch('/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params['id']);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const updates: Partial<typeof users.$inferInsert> = {};

    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      updates.displayName = body.displayName.trim().slice(0, 80);
    }
    if (typeof body.bio === 'string') {
      updates.bio = body.bio.trim().slice(0, 500);
    }
    if (
      body.accountType === 'listener' ||
      body.accountType === 'artist' ||
      body.accountType === 'creator'
    ) {
      updates.accountType = body.accountType;
    }
    if (typeof body.isVerified === 'boolean') updates.isVerified = body.isVerified;
    if (typeof body.isSuspended === 'boolean') {
      if (targetId === req.dbUser!.id && body.isSuspended) {
        res.status(400).json({ error: 'You cannot suspend your own active admin account.' });
        return;
      }
      updates.isSuspended = body.isSuspended;
    }
    if (body.role === 'admin' || body.role === 'user') {
      if (targetId === req.dbUser!.id && body.role !== 'admin') {
        res.status(400).json({ error: 'You cannot remove your own administrator role.' });
        return;
      }
      updates.role = body.role;
    }
    if (typeof body.monetizationEligible === 'boolean') {
      updates.monetizationEligible = body.monetizationEligible;
      updates.monetizationStatus = body.monetizationEligible ? 'approved' : 'rejected';
    }
    if (
      body.monetizationStatus === 'not_applied' ||
      body.monetizationStatus === 'pending' ||
      body.monetizationStatus === 'approved' ||
      body.monetizationStatus === 'rejected'
    ) {
      updates.monetizationStatus = body.monetizationStatus;
      if (body.monetizationStatus === 'approved') updates.monetizationEligible = true;
      if (body.monetizationStatus === 'rejected') updates.monetizationEligible = false;
    }
    if (typeof body.payoutMethod === 'string') {
      updates.payoutMethod = body.payoutMethod.trim().slice(0, 120);
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, targetId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_user',
      targetType: 'user',
      targetId: targetId,
      summary: `Updated user ${updated.email}`,
      details: updates,
      ipAddress: String(req.ip || ''),
    });
    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Admin user update failed:', error);
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

router.delete('/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params['id']);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    if (targetId === req.dbUser!.id) {
      res.status(400).json({ error: 'You cannot delete your own active administrator account.' });
      return;
    }
    await db.delete(users).where(eq(users.id, targetId));
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'delete_user',
      targetType: 'user',
      targetId: targetId,
      summary: `Deleted user account #${targetId}`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Admin delete user failed:', error);
    res.status(500).json({ error: 'Failed to delete user.' });
  }
});

// Videos & Music Management + Moderation
router.patch('/admin/media/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const mediaId = Number(req.params['id']);
    const body = req.body as {
      title?: string;
      description?: string;
      category?: string;
      genre?: string;
      moderationStatus?: string;
      isAdEnabled?: boolean;
    };
    const updates: Partial<typeof mediaItems.$inferInsert> = {};
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.title = body.title.trim().slice(0, 140);
    }
    if (typeof body.description === 'string') {
      updates.description = body.description.trim().slice(0, 3000);
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.category = body.category.trim().slice(0, 60);
    }
    if (typeof body.genre === 'string') {
      updates.genre = body.genre.trim().slice(0, 60);
    }
    if (
      body.moderationStatus === 'approved' ||
      body.moderationStatus === 'rejected' ||
      body.moderationStatus === 'pending'
    ) {
      updates.moderationStatus = body.moderationStatus;
    }
    if (typeof body.isAdEnabled === 'boolean') {
      updates.isAdEnabled = body.isAdEnabled;
    }

    const [updated] = await db
      .update(mediaItems)
      .set(updates)
      .where(eq(mediaItems.id, mediaId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'moderate_media',
      targetType: 'media',
      targetId: mediaId,
      summary: `Updated media "${updated.title}" (${updated.moderationStatus})`,
      details: updates,
      ipAddress: String(req.ip || ''),
    });
    res.json({ item: updated });
  } catch (error) {
    console.error('Admin media update failed:', error);
    res.status(500).json({ error: 'Failed to update media item.' });
  }
});

// Music Releases
router.patch('/admin/releases/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const releaseId = Number(req.params['id']);
    const overallStatus = (req.body as { overallStatus?: string }).overallStatus;
    if (
      !overallStatus ||
      !['submitted', 'in_review', 'requires_connection', 'distributed', 'rejected'].includes(
        overallStatus,
      )
    ) {
      res.status(400).json({ error: 'Invalid release status.' });
      return;
    }
    const [updated] = await db
      .update(musicReleases)
      .set({ overallStatus })
      .where(eq(musicReleases.id, releaseId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Release not found.' });
      return;
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_release',
      targetType: 'release',
      targetId: releaseId,
      summary: `Set release "${updated.songTitle}" status to ${overallStatus}`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ release: updated });
  } catch (error) {
    console.error('Admin release update failed:', error);
    res.status(500).json({ error: 'Failed to update release.' });
  }
});

// Reports
router.patch('/admin/reports/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const reportId = Number(req.params['id']);
    const body = req.body as { status?: string; adminNote?: string };
    const status =
      body.status === 'resolved' ||
      body.status === 'dismissed' ||
      body.status === 'reviewing' ||
      body.status === 'open'
        ? body.status
        : 'resolved';
    const [updated] = await db
      .update(reports)
      .set({
        status,
        adminNote: typeof body.adminNote === 'string' ? body.adminNote.trim().slice(0, 600) : '',
      })
      .where(eq(reports.id, reportId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'review_report',
      targetType: 'report',
      targetId: reportId,
      summary: `Marked report #${reportId} as ${status}`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ report: updated });
  } catch (error) {
    console.error('Admin report update failed:', error);
    res.status(500).json({ error: 'Failed to update report.' });
  }
});

// Advertising Campaigns CRUD
router.post('/admin/campaigns', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      advertiserName?: string;
      campaignTitle?: string;
      budgetCents?: number;
      cpmCents?: number;
    };
    const advertiserName =
      typeof body.advertiserName === 'string' ? body.advertiserName.trim().slice(0, 120) : '';
    const campaignTitle =
      typeof body.campaignTitle === 'string' ? body.campaignTitle.trim().slice(0, 140) : '';
    const budgetCents = Math.max(100, Math.floor(Number(body.budgetCents) || 10000));
    const cpmCents = Math.max(50, Math.floor(Number(body.cpmCents) || 500));

    if (!advertiserName || !campaignTitle) {
      res.status(400).json({ error: 'Advertiser name and campaign title are required.' });
      return;
    }

    const [campaign] = await db
      .insert(adCampaigns)
      .values({
        advertiserName,
        campaignTitle,
        budgetCents,
        cpmCents,
        status: 'active',
      })
      .returning();
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'create_campaign',
      targetType: 'ad_campaign',
      targetId: campaign.id,
      summary: `Created ad campaign "${campaign.campaignTitle}" ($${(budgetCents / 100).toFixed(2)})`,
      ipAddress: String(req.ip || ''),
    });
    res.status(201).json({ campaign });
  } catch (error) {
    console.error('Create campaign failed:', error);
    res.status(500).json({ error: 'Failed to create ad campaign.' });
  }
});

router.patch('/admin/campaigns/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const campaignId = Number(req.params['id']);
    const body = req.body as {
      status?: string;
      budgetCents?: number;
      cpmCents?: number;
      campaignTitle?: string;
    };
    const updates: Partial<typeof adCampaigns.$inferInsert> = {};
    if (body.status === 'active' || body.status === 'paused' || body.status === 'completed') {
      updates.status = body.status;
    }
    if (typeof body.budgetCents === 'number' && body.budgetCents >= 100) {
      updates.budgetCents = Math.floor(body.budgetCents);
    }
    if (typeof body.cpmCents === 'number' && body.cpmCents >= 50) {
      updates.cpmCents = Math.floor(body.cpmCents);
    }
    if (typeof body.campaignTitle === 'string' && body.campaignTitle.trim()) {
      updates.campaignTitle = body.campaignTitle.trim().slice(0, 140);
    }

    const [updated] = await db
      .update(adCampaigns)
      .set(updates)
      .where(eq(adCampaigns.id, campaignId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Campaign not found.' });
      return;
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_campaign',
      targetType: 'ad_campaign',
      targetId: campaignId,
      summary: `Updated ad campaign "${updated.campaignTitle}" (${updated.status})`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ campaign: updated });
  } catch (error) {
    console.error('Update campaign failed:', error);
    res.status(500).json({ error: 'Failed to update campaign.' });
  }
});

router.delete('/admin/campaigns/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const campaignId = Number(req.params['id']);
    await db.delete(adCampaigns).where(eq(adCampaigns.id, campaignId));
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'delete_campaign',
      targetType: 'ad_campaign',
      targetId: campaignId,
      summary: `Deleted ad campaign #${campaignId}`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Delete campaign failed:', error);
    res.status(500).json({ error: 'Failed to delete campaign.' });
  }
});

// Creator Withdrawal Approvals
router.patch('/admin/withdrawals/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const withdrawalId = Number(req.params['id']);
    const body = req.body as { status?: string; adminNote?: string };
    if (
      body.status !== 'approved' &&
      body.status !== 'paid' &&
      body.status !== 'rejected'
    ) {
      res.status(400).json({ error: 'Invalid withdrawal status.' });
      return;
    }
    const [updated] = await db
      .update(withdrawalRequests)
      .set({
        status: body.status,
        adminNote: typeof body.adminNote === 'string' ? body.adminNote.trim().slice(0, 500) : '',
        processedAt: new Date(),
      })
      .where(eq(withdrawalRequests.id, withdrawalId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Withdrawal request not found.' });
      return;
    }

    const txStatus =
      body.status === 'paid'
        ? 'completed'
        : body.status === 'approved'
          ? 'verified'
          : 'failed';
    await db
      .update(paymentTransactions)
      .set({ status: txStatus })
      .where(
        sql`${paymentTransactions.direction} = 'withdrawal' AND ${paymentTransactions.metadataJson} LIKE ${`%"withdrawalId":${updated.id},%`}`,
      );

    await db.insert(notifications).values({
      userId: updated.creatorId,
      type: 'monetization',
      title: `Withdrawal ${updated.status}`,
      message: `Your withdrawal request of $${(updated.amountCents / 100).toFixed(2)} via ${updated.payoutMethod} is now ${updated.status}.`,
      linkRoute: 'studio',
    });

    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'process_withdrawal',
      targetType: 'withdrawal',
      targetId: withdrawalId,
      summary: `Marked withdrawal #${withdrawalId} ($${(updated.amountCents / 100).toFixed(2)}) as ${updated.status}`,
      ipAddress: String(req.ip || ''),
    });

    res.json({ withdrawal: updated });
  } catch (error) {
    console.error('Withdrawal approval failed:', error);
    res.status(500).json({ error: 'Failed to process withdrawal.' });
  }
});

// Website Settings & Global Policies
router.put('/admin/settings', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const body = req.body as Record<string, string>;
    const changedKeys: string[] = [];
    for (const key of WEBSITE_SETTING_KEYS) {
      if (typeof body[key] === 'string') {
        const cleanVal = body[key].trim().slice(0, 1200);
        changedKeys.push(key);
        await db
          .insert(platformSettings)
          .values({ key, value: cleanVal, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: { value: cleanVal, updatedAt: new Date() },
          });
      }
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_settings',
      targetType: 'platform_settings',
      targetId: 'global',
      summary: `Updated ${changedKeys.length} website settings`,
      details: { keys: changedKeys },
      ipAddress: String(req.ip || ''),
    });
    res.json({ updated: true });
  } catch (error) {
    console.error('Update platform settings failed:', error);
    res.status(500).json({ error: 'Failed to save website settings.' });
  }
});

// YouTube API & Social Media Integrations Configuration
router.put('/admin/integrations/:platform', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const platform = decodeURIComponent(String(req.params['platform'] ?? '')).trim();
    const body = req.body as {
      isEnabled?: boolean;
      connectionMode?: string;
      channelOrAccountId?: string;
      oauthClientId?: string;
      redirectUri?: string;
      scopes?: string;
      webhookUrl?: string;
      notes?: string;
    };

    const [existing] = await db
      .select()
      .from(platformIntegrations)
      .where(eq(platformIntegrations.platform, platform))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Integration platform not found.' });
      return;
    }

    const updates: Partial<typeof platformIntegrations.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (typeof body.isEnabled === 'boolean') updates.isEnabled = body.isEnabled;
    if (
      body.connectionMode === 'oauth_app' ||
      body.connectionMode === 'distributor_api' ||
      body.connectionMode === 'api_key' ||
      body.connectionMode === 'disabled'
    ) {
      updates.connectionMode = body.connectionMode;
    }
    if (typeof body.channelOrAccountId === 'string') {
      updates.channelOrAccountId = body.channelOrAccountId.trim().slice(0, 140);
    }
    if (typeof body.oauthClientId === 'string') {
      updates.oauthClientId = body.oauthClientId.trim().slice(0, 200);
    }
    if (typeof body.redirectUri === 'string') {
      updates.redirectUri = sanitizeOptionalHttpsUrl(body.redirectUri).slice(0, 300);
    }
    if (typeof body.scopes === 'string') {
      updates.scopes = body.scopes.trim().slice(0, 500);
    }
    if (typeof body.webhookUrl === 'string') {
      updates.webhookUrl = sanitizeOptionalHttpsUrl(body.webhookUrl).slice(0, 300);
    }
    if (typeof body.notes === 'string') {
      updates.notes = body.notes.trim().slice(0, 600);
    }

    const [updated] = await db
      .update(platformIntegrations)
      .set(updates)
      .where(eq(platformIntegrations.id, existing.id))
      .returning();

    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_integration',
      targetType: 'integration',
      targetId: platform,
      summary: `Updated ${platform} integration settings`,
      ipAddress: String(req.ip || ''),
    });

    res.json({
      integration: {
        ...updated,
        secretConfigured: Boolean(
          process.env[updated.envVarName] &&
            process.env[updated.envVarName]!.trim().length > 0,
        ),
      },
    });
  } catch (error) {
    console.error('Update integration failed:', error);
    res.status(500).json({ error: 'Failed to update platform integration.' });
  }
});

// Admin Uploaded Asset Management (delete stored local media/image file + record)
router.delete('/admin/assets/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const assetId = Number(req.params['id']);
    if (!Number.isInteger(assetId) || assetId <= 0) {
      res.status(400).json({ error: 'Invalid asset ID.' });
      return;
    }
    const [asset] = await db
      .select()
      .from(uploadedAssets)
      .where(eq(uploadedAssets.id, assetId))
      .limit(1);
    if (!asset) {
      res.status(404).json({ error: 'Uploaded asset not found.' });
      return;
    }
    const resolvedPath = path.resolve(UPLOADS_ROOT, asset.folder, asset.filename);
    if (resolvedPath.startsWith(UPLOADS_ROOT + path.sep) && fs.existsSync(resolvedPath)) {
      fs.unlinkSync(resolvedPath);
    }
    await db.delete(uploadedAssets).where(eq(uploadedAssets.id, assetId));
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'delete_asset',
      targetType: 'uploaded_asset',
      targetId: assetId,
      summary: `Deleted local file ${asset.folder}/${asset.filename}`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Admin delete asset failed:', error);
    res.status(500).json({ error: 'Failed to remove uploaded asset.' });
  }
});

// Live YouTube Data API v3 Connection Test (server-side fixed googleapis.com endpoint)
router.post('/admin/integrations/youtube/test', requireAuth, requireAdmin, async (req, res) => {
  try {
    const apiKey = process.env['YOUTUBE_DATA_API_KEY']?.trim();
    const channelOrHandle =
      typeof (req.body as { channelOrAccountId?: string }).channelOrAccountId === 'string'
        ? (req.body as { channelOrAccountId: string }).channelOrAccountId.trim()
        : '';

    if (!apiKey) {
      await db
        .update(platformIntegrations)
        .set({
          lastTestedAt: new Date(),
          lastTestStatus: 'missing_server_key',
          updatedAt: new Date(),
        })
        .where(eq(platformIntegrations.platform, 'YouTube'));

      res.status(400).json({
        ok: false,
        status: 'missing_server_key',
        error:
          'YOUTUBE_DATA_API_KEY is not configured in server Secrets yet. Add YOUTUBE_DATA_API_KEY in Settings -> Secrets to run live YouTube Data API v3 verification.',
      });
      return;
    }

    const target = channelOrHandle || 'UC_x5XG1OV2P6uZZ5FSM9Ttw'; // Google Developers channel fallback if none entered
    if (!/^[A-Za-z0-9_@.-]{2,120}$/.test(target)) {
      res.status(400).json({ error: 'Invalid YouTube Channel ID or @handle format.' });
      return;
    }

    const params = new URLSearchParams({
      part: 'snippet,statistics',
      key: apiKey,
    });
    if (target.startsWith('@')) {
      params.set('forHandle', target.slice(1));
    } else if (target.startsWith('UC')) {
      params.set('id', target);
    } else {
      params.set('forUsername', target);
    }

    const ytRes = await fetch(
      `https://www.googleapis.com/youtube/v3/channels?${params.toString()}`,
    );
    const ytData = (await ytRes.json()) as {
      items?: Array<{
        id: string;
        snippet?: { title?: string };
        statistics?: { subscriberCount?: string; videoCount?: string };
      }>;
      error?: { message?: string };
    };

    if (!ytRes.ok || !ytData.items || ytData.items.length === 0) {
      const errMsg = ytData.error?.message || 'Channel not found or API rejected request.';
      await db
        .update(platformIntegrations)
        .set({
          lastTestedAt: new Date(),
          lastTestStatus: 'error',
          updatedAt: new Date(),
        })
        .where(eq(platformIntegrations.platform, 'YouTube'));

      res.status(400).json({ ok: false, status: 'error', error: errMsg });
      return;
    }

    const ch = ytData.items[0];
    await db
      .update(platformIntegrations)
      .set({
        lastTestedAt: new Date(),
        lastTestStatus: 'connected_verified',
        channelOrAccountId: channelOrHandle || ch.id,
        updatedAt: new Date(),
      })
      .where(eq(platformIntegrations.platform, 'YouTube'));

    res.json({
      ok: true,
      status: 'connected_verified',
      channel: {
        id: ch.id,
        title: ch.snippet?.title || target,
        subscribers: ch.statistics?.subscriberCount || '0',
        videos: ch.statistics?.videoCount || '0',
      },
    });
  } catch (error) {
    console.error('YouTube API test failed:', error);
    res.status(500).json({ error: 'YouTube Data API test request failed.' });
  }
});

export default router;
