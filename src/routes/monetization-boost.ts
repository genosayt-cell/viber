import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { and, count, desc, eq, gte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adCampaigns,
  boostEvents,
  boostPackages,
  creatorPaymentMethods,
  mediaItems,
  notifications,
  paymentGateways,
  paymentTransactions,
  platformSettings,
  revenueLedger,
  subscriptions,
  users,
  videoBoostCampaigns,
  watchHistory,
  withdrawalRequests,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { recordAdminAudit, sanitizeUser } from '../lib/local-auth.ts';
import {
  optionalAuth,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../middleware/auth.ts';

const router = Router();

const SUPPORTED_PAYOUT_METHODS = [
  'PayPal',
  'EcoCash',
  'OneMoney',
  'Bank Transfer',
  'Stripe',
] as const;

function getStableEncryptionKey(): Buffer {
  const envKey = process.env['PAYOUT_ENCRYPTION_KEY']?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  const keyDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(keyDir)) fs.mkdirSync(keyDir, { recursive: true });
  const keyFile = path.join(keyDir, '.viber_payout_key');
  let rawSecret = '';
  if (fs.existsSync(keyFile)) {
    rawSecret = fs.readFileSync(keyFile, 'utf8').trim();
  }
  if (!rawSecret) {
    rawSecret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, rawSecret, { mode: 0o600 });
  }
  return crypto.createHash('sha256').update(rawSecret).digest();
}

const RUNTIME_ENCRYPTION_KEY = getStableEncryptionKey();

function encryptDetail(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', RUNTIME_ENCRYPTION_KEY, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function maskDetail(method: string, plain: string): string {
  const clean = plain.trim();
  if (clean.includes('@')) {
    const [local, domain] = clean.split('@');
    const prefix = local.slice(0, 2);
    return `${prefix}***@${domain}`;
  }
  const tail = clean.slice(-4);
  if (method === 'EcoCash' || method === 'OneMoney') {
    return `*** *** ${tail}`;
  }
  return `•••• ${tail}`;
}

function isCountrySupported(supportedCountries: string, countryCode: string): boolean {
  const normalized = (supportedCountries || 'ALL').trim().toUpperCase();
  if (normalized === 'ALL') return true;
  const list = normalized
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  return list.includes(countryCode.trim().toUpperCase());
}

async function getSettingValue(key: string, fallback: string): Promise<string> {
  const rows = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return rows[0]?.value ?? fallback;
}

async function getCreatorEligibilitySnapshot(userId: number) {
  const [userRow] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const [subCountRow] = await db
    .select({ total: count() })
    .from(subscriptions)
    .where(eq(subscriptions.creatorId, userId));

  const myMedia = await db
    .select({ id: mediaItems.id, viewsCount: mediaItems.viewsCount })
    .from(mediaItems)
    .where(eq(mediaItems.creatorId, userId));

  const [watchAgg] = await db
    .select({
      totalSeconds: sql<number>`COALESCE(SUM(${watchHistory.watchedSeconds}), 0)`,
    })
    .from(watchHistory)
    .innerJoin(mediaItems, eq(watchHistory.mediaItemId, mediaItems.id))
    .where(eq(mediaItems.creatorId, userId));

  const minSubs = Number(await getSettingValue('min_monetization_subs', '1000'));
  const subscribersCount = Number(subCountRow?.total ?? 0);
  const totalViews = myMedia.reduce((sum, m) => sum + m.viewsCount, 0);
  const eligibleWatchSeconds = Number(watchAgg?.totalSeconds ?? 0);
  const eligibleWatchHours = Number((eligibleWatchSeconds / 3600).toFixed(2));

  const hasMinSubscribers = subscribersCount >= minSubs;
  const isGoodStanding = Boolean(userRow && !userRow.isSuspended);
  const hasIdentityVerified = userRow?.identityVerificationStatus === 'verified';
  const hasPolicyAccepted = Boolean(userRow?.monetizationPolicyAccepted);

  return {
    user: userRow,
    minSubscribersRequired: minSubs,
    subscribersCount,
    totalViews,
    eligibleWatchHours,
    gates: {
      hasMinSubscribers,
      isGoodStanding,
      hasIdentityVerified,
      hasPolicyAccepted,
      allRequirementsMet:
        hasMinSubscribers && isGoodStanding && hasIdentityVerified && hasPolicyAccepted,
    },
  };
}

// 1. CREATOR MONETIZATION SUMMARY & ELIGIBILITY
router.get('/monetization/summary', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const user = req.dbUser!;
    const snapshot = await getCreatorEligibilitySnapshot(user.id);

    const [ledger, withdrawals, campaigns, gateways, savedMethods, transactions] =
      await Promise.all([
        db
          .select()
          .from(revenueLedger)
          .where(eq(revenueLedger.creatorId, user.id))
          .orderBy(desc(revenueLedger.createdAt)),
        db
          .select()
          .from(withdrawalRequests)
          .where(eq(withdrawalRequests.creatorId, user.id))
          .orderBy(desc(withdrawalRequests.createdAt)),
        db.select().from(adCampaigns).where(eq(adCampaigns.status, 'active')),
        db.select().from(paymentGateways).orderBy(paymentGateways.id),
        db
          .select({
            id: creatorPaymentMethods.id,
            method: creatorPaymentMethods.method,
            countryCode: creatorPaymentMethods.countryCode,
            accountLabel: creatorPaymentMethods.accountLabel,
            accountDetailsMasked: creatorPaymentMethods.accountDetailsMasked,
            isDefault: creatorPaymentMethods.isDefault,
            isVerified: creatorPaymentMethods.isVerified,
            createdAt: creatorPaymentMethods.createdAt,
          })
          .from(creatorPaymentMethods)
          .where(eq(creatorPaymentMethods.userId, user.id))
          .orderBy(desc(creatorPaymentMethods.isDefault), desc(creatorPaymentMethods.createdAt)),
        db
          .select()
          .from(paymentTransactions)
          .where(eq(paymentTransactions.userId, user.id))
          .orderBy(desc(paymentTransactions.createdAt))
          .limit(40),
      ]);

    const confirmedEarningsCents = ledger
      .filter((l) => l.status === 'verified')
      .reduce((sum, l) => sum + l.amountCents, 0);
    const pendingLedgerCents = ledger
      .filter((l) => l.status !== 'verified')
      .reduce((sum, l) => sum + l.amountCents, 0);
    const estimatedEarningsCents = confirmedEarningsCents + pendingLedgerCents;

    const pendingWithdrawalsCents = withdrawals
      .filter((w) => w.status === 'pending' || w.status === 'approved')
      .reduce((sum, w) => sum + w.amountCents, 0);

    const reservedOrPaidCents = withdrawals
      .filter((w) => w.status !== 'rejected')
      .reduce((sum, w) => sum + w.amountCents, 0);

    const availableBalanceCents = Math.max(0, confirmedEarningsCents - reservedOrPaidCents);
    const minWithdrawalCents = Number(
      await getSettingValue('min_withdrawal_cents', '2500'),
    );
    const revSharePct = Number(
      await getSettingValue('creator_rev_share_pct', '55'),
    );

    const userCountry = snapshot.user?.country || 'US';
    const countryAwareGateways = gateways.map((g) => ({
      id: g.id,
      gateway: g.gateway,
      isEnabled: g.isEnabled,
      supportedCountries: g.supportedCountries,
      minWithdrawalCents: Math.max(minWithdrawalCents, g.minWithdrawalCents),
      feePct: g.feePct,
      notes: g.notes,
      countryEligible: g.isEnabled && isCountrySupported(g.supportedCountries, userCountry),
      apiConfigured:
        !g.envVarName ||
        Boolean(process.env[g.envVarName] && process.env[g.envVarName]!.trim()),
    }));

    res.json({
      eligibility: {
        monetizationEligible: user.monetizationEligible,
        monetizationStatus: user.monetizationStatus,
        payoutMethod: user.payoutMethod,
        country: userCountry,
        identityVerificationStatus: snapshot.user?.identityVerificationStatus || 'unverified',
        identityDocSummary: snapshot.user?.identityDocSummary || '',
        monetizationPolicyAccepted: Boolean(snapshot.user?.monetizationPolicyAccepted),
        subscribersCount: snapshot.subscribersCount,
        minSubscribersRequired: snapshot.minSubscribersRequired,
        totalViews: snapshot.totalViews,
        eligibleWatchHours: snapshot.eligibleWatchHours,
        gates: snapshot.gates,
      },
      verifiedEarningsCents: confirmedEarningsCents,
      confirmedEarningsCents,
      estimatedEarningsCents,
      pendingPaymentsCents: pendingWithdrawalsCents,
      reservedOrPaidCents,
      availableBalanceCents,
      adCreditCents: snapshot.user?.adCreditCents ?? 0,
      minWithdrawalCents,
      revSharePct,
      ledger,
      withdrawals,
      paymentMethods: savedMethods,
      gateways: countryAwareGateways,
      transactions,
      activeCampaigns: campaigns,
    });
  } catch (error) {
    console.error('Monetization summary failed:', error);
    res.status(500).json({ error: 'Failed to load monetization summary.' });
  }
});

// Submit identity verification & accept VIBER monetization policies
router.post('/monetization/verify-identity', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const body = req.body as {
      country?: string;
      fullLegalName?: string;
      documentType?: string;
      last4Id?: string;
      acceptPolicy?: boolean;
    };

    const country =
      typeof body.country === 'string' && /^[A-Za-z]{2}$/.test(body.country.trim())
        ? body.country.trim().toUpperCase()
        : user.country;
    const fullLegalName =
      typeof body.fullLegalName === 'string' ? body.fullLegalName.trim().slice(0, 100) : '';
    const documentType =
      typeof body.documentType === 'string' ? body.documentType.trim().slice(0, 60) : 'National ID';
    const last4 =
      typeof body.last4Id === 'string'
        ? body.last4Id.replace(/[^A-Za-z0-9]/g, '').slice(-4)
        : '';
    const acceptPolicy = Boolean(body.acceptPolicy);

    if (!fullLegalName || last4.length < 2) {
      res.status(400).json({
        error: 'Legal name and the last 4 characters of your government ID are required.',
      });
      return;
    }
    if (!acceptPolicy) {
      res.status(400).json({
        error: 'You must agree to VIBER Monetization & Copyright Policies.',
      });
      return;
    }

    const docSummary = `${documentType} (${fullLegalName}) ••••${last4}`;
    const [updated] = await db
      .update(users)
      .set({
        country,
        identityVerificationStatus: 'pending',
        identityDocSummary: docSummary,
        monetizationPolicyAccepted: true,
      })
      .where(eq(users.id, user.id))
      .returning();

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Identity verification submit failed:', error);
    res.status(500).json({ error: 'Failed to submit identity verification.' });
  }
});

// Apply for Monetization (strictly enforces gates, never auto-grants)
router.post('/monetization/apply', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const body = req.body as { payoutMethod?: string; acceptPolicy?: boolean };
    const snapshot = await getCreatorEligibilitySnapshot(user.id);

    if (!snapshot.gates.isGoodStanding) {
      res.status(403).json({ error: 'Account must be in good standing to apply.' });
      return;
    }
    if (!snapshot.gates.hasMinSubscribers) {
      res.status(400).json({
        error: `Minimum ${snapshot.minSubscribersRequired.toLocaleString()} subscribers required. You currently have ${snapshot.subscribersCount.toLocaleString()}.`,
      });
      return;
    }
    if (
      snapshot.user?.identityVerificationStatus === 'unverified' ||
      snapshot.user?.identityVerificationStatus === 'rejected'
    ) {
      res.status(400).json({
        error: 'Complete identity & tax verification before applying for monetization.',
      });
      return;
    }
    if (!snapshot.gates.hasPolicyAccepted && !body.acceptPolicy) {
      res.status(400).json({
        error: 'Accept VIBER monetization policies before applying.',
      });
      return;
    }

    const payoutMethod =
      typeof body.payoutMethod === 'string' && body.payoutMethod.trim()
        ? body.payoutMethod.trim().slice(0, 120)
        : user.payoutMethod;

    if (!payoutMethod) {
      res.status(400).json({ error: 'Add or select a payout method before applying.' });
      return;
    }

    // Never auto-grant monetizationEligible = true here; only mark pending for admin review
    const [updated] = await db
      .update(users)
      .set({
        monetizationStatus: 'pending',
        monetizationPolicyAccepted: true,
        payoutMethod,
      })
      .where(eq(users.id, user.id))
      .returning();

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Monetization apply failed:', error);
    res.status(500).json({ error: 'Failed to submit monetization application.' });
  }
});

// 2. SAVED PAYMENT METHODS & COUNTRY-AWARE WITHDRAWALS
router.get('/withdrawals/methods', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const methods = await db
      .select({
        id: creatorPaymentMethods.id,
        method: creatorPaymentMethods.method,
        countryCode: creatorPaymentMethods.countryCode,
        accountLabel: creatorPaymentMethods.accountLabel,
        accountDetailsMasked: creatorPaymentMethods.accountDetailsMasked,
        isDefault: creatorPaymentMethods.isDefault,
        isVerified: creatorPaymentMethods.isVerified,
        createdAt: creatorPaymentMethods.createdAt,
      })
      .from(creatorPaymentMethods)
      .where(eq(creatorPaymentMethods.userId, req.dbUser!.id))
      .orderBy(desc(creatorPaymentMethods.isDefault), desc(creatorPaymentMethods.createdAt));

    res.json({ methods });
  } catch (error) {
    console.error('Failed to list payment methods:', error);
    res.status(500).json({ error: 'Failed to load payment methods.' });
  }
});

router.post('/withdrawals/methods', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const user = req.dbUser!;
    const body = req.body as {
      method?: string;
      countryCode?: string;
      accountLabel?: string;
      accountDetails?: string;
      isDefault?: boolean;
    };

    const method = SUPPORTED_PAYOUT_METHODS.find((m) => m === body.method);
    if (!method) {
      res.status(400).json({ error: 'Unsupported payment method.' });
      return;
    }

    const countryCode =
      typeof body.countryCode === 'string' && /^[A-Za-z]{2}$/.test(body.countryCode.trim())
        ? body.countryCode.trim().toUpperCase()
        : user.country || 'US';

    const [gateway] = await db
      .select()
      .from(paymentGateways)
      .where(eq(paymentGateways.gateway, method))
      .limit(1);

    if (!gateway || !gateway.isEnabled) {
      res.status(400).json({ error: `${method} is currently disabled by administrators.` });
      return;
    }
    if (!isCountrySupported(gateway.supportedCountries, countryCode)) {
      res.status(400).json({
        error: `${method} is not permitted for country ${countryCode}. Supported: ${gateway.supportedCountries}.`,
      });
      return;
    }

    const accountLabel =
      typeof body.accountLabel === 'string' ? body.accountLabel.trim().slice(0, 80) : '';
    const accountDetails =
      typeof body.accountDetails === 'string' ? body.accountDetails.trim().slice(0, 200) : '';

    if (!accountLabel || accountDetails.length < 4) {
      res.status(400).json({ error: 'Enter an account label and valid payment destination.' });
      return;
    }

    if (body.isDefault) {
      await db
        .update(creatorPaymentMethods)
        .set({ isDefault: false })
        .where(eq(creatorPaymentMethods.userId, user.id));
    }

    const masked = maskDetail(method, accountDetails);
    const encrypted = encryptDetail(accountDetails);

    const [saved] = await db
      .insert(creatorPaymentMethods)
      .values({
        userId: user.id,
        method,
        countryCode,
        accountLabel,
        accountDetailsMasked: masked,
        accountDetailsEncrypted: encrypted,
        isDefault: Boolean(body.isDefault),
        isVerified: true,
      })
      .returning({
        id: creatorPaymentMethods.id,
        method: creatorPaymentMethods.method,
        countryCode: creatorPaymentMethods.countryCode,
        accountLabel: creatorPaymentMethods.accountLabel,
        accountDetailsMasked: creatorPaymentMethods.accountDetailsMasked,
        isDefault: creatorPaymentMethods.isDefault,
        isVerified: creatorPaymentMethods.isVerified,
        createdAt: creatorPaymentMethods.createdAt,
      });

    // Sync user country & default payoutMethod label cleanly
    await db
      .update(users)
      .set({
        country: countryCode,
        payoutMethod: body.isDefault || !user.payoutMethod ? `${method} (${masked})` : user.payoutMethod,
      })
      .where(eq(users.id, user.id));

    res.status(201).json({ method: saved });
  } catch (error) {
    console.error('Save payment method failed:', error);
    res.status(500).json({ error: 'Failed to save payment method.' });
  }
});

router.delete('/withdrawals/methods/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    await db
      .delete(creatorPaymentMethods)
      .where(and(eq(creatorPaymentMethods.id, id), eq(creatorPaymentMethods.userId, req.dbUser!.id)));
    res.json({ deleted: true });
  } catch (error) {
    console.error('Delete payment method failed:', error);
    res.status(500).json({ error: 'Failed to remove payment method.' });
  }
});

router.post('/monetization/withdraw', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const user = req.dbUser!;
    if (!user.monetizationEligible || user.monetizationStatus !== 'approved') {
      res.status(403).json({
        error: 'Your channel must pass eligibility checks and administrator approval before withdrawing.',
      });
      return;
    }

    const body = req.body as {
      amountCents?: number;
      paymentMethodId?: number;
      payoutMethod?: string;
      payoutDestination?: string;
    };

    const amountCents = Math.floor(Number(body.amountCents) || 0);
    let payoutMethod = typeof body.payoutMethod === 'string' ? body.payoutMethod.trim() : '';
    let payoutDestination =
      typeof body.payoutDestination === 'string' ? body.payoutDestination.trim() : '';

    if (body.paymentMethodId) {
      const [savedMethod] = await db
        .select()
        .from(creatorPaymentMethods)
        .where(
          and(
            eq(creatorPaymentMethods.id, Number(body.paymentMethodId)),
            eq(creatorPaymentMethods.userId, user.id),
          ),
        )
        .limit(1);
      if (!savedMethod) {
        res.status(404).json({ error: 'Selected saved payment method not found.' });
        return;
      }
      payoutMethod = savedMethod.method;
      payoutDestination = `${savedMethod.accountLabel} (${savedMethod.accountDetailsMasked})`;
    }

    const [gateway] = await db
      .select()
      .from(paymentGateways)
      .where(eq(paymentGateways.gateway, payoutMethod))
      .limit(1);

    if (!gateway || !gateway.isEnabled) {
      res.status(400).json({ error: `${payoutMethod || 'Gateway'} is currently disabled.` });
      return;
    }

    if (!isCountrySupported(gateway.supportedCountries, user.country || 'US')) {
      res.status(400).json({
        error: `${payoutMethod} is not available in country ${user.country}.`,
      });
      return;
    }

    const globalMinCents = Number(
      await getSettingValue('min_withdrawal_cents', '2500'),
    );
    const effectiveMin = Math.max(globalMinCents, gateway.minWithdrawalCents);

    if (amountCents < effectiveMin) {
      res.status(400).json({
        error: `Minimum withdrawal for ${payoutMethod} is $${(effectiveMin / 100).toFixed(2)}.`,
      });
      return;
    }
    if (!payoutDestination) {
      res.status(400).json({ error: 'Payout destination is required.' });
      return;
    }

    const ledger = await db
      .select()
      .from(revenueLedger)
      .where(eq(revenueLedger.creatorId, user.id));
    const existingWithdrawals = await db
      .select()
      .from(withdrawalRequests)
      .where(eq(withdrawalRequests.creatorId, user.id));

    const verifiedCents = ledger
      .filter((l) => l.status === 'verified')
      .reduce((s, l) => s + l.amountCents, 0);
    const claimedCents = existingWithdrawals
      .filter((w) => w.status !== 'rejected')
      .reduce((s, w) => s + w.amountCents, 0);

    if (amountCents > verifiedCents - claimedCents) {
      res.status(400).json({ error: 'Insufficient confirmed balance for this withdrawal.' });
      return;
    }

    const [created] = await db
      .insert(withdrawalRequests)
      .values({
        creatorId: user.id,
        amountCents,
        payoutMethod,
        payoutDestination,
        status: 'pending',
      })
      .returning();

    await db.insert(paymentTransactions).values({
      userId: user.id,
      direction: 'withdrawal',
      gateway: payoutMethod,
      externalRef: `wd_${created.id}_${crypto.randomBytes(4).toString('hex')}`,
      amountCents,
      currency: 'USD',
      status: 'pending',
      webhookVerified: false,
      metadataJson: JSON.stringify({ withdrawalId: created.id, destination: payoutDestination }),
    });

    res.status(201).json({ withdrawal: created });
  } catch (error) {
    console.error('Withdrawal request failed:', error);
    res.status(500).json({ error: 'Failed to submit withdrawal request.' });
  }
});

// 3. VIBER BOOST SYSTEM (PAID VIDEO PROMOTION WITH ANTI-FRAUD)
router.get('/boost/packages', async (_req, res) => {
  try {
    await ensureSeeded();
    const pkgs = await db
      .select()
      .from(boostPackages)
      .where(eq(boostPackages.isActive, true))
      .orderBy(boostPackages.priceCents);
    res.json({ packages: pkgs });
  } catch (error) {
    console.error('Failed to list boost packages:', error);
    res.status(500).json({ error: 'Failed to load VIBER BOOST packages.' });
  }
});

router.get('/boost/promoted', optionalAuth, async (_req, res) => {
  try {
    await ensureSeeded();
    const now = new Date();
    const activeRows = await db
      .select({
        campaignId: videoBoostCampaigns.id,
        targetAudience: videoBoostCampaigns.targetAudience,
        targetCountry: videoBoostCampaigns.targetCountry,
        endsAt: videoBoostCampaigns.endsAt,
        id: mediaItems.id,
        creatorId: mediaItems.creatorId,
        mediaType: mediaItems.mediaType,
        title: mediaItems.title,
        description: mediaItems.description,
        category: mediaItems.category,
        genre: mediaItems.genre,
        artistName: mediaItems.artistName,
        featuringArtists: mediaItems.featuringArtists,
        releaseDate: mediaItems.releaseDate,
        mediaUrl: mediaItems.mediaUrl,
        audioUrl: mediaItems.audioUrl,
        thumbnailUrl: mediaItems.thumbnailUrl,
        durationSeconds: mediaItems.durationSeconds,
        viewsCount: mediaItems.viewsCount,
        likesCount: mediaItems.likesCount,
        dislikesCount: mediaItems.dislikesCount,
        moderationStatus: mediaItems.moderationStatus,
        isAdEnabled: mediaItems.isAdEnabled,
        createdAt: mediaItems.createdAt,
        creatorName: users.displayName,
        creatorUsername: users.username,
        creatorAvatar: users.avatarUrl,
        creatorVerified: users.isVerified,
      })
      .from(videoBoostCampaigns)
      .innerJoin(mediaItems, eq(videoBoostCampaigns.mediaItemId, mediaItems.id))
      .innerJoin(users, eq(mediaItems.creatorId, users.id))
      .where(
        and(
          eq(videoBoostCampaigns.status, 'active'),
          eq(videoBoostCampaigns.paymentStatus, 'verified'),
          eq(mediaItems.moderationStatus, 'approved'),
        ),
      )
      .orderBy(desc(videoBoostCampaigns.createdAt))
      .limit(8);

    const valid = activeRows.filter((r) => !r.endsAt || new Date(r.endsAt) > now);
    res.json({ promoted: valid });
  } catch (error) {
    console.error('Promoted videos query failed:', error);
    res.status(500).json({ error: 'Failed to load promoted videos.' });
  }
});

router.get('/boost/campaigns', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const campaigns = await db
      .select({
        id: videoBoostCampaigns.id,
        creatorId: videoBoostCampaigns.creatorId,
        mediaItemId: videoBoostCampaigns.mediaItemId,
        packageId: videoBoostCampaigns.packageId,
        title: videoBoostCampaigns.title,
        budgetCents: videoBoostCampaigns.budgetCents,
        targetViews: videoBoostCampaigns.targetViews,
        durationHours: videoBoostCampaigns.durationHours,
        targetAudience: videoBoostCampaigns.targetAudience,
        targetCountry: videoBoostCampaigns.targetCountry,
        paymentGateway: videoBoostCampaigns.paymentGateway,
        paymentStatus: videoBoostCampaigns.paymentStatus,
        status: videoBoostCampaigns.status,
        impressionsCount: videoBoostCampaigns.impressionsCount,
        legitimateViewsCount: videoBoostCampaigns.legitimateViewsCount,
        engagementCount: videoBoostCampaigns.engagementCount,
        suspiciousEventsCount: videoBoostCampaigns.suspiciousEventsCount,
        underdeliveryPolicy: videoBoostCampaigns.underdeliveryPolicy,
        startsAt: videoBoostCampaigns.startsAt,
        endsAt: videoBoostCampaigns.endsAt,
        adminNote: videoBoostCampaigns.adminNote,
        createdAt: videoBoostCampaigns.createdAt,
        mediaTitle: mediaItems.title,
        mediaThumbnail: mediaItems.thumbnailUrl,
        mediaType: mediaItems.mediaType,
      })
      .from(videoBoostCampaigns)
      .innerJoin(mediaItems, eq(videoBoostCampaigns.mediaItemId, mediaItems.id))
      .where(eq(videoBoostCampaigns.creatorId, req.dbUser!.id))
      .orderBy(desc(videoBoostCampaigns.createdAt));

    res.json({
      campaigns,
      adCreditCents: req.dbUser!.adCreditCents,
    });
  } catch (error) {
    console.error('Creator boost campaigns load failed:', error);
    res.status(500).json({ error: 'Failed to load boost campaigns.' });
  }
});

// Create a VIBER BOOST campaign (server derives price & target strictly from DB package)
router.post('/boost/campaigns', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const user = req.dbUser!;
    const body = req.body as {
      mediaItemId?: number;
      packageId?: number;
      targetAudience?: string;
      targetCountry?: string;
      paymentGateway?: string;
      paymentMode?: 'ad_credit' | 'gateway_checkout';
    };

    const mediaItemId = Number(body.mediaItemId);
    const packageId = Number(body.packageId);
    if (!Number.isInteger(mediaItemId) || !Number.isInteger(packageId)) {
      res.status(400).json({ error: 'Select a video and a boost package.' });
      return;
    }

    const [media] = await db
      .select()
      .from(mediaItems)
      .where(and(eq(mediaItems.id, mediaItemId), eq(mediaItems.creatorId, user.id)))
      .limit(1);
    if (!media) {
      res.status(404).json({ error: 'Selected video not found on your channel.' });
      return;
    }

    const [pkg] = await db
      .select()
      .from(boostPackages)
      .where(and(eq(boostPackages.id, packageId), eq(boostPackages.isActive, true)))
      .limit(1);
    if (!pkg) {
      res.status(404).json({ error: 'Selected VIBER BOOST package is unavailable.' });
      return;
    }

    const targetAudience =
      typeof body.targetAudience === 'string' && body.targetAudience.trim()
        ? body.targetAudience.trim().slice(0, 120)
        : 'All Music & Video Fans';
    const targetCountry =
      typeof body.targetCountry === 'string' && body.targetCountry.trim()
        ? body.targetCountry.trim().slice(0, 80)
        : 'Global';

    const autoApprove = (await getSettingValue('boost_auto_approve', 'false')) === 'true';
    const underdeliveryPolicy = await getSettingValue('boost_underdelivery_policy', 'ad_credit');

    if (body.paymentMode === 'ad_credit') {
      if (user.adCreditCents < pkg.priceCents) {
        res.status(400).json({
          error: `Insufficient ad credits ($${(user.adCreditCents / 100).toFixed(2)} available, $${(pkg.priceCents / 100).toFixed(2)} required).`,
        });
        return;
      }

      const now = new Date();
      const endsAt = new Date(now.getTime() + pkg.durationHours * 3600 * 1000);

      await db
        .update(users)
        .set({ adCreditCents: sql`MAX(0, ${users.adCreditCents} - ${pkg.priceCents})` })
        .where(eq(users.id, user.id));

      const [campaign] = await db
        .insert(videoBoostCampaigns)
        .values({
          creatorId: user.id,
          mediaItemId: media.id,
          packageId: pkg.id,
          title: `${pkg.name} · ${media.title.slice(0, 80)}`,
          budgetCents: pkg.priceCents,
          targetViews: pkg.targetViews,
          durationHours: pkg.durationHours,
          targetAudience,
          targetCountry,
          paymentGateway: 'AdCredit',
          paymentStatus: 'verified',
          status: autoApprove ? 'active' : 'pending_approval',
          underdeliveryPolicy,
          startsAt: autoApprove ? now : null,
          endsAt: autoApprove ? endsAt : null,
        })
        .returning();

      await db.insert(paymentTransactions).values({
        userId: user.id,
        direction: 'boost_payment',
        gateway: 'AdCredit',
        externalRef: `adc_${campaign.id}_${crypto.randomBytes(4).toString('hex')}`,
        amountCents: pkg.priceCents,
        currency: 'USD',
        status: 'verified',
        webhookVerified: true,
        metadataJson: JSON.stringify({ campaignId: campaign.id, packageName: pkg.name }),
      });

      res.status(201).json({
        campaign,
        paymentVerified: true,
        checkoutSession: null,
      });
      return;
    }

    // Gateway Checkout flow: creates pending_payment record awaiting verified webhook/settlement
    const gatewayName =
      typeof body.paymentGateway === 'string' &&
      SUPPORTED_PAYOUT_METHODS.includes(
        body.paymentGateway as (typeof SUPPORTED_PAYOUT_METHODS)[number],
      )
        ? body.paymentGateway
        : 'Stripe';

    const [gateway] = await db
      .select()
      .from(paymentGateways)
      .where(eq(paymentGateways.gateway, gatewayName))
      .limit(1);

    if (!gateway || !gateway.isEnabled) {
      res.status(400).json({ error: `${gatewayName} checkout is currently disabled.` });
      return;
    }

    const externalRef = `vboost_${crypto.randomBytes(10).toString('hex')}`;
    const [campaign] = await db
      .insert(videoBoostCampaigns)
      .values({
        creatorId: user.id,
        mediaItemId: media.id,
        packageId: pkg.id,
        title: `${pkg.name} · ${media.title.slice(0, 80)}`,
        budgetCents: pkg.priceCents,
        targetViews: pkg.targetViews,
        durationHours: pkg.durationHours,
        targetAudience,
        targetCountry,
        paymentGateway: gatewayName,
        paymentStatus: 'unpaid',
        status: 'pending_payment',
        underdeliveryPolicy,
      })
      .returning();

    await db.insert(paymentTransactions).values({
      userId: user.id,
      direction: 'boost_payment',
      gateway: gatewayName,
      externalRef,
      amountCents: pkg.priceCents,
      currency: 'USD',
      status: 'pending',
      webhookVerified: false,
      metadataJson: JSON.stringify({ campaignId: campaign.id, packageName: pkg.name }),
    });

    const providerConfigured = Boolean(
      gateway.envVarName &&
        process.env[gateway.envVarName] &&
        process.env[gateway.envVarName]!.trim(),
    );

    res.status(201).json({
      campaign,
      paymentVerified: false,
      checkoutSession: {
        reference: externalRef,
        gateway: gatewayName,
        amountCents: pkg.priceCents,
        providerConfigured,
        message: providerConfigured
          ? `Checkout reference ${externalRef} created. Activation occurs automatically once ${gatewayName} webhook verification confirms payment.`
          : `Checkout reference ${externalRef} created and awaiting verified payment confirmation (${gatewayName} server key not yet configured, or admin verification for manual settlement).`,
      },
    });
  } catch (error) {
    console.error('Create boost campaign failed:', error);
    res.status(500).json({ error: 'Failed to create VIBER BOOST campaign.' });
  }
});

// Server-Side Payment Webhook Endpoint (HMAC-SHA256 verified, never trusts unverified client requests)
router.post('/webhooks/payments/:provider', async (req, res) => {
  try {
    const provider = String(req.params['provider'] ?? '').toLowerCase();
    const secretEnvMap: Record<string, string> = {
      stripe: 'STRIPE_WEBHOOK_SECRET',
      paypal: 'PAYPAL_WEBHOOK_SECRET',
      ecocash: 'ECOCASH_WEBHOOK_SECRET',
      onemoney: 'ONEMONEY_WEBHOOK_SECRET',
    };
    const envName = secretEnvMap[provider];
    const secret = envName ? process.env[envName]?.trim() : '';

    if (!secret) {
      res.status(401).json({
        error: `Webhook rejected: ${envName || 'provider'} webhook secret is not configured on server.`,
      });
      return;
    }

    const signatureHeader = String(
      req.headers['x-viber-signature'] ||
        req.headers['stripe-signature'] ||
        '',
    ).trim();

    if (!signatureHeader) {
      res.status(401).json({ error: 'Missing webhook signature header.' });
      return;
    }

    const payloadRaw = JSON.stringify(req.body ?? {});
    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(payloadRaw)
      .digest('hex');

    const sigBuf = Buffer.from(signatureHeader.replace(/^sha256=/, ''), 'utf8');
    const expBuf = Buffer.from(expectedHmac, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const body = req.body as {
      externalRef?: string;
      event?: string;
      campaignId?: number;
    };

    const externalRef = typeof body.externalRef === 'string' ? body.externalRef.trim() : '';
    if (!externalRef) {
      res.status(400).json({ error: 'externalRef is required.' });
      return;
    }

    const [tx] = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.externalRef, externalRef))
      .limit(1);
    if (!tx) {
      res.status(404).json({ error: 'Transaction reference not found.' });
      return;
    }

    await db
      .update(paymentTransactions)
      .set({ status: 'verified', webhookVerified: true })
      .where(eq(paymentTransactions.id, tx.id));

    let campaignId = body.campaignId;
    if (!campaignId) {
      try {
        const meta = JSON.parse(tx.metadataJson) as { campaignId?: number };
        campaignId = meta.campaignId;
      } catch {
        // ignore
      }
    }

    if (campaignId) {
      const autoApprove = (await getSettingValue('boost_auto_approve', 'false')) === 'true';
      const [camp] = await db
        .select()
        .from(videoBoostCampaigns)
        .where(eq(videoBoostCampaigns.id, campaignId))
        .limit(1);
      if (camp) {
        const now = new Date();
        const endsAt = new Date(now.getTime() + camp.durationHours * 3600 * 1000);
        await db
          .update(videoBoostCampaigns)
          .set({
            paymentStatus: 'verified',
            status: autoApprove ? 'active' : 'pending_approval',
            startsAt: autoApprove ? now : null,
            endsAt: autoApprove ? endsAt : null,
            updatedAt: now,
          })
          .where(eq(videoBoostCampaigns.id, camp.id));
      }
    }

    res.json({ verified: true, externalRef });
  } catch (error) {
    console.error('Payment webhook error:', error);
    res.status(500).json({ error: 'Webhook processing error.' });
  }
});

// Anti-Fraud Real Viewer Tracking for Promoted Boost Campaigns
router.post('/boost/campaigns/:id/track', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const campaignId = Number(req.params['id']);
    const body = req.body as { eventType?: 'impression' | 'view' | 'engagement' };
    const eventType =
      body.eventType === 'view' || body.eventType === 'engagement'
        ? body.eventType
        : 'impression';

    const [campaign] = await db
      .select()
      .from(videoBoostCampaigns)
      .where(eq(videoBoostCampaigns.id, campaignId))
      .limit(1);

    if (!campaign || campaign.status !== 'active' || campaign.paymentStatus !== 'verified') {
      res.status(404).json({ error: 'Active boosted campaign not found.' });
      return;
    }

    const now = new Date();
    if (campaign.endsAt && new Date(campaign.endsAt) <= now) {
      await db
        .update(videoBoostCampaigns)
        .set({ status: 'expired', updatedAt: now })
        .where(eq(videoBoostCampaigns.id, campaign.id));
      res.json({ recorded: false, reason: 'expired' });
      return;
    }

    const ua = String(req.headers['user-agent'] || '');
    const ip = String(req.ip || 'unknown');
    const viewerHash = crypto
      .createHash('sha256')
      .update(`${ip}|${ua}|${req.dbUser?.id ?? 'guest'}`)
      .digest('hex');

    // Suspicious traffic check: automated UA or >5 events in 60s
    const oneMinuteAgo = new Date(now.getTime() - 60 * 1000);
    const [recentBurst] = await db
      .select({ total: count() })
      .from(boostEvents)
      .where(
        and(
          eq(boostEvents.campaignId, campaignId),
          eq(boostEvents.viewerHash, viewerHash),
          gte(boostEvents.createdAt, oneMinuteAgo),
        ),
      );

    const looksAutomated = /bot|crawler|spider|curl|wget|headless/i.test(ua);
    const isRateBurst = Number(recentBurst?.total ?? 0) >= 5;
    const isSuspicious = looksAutomated || isRateBurst;

    if (isSuspicious) {
      await db.insert(boostEvents).values({
        campaignId,
        viewerUserId: req.dbUser?.id ?? null,
        viewerHash,
        eventType,
        isSuspicious: true,
        suspicionReason: looksAutomated ? 'automated_user_agent' : 'burst_rate_limit',
      });
      await db
        .update(videoBoostCampaigns)
        .set({
          suspiciousEventsCount: sql`${videoBoostCampaigns.suspiciousEventsCount} + 1`,
          updatedAt: now,
        })
        .where(eq(videoBoostCampaigns.id, campaignId));
      res.json({ recorded: false, filteredAsSuspicious: true });
      return;
    }

    // Deduplicate views per viewer within 6 hours so page reloads cannot inflate boosted counts
    if (eventType === 'view') {
      const sixHoursAgo = new Date(now.getTime() - 6 * 3600 * 1000);
      const [dupView] = await db
        .select({ total: count() })
        .from(boostEvents)
        .where(
          and(
            eq(boostEvents.campaignId, campaignId),
            eq(boostEvents.viewerHash, viewerHash),
            eq(boostEvents.eventType, 'view'),
            gte(boostEvents.createdAt, sixHoursAgo),
          ),
        );
      if (Number(dupView?.total ?? 0) > 0) {
        res.json({ recorded: false, deduplicated: true });
        return;
      }
    }

    await db.insert(boostEvents).values({
      campaignId,
      viewerUserId: req.dbUser?.id ?? null,
      viewerHash,
      eventType,
      isSuspicious: false,
    });

    if (eventType === 'impression') {
      await db
        .update(videoBoostCampaigns)
        .set({
          updatedAt: now,
          impressionsCount: sql`${videoBoostCampaigns.impressionsCount} + 1`,
        })
        .where(eq(videoBoostCampaigns.id, campaignId));
    } else if (eventType === 'view') {
      await db
        .update(videoBoostCampaigns)
        .set({
          updatedAt: now,
          legitimateViewsCount: sql`${videoBoostCampaigns.legitimateViewsCount} + 1`,
          ...(campaign.legitimateViewsCount + 1 >= campaign.targetViews
            ? { status: 'completed' }
            : {}),
        })
        .where(eq(videoBoostCampaigns.id, campaignId));
    } else {
      await db
        .update(videoBoostCampaigns)
        .set({
          updatedAt: now,
          engagementCount: sql`${videoBoostCampaigns.engagementCount} + 1`,
        })
        .where(eq(videoBoostCampaigns.id, campaignId));
    }

    res.json({ recorded: true, eventType });
  } catch (error) {
    console.error('Track boost event failed:', error);
    res.status(500).json({ error: 'Failed to track boost event.' });
  }
});

// 4. ADMIN MONETIZATION, BOOST, GATEWAY & FINANCIAL REPORTS APIs
router.get('/admin/monetization-boost', requireAuth, requireAdmin, async (_req, res) => {
  try {
    await ensureSeeded();

    const [
      packages,
      campaigns,
      suspiciousEvents,
      gateways,
      transactions,
      allUsers,
      subCounts,
      watchStats,
    ] = await Promise.all([
      db.select().from(boostPackages).orderBy(boostPackages.priceCents),
      db
        .select({
          id: videoBoostCampaigns.id,
          creatorId: videoBoostCampaigns.creatorId,
          mediaItemId: videoBoostCampaigns.mediaItemId,
          packageId: videoBoostCampaigns.packageId,
          title: videoBoostCampaigns.title,
          budgetCents: videoBoostCampaigns.budgetCents,
          targetViews: videoBoostCampaigns.targetViews,
          durationHours: videoBoostCampaigns.durationHours,
          targetAudience: videoBoostCampaigns.targetAudience,
          targetCountry: videoBoostCampaigns.targetCountry,
          paymentGateway: videoBoostCampaigns.paymentGateway,
          paymentStatus: videoBoostCampaigns.paymentStatus,
          status: videoBoostCampaigns.status,
          impressionsCount: videoBoostCampaigns.impressionsCount,
          legitimateViewsCount: videoBoostCampaigns.legitimateViewsCount,
          engagementCount: videoBoostCampaigns.engagementCount,
          suspiciousEventsCount: videoBoostCampaigns.suspiciousEventsCount,
          underdeliveryPolicy: videoBoostCampaigns.underdeliveryPolicy,
          startsAt: videoBoostCampaigns.startsAt,
          endsAt: videoBoostCampaigns.endsAt,
          adminNote: videoBoostCampaigns.adminNote,
          createdAt: videoBoostCampaigns.createdAt,
          creatorName: users.displayName,
          creatorEmail: users.email,
          mediaTitle: mediaItems.title,
        })
        .from(videoBoostCampaigns)
        .innerJoin(users, eq(videoBoostCampaigns.creatorId, users.id))
        .innerJoin(mediaItems, eq(videoBoostCampaigns.mediaItemId, mediaItems.id))
        .orderBy(desc(videoBoostCampaigns.createdAt)),
      db
        .select({
          id: boostEvents.id,
          campaignId: boostEvents.campaignId,
          eventType: boostEvents.eventType,
          suspicionReason: boostEvents.suspicionReason,
          viewerHash: boostEvents.viewerHash,
          createdAt: boostEvents.createdAt,
          campaignTitle: videoBoostCampaigns.title,
        })
        .from(boostEvents)
        .innerJoin(videoBoostCampaigns, eq(boostEvents.campaignId, videoBoostCampaigns.id))
        .where(eq(boostEvents.isSuspicious, true))
        .orderBy(desc(boostEvents.createdAt))
        .limit(30),
      db.select().from(paymentGateways).orderBy(paymentGateways.id),
      db
        .select({
          id: paymentTransactions.id,
          userId: paymentTransactions.userId,
          direction: paymentTransactions.direction,
          gateway: paymentTransactions.gateway,
          externalRef: paymentTransactions.externalRef,
          amountCents: paymentTransactions.amountCents,
          currency: paymentTransactions.currency,
          status: paymentTransactions.status,
          webhookVerified: paymentTransactions.webhookVerified,
          createdAt: paymentTransactions.createdAt,
          userName: users.displayName,
          userEmail: users.email,
        })
        .from(paymentTransactions)
        .innerJoin(users, eq(paymentTransactions.userId, users.id))
        .orderBy(desc(paymentTransactions.createdAt))
        .limit(80),
      db.select().from(users).orderBy(desc(users.createdAt)),
      db
        .select({
          creatorId: subscriptions.creatorId,
          total: count(),
        })
        .from(subscriptions)
        .groupBy(subscriptions.creatorId),
      db
        .select({
          creatorId: mediaItems.creatorId,
          totalSeconds: sql<number>`COALESCE(SUM(${watchHistory.watchedSeconds}), 0)`,
        })
        .from(watchHistory)
        .innerJoin(mediaItems, eq(watchHistory.mediaItemId, mediaItems.id))
        .groupBy(mediaItems.creatorId),
    ]);

    const minSubs = Number(await getSettingValue('min_monetization_subs', '1000'));
    const subsMap = new Map(subCounts.map((s) => [s.creatorId, Number(s.total) || 0]));
    const watchMap = new Map(
      watchStats.map((w) => [w.creatorId, Number(((Number(w.totalSeconds) || 0) / 3600).toFixed(2))]),
    );

    const monetizationReviews = allUsers.map((u) => {
      const subs = subsMap.get(u.id) ?? 0;
      return {
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        username: u.username,
        country: u.country,
        isSuspended: u.isSuspended,
        subscribersCount: subs,
        minSubscribersRequired: minSubs,
        eligibleWatchHours: watchMap.get(u.id) ?? 0,
        identityVerificationStatus: u.identityVerificationStatus,
        identityDocSummary: u.identityDocSummary,
        monetizationPolicyAccepted: u.monetizationPolicyAccepted,
        monetizationEligible: u.monetizationEligible,
        monetizationStatus: u.monetizationStatus,
        payoutMethod: u.payoutMethod,
        adCreditCents: u.adCreditCents,
        meetsAllGates:
          subs >= minSubs &&
          !u.isSuspended &&
          u.identityVerificationStatus === 'verified' &&
          u.monetizationPolicyAccepted,
      };
    });

    const totalBoostRevenueCents = campaigns
      .filter((c) => c.paymentStatus === 'verified')
      .reduce((sum, c) => sum + c.budgetCents, 0);

    res.json({
      packages,
      campaigns,
      suspiciousEvents,
      gateways: gateways.map((g) => ({
        ...g,
        secretConfigured:
          !g.envVarName ||
          Boolean(process.env[g.envVarName] && process.env[g.envVarName]!.trim()),
      })),
      transactions,
      monetizationReviews,
      totalBoostRevenueCents,
    });
  } catch (error) {
    console.error('Admin monetization-boost overview failed:', error);
    res.status(500).json({ error: 'Failed to load boost and monetization admin data.' });
  }
});

// Admin CRUD for Boost Packages
router.post('/admin/boost/packages', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      name?: string;
      priceCents?: number;
      targetViews?: number;
      durationHours?: number;
      description?: string;
    };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const priceCents = Math.max(100, Math.floor(Number(body.priceCents) || 100));
    const targetViews = Math.max(100, Math.floor(Number(body.targetViews) || 5000));
    const durationHours = Math.max(1, Math.floor(Number(body.durationHours) || 12));
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '';

    if (!name) {
      res.status(400).json({ error: 'Package name is required.' });
      return;
    }

    const [created] = await db
      .insert(boostPackages)
      .values({ name, priceCents, targetViews, durationHours, description, isActive: true })
      .returning();

    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'create_boost_package',
      targetType: 'boost_package',
      targetId: created.id,
      summary: `Created boost package "${created.name}"`,
      ipAddress: String(req.ip || ''),
    });

    res.status(201).json({ package: created });
  } catch (error) {
    console.error('Create boost package failed:', error);
    res.status(500).json({ error: 'Failed to create boost package.' });
  }
});

router.patch('/admin/boost/packages/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body as {
      name?: string;
      priceCents?: number;
      targetViews?: number;
      durationHours?: number;
      description?: string;
      isActive?: boolean;
    };
    const updates: Partial<typeof boostPackages.$inferInsert> = {};
    if (typeof body.name === 'string' && body.name.trim()) updates.name = body.name.trim();
    if (typeof body.priceCents === 'number' && body.priceCents >= 100) {
      updates.priceCents = Math.floor(body.priceCents);
    }
    if (typeof body.targetViews === 'number' && body.targetViews >= 100) {
      updates.targetViews = Math.floor(body.targetViews);
    }
    if (typeof body.durationHours === 'number' && body.durationHours >= 1) {
      updates.durationHours = Math.floor(body.durationHours);
    }
    if (typeof body.description === 'string') updates.description = body.description.trim();
    if (typeof body.isActive === 'boolean') updates.isActive = body.isActive;

    const [updated] = await db
      .update(boostPackages)
      .set(updates)
      .where(eq(boostPackages.id, id))
      .returning();
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_boost_package',
      targetType: 'boost_package',
      targetId: id,
      summary: `Updated boost package #${id}`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ package: updated });
  } catch (error) {
    console.error('Update boost package failed:', error);
    res.status(500).json({ error: 'Failed to update boost package.' });
  }
});

router.delete('/admin/boost/packages/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    await db.delete(boostPackages).where(eq(boostPackages.id, id));
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'delete_boost_package',
      targetType: 'boost_package',
      targetId: id,
      summary: `Deleted boost package #${id}`,
      ipAddress: String(req.ip || ''),
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Delete boost package failed:', error);
    res.status(500).json({ error: 'Failed to delete boost package.' });
  }
});

// Admin approve/reject/pause boost campaign
router.patch('/admin/boost/campaigns/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body as { status?: string; adminNote?: string };
    const [camp] = await db
      .select()
      .from(videoBoostCampaigns)
      .where(eq(videoBoostCampaigns.id, id))
      .limit(1);
    if (!camp) {
      res.status(404).json({ error: 'Boost campaign not found.' });
      return;
    }

    if (body.status === 'active' && camp.paymentStatus !== 'verified') {
      res.status(400).json({
        error: 'Cannot activate an unpaid boost campaign until payment is verified.',
      });
      return;
    }

    const now = new Date();
    const updates: Partial<typeof videoBoostCampaigns.$inferInsert> = {
      updatedAt: now,
    };
    if (
      body.status === 'active' ||
      body.status === 'paused' ||
      body.status === 'rejected' ||
      body.status === 'completed'
    ) {
      updates.status = body.status;
      if (body.status === 'active' && !camp.startsAt) {
        updates.startsAt = now;
        updates.endsAt = new Date(now.getTime() + camp.durationHours * 3600 * 1000);
      }
    }
    if (typeof body.adminNote === 'string') {
      updates.adminNote = body.adminNote.trim().slice(0, 400);
    }

    const [updated] = await db
      .update(videoBoostCampaigns)
      .set(updates)
      .where(eq(videoBoostCampaigns.id, id))
      .returning();

    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_boost_campaign',
      targetType: 'boost_campaign',
      targetId: id,
      summary: `Set boost campaign #${id} status to ${updated.status}`,
      ipAddress: String(req.ip || ''),
    });

    res.json({ campaign: updated });
  } catch (error) {
    console.error('Admin update boost campaign failed:', error);
    res.status(500).json({ error: 'Failed to update boost campaign.' });
  }
});

// Admin under-delivery reconciliation & verified offline settlement
router.post('/admin/boost/campaigns/:id/reconcile', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body as {
      action: 'extend' | 'ad_credit' | 'refund' | 'verify_payment';
      extraHours?: number;
      adminNote?: string;
    };

    const [camp] = await db
      .select()
      .from(videoBoostCampaigns)
      .where(eq(videoBoostCampaigns.id, id))
      .limit(1);
    if (!camp) {
      res.status(404).json({ error: 'Campaign not found.' });
      return;
    }

    const now = new Date();

    if (body.action === 'verify_payment') {
      const endsAt = new Date(now.getTime() + camp.durationHours * 3600 * 1000);
      await db
        .update(paymentTransactions)
        .set({ status: 'verified', webhookVerified: true })
        .where(
          and(
            eq(paymentTransactions.userId, camp.creatorId),
            eq(paymentTransactions.direction, 'boost_payment'),
            eq(paymentTransactions.status, 'pending'),
          ),
        );
      const [updated] = await db
        .update(videoBoostCampaigns)
        .set({
          paymentStatus: 'verified',
          status: 'active',
          startsAt: now,
          endsAt,
          adminNote: body.adminNote?.trim() || 'Payment verified by administrator',
          updatedAt: now,
        })
        .where(eq(videoBoostCampaigns.id, id))
        .returning();
      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: 'verify_boost_payment',
        targetType: 'boost_campaign',
        targetId: id,
        summary: `Verified payment & activated boost campaign #${id}`,
        ipAddress: String(req.ip || ''),
      });
      res.json({ campaign: updated });
      return;
    }

    if (body.action === 'extend') {
      const hours = Math.max(6, Math.min(168, Number(body.extraHours) || 12));
      const base = camp.endsAt && new Date(camp.endsAt) > now ? new Date(camp.endsAt) : now;
      const [updated] = await db
        .update(videoBoostCampaigns)
        .set({
          status: 'active',
          endsAt: new Date(base.getTime() + hours * 3600 * 1000),
          adminNote: body.adminNote?.trim() || `Extended by ${hours}h for under-delivery`,
          updatedAt: now,
        })
        .where(eq(videoBoostCampaigns.id, id))
        .returning();
      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: 'extend_boost_campaign',
        targetType: 'boost_campaign',
        targetId: id,
        summary: `Extended boost campaign #${id} by ${hours}h`,
        ipAddress: String(req.ip || ''),
      });
      res.json({ campaign: updated });
      return;
    }

    if (body.action === 'ad_credit') {
      const deliveryRatio = Math.min(1, camp.legitimateViewsCount / Math.max(1, camp.targetViews));
      const creditCents = Math.max(50, Math.round(camp.budgetCents * (1 - deliveryRatio)));
      await db
        .update(users)
        .set({ adCreditCents: sql`${users.adCreditCents} + ${creditCents}` })
        .where(eq(users.id, camp.creatorId));

      await db.insert(paymentTransactions).values({
        userId: camp.creatorId,
        direction: 'ad_credit',
        gateway: 'AdCredit',
        externalRef: `cred_${camp.id}_${crypto.randomBytes(4).toString('hex')}`,
        amountCents: creditCents,
        currency: 'USD',
        status: 'completed',
        webhookVerified: true,
        metadataJson: JSON.stringify({ campaignId: camp.id, reason: 'underdelivery_credit' }),
      });

      const [updated] = await db
        .update(videoBoostCampaigns)
        .set({
          paymentStatus: 'credited',
          status: 'completed',
          adminNote:
            body.adminNote?.trim() ||
            `Issued $${(creditCents / 100).toFixed(2)} ad credit for shortfall`,
          updatedAt: now,
        })
        .where(eq(videoBoostCampaigns.id, id))
        .returning();
      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: 'credit_boost_campaign',
        targetType: 'boost_campaign',
        targetId: id,
        summary: `Issued $${(creditCents / 100).toFixed(2)} ad credit for boost #${id}`,
        ipAddress: String(req.ip || ''),
      });
      res.json({ campaign: updated, creditCents });
      return;
    }

    if (body.action === 'refund') {
      await db.insert(paymentTransactions).values({
        userId: camp.creatorId,
        direction: 'boost_refund',
        gateway: camp.paymentGateway,
        externalRef: `ref_${camp.id}_${crypto.randomBytes(4).toString('hex')}`,
        amountCents: camp.budgetCents,
        currency: 'USD',
        status: 'refunded',
        webhookVerified: true,
        metadataJson: JSON.stringify({ campaignId: camp.id }),
      });
      const [updated] = await db
        .update(videoBoostCampaigns)
        .set({
          paymentStatus: 'refunded',
          status: 'refunded',
          adminNote: body.adminNote?.trim() || 'Refund processed by administrator',
          updatedAt: now,
        })
        .where(eq(videoBoostCampaigns.id, id))
        .returning();
      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: 'refund_boost_campaign',
        targetType: 'boost_campaign',
        targetId: id,
        summary: `Refunded boost campaign #${id}`,
        ipAddress: String(req.ip || ''),
      });
      res.json({ campaign: updated });
      return;
    }

    res.status(400).json({ error: 'Unknown reconciliation action.' });
  } catch (error) {
    console.error('Reconcile boost campaign failed:', error);
    res.status(500).json({ error: 'Failed to reconcile boost campaign.' });
  }
});

// Admin strict monetization & identity review
router.patch('/admin/monetization/:userId', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params['userId']);
    const body = req.body as {
      action:
        | 'approve_identity'
        | 'reject_identity'
        | 'approve_monetization'
        | 'reject_monetization'
        | 'suspend_monetization';
      note?: string;
    };

    const snapshot = await getCreatorEligibilitySnapshot(targetId);
    if (!snapshot.user) {
      res.status(404).json({ error: 'Creator account not found.' });
      return;
    }

    if (body.action === 'approve_identity') {
      const [updated] = await db
        .update(users)
        .set({ identityVerificationStatus: 'verified' })
        .where(eq(users.id, targetId))
        .returning();
      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: 'approve_identity',
        targetType: 'user',
        targetId: targetId,
        summary: `Approved identity verification for ${updated.email}`,
        ipAddress: String(req.ip || ''),
      });
      res.json({ user: sanitizeUser(updated) });
      return;
    }

    if (body.action === 'reject_identity') {
      const [updated] = await db
        .update(users)
        .set({ identityVerificationStatus: 'rejected', monetizationEligible: false })
        .where(eq(users.id, targetId))
        .returning();
      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: 'reject_identity',
        targetType: 'user',
        targetId: targetId,
        summary: `Rejected identity verification for ${updated.email}`,
        ipAddress: String(req.ip || ''),
      });
      res.json({ user: sanitizeUser(updated) });
      return;
    }

    if (body.action === 'approve_monetization') {
      if (!snapshot.gates.hasMinSubscribers) {
        res.status(400).json({
          error: `Creator has ${snapshot.subscribersCount} subscribers; minimum ${snapshot.minSubscribersRequired} subscribers required.`,
        });
        return;
      }
      if (!snapshot.gates.hasIdentityVerified) {
        res.status(400).json({
          error: 'Verify the creator identity before approving monetization.',
        });
        return;
      }
      if (!snapshot.gates.hasPolicyAccepted) {
        res.status(400).json({
          error: 'Creator must accept VIBER monetization policies before approval.',
        });
        return;
      }
      if (!snapshot.gates.isGoodStanding) {
        res.status(400).json({ error: 'Suspended accounts cannot be monetized.' });
        return;
      }

      const [updated] = await db
        .update(users)
        .set({ monetizationEligible: true, monetizationStatus: 'approved' })
        .where(eq(users.id, targetId))
        .returning();

      await db.insert(notifications).values({
        userId: targetId,
        type: 'monetization',
        title: 'Monetization Approved',
        message: 'Your VIBER Partner Monetization application has been approved by an administrator.',
        linkRoute: 'studio',
      });

      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: 'approve_monetization',
        targetType: 'user',
        targetId: targetId,
        summary: `Approved creator monetization for ${updated.email}`,
        ipAddress: String(req.ip || ''),
      });

      res.json({ user: sanitizeUser(updated) });
      return;
    }

    if (body.action === 'reject_monetization' || body.action === 'suspend_monetization') {
      const status = body.action === 'suspend_monetization' ? 'suspended' : 'rejected';
      const [updated] = await db
        .update(users)
        .set({ monetizationEligible: false, monetizationStatus: status })
        .where(eq(users.id, targetId))
        .returning();
      await recordAdminAudit({
        adminUserId: req.dbUser!.id,
        action: body.action,
        targetType: 'user',
        targetId: targetId,
        summary: `Set monetization status for ${updated.email} to ${status}`,
        ipAddress: String(req.ip || ''),
      });
      res.json({ user: sanitizeUser(updated) });
      return;
    }

    res.status(400).json({ error: 'Unsupported monetization action.' });
  } catch (error) {
    console.error('Admin monetization review failed:', error);
    res.status(500).json({ error: 'Failed to process monetization review.' });
  }
});

// Admin Payment Gateways Management
router.put('/admin/gateways/:gateway', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const gatewayName = decodeURIComponent(String(req.params['gateway'] ?? '')).trim();
    const body = req.body as {
      isEnabled?: boolean;
      supportedCountries?: string;
      minWithdrawalCents?: number;
      feePct?: number;
      notes?: string;
    };

    const [existing] = await db
      .select()
      .from(paymentGateways)
      .where(eq(paymentGateways.gateway, gatewayName))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Payment gateway not found.' });
      return;
    }

    const updates: Partial<typeof paymentGateways.$inferInsert> = { updatedAt: new Date() };
    if (typeof body.isEnabled === 'boolean') updates.isEnabled = body.isEnabled;
    if (typeof body.supportedCountries === 'string' && body.supportedCountries.trim()) {
      updates.supportedCountries = body.supportedCountries.trim().toUpperCase().slice(0, 120);
    }
    if (typeof body.minWithdrawalCents === 'number' && body.minWithdrawalCents >= 100) {
      updates.minWithdrawalCents = Math.floor(body.minWithdrawalCents);
    }
    if (typeof body.feePct === 'number' && body.feePct >= 0 && body.feePct <= 25) {
      updates.feePct = Math.floor(body.feePct);
    }
    if (typeof body.notes === 'string') {
      updates.notes = body.notes.trim().slice(0, 300);
    }

    const [updated] = await db
      .update(paymentGateways)
      .set(updates)
      .where(eq(paymentGateways.id, existing.id))
      .returning();

    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_gateway',
      targetType: 'payment_gateway',
      targetId: gatewayName,
      summary: `Updated ${gatewayName} payment gateway settings`,
      ipAddress: String(req.ip || ''),
    });

    res.json({ gateway: updated });
  } catch (error) {
    console.error('Update gateway failed:', error);
    res.status(500).json({ error: 'Failed to update payment gateway.' });
  }
});

// Downloadable CSV / JSON Financial Report
router.get('/admin/financial-report', requireAuth, requireAdmin, async (req, res) => {
  try {
    const format = req.query['format'] === 'csv' ? 'csv' : 'json';
    const [txRows, wdRows, ledgerRows, boostRows] = await Promise.all([
      db.select().from(paymentTransactions).orderBy(desc(paymentTransactions.createdAt)),
      db.select().from(withdrawalRequests).orderBy(desc(withdrawalRequests.createdAt)),
      db.select().from(revenueLedger).orderBy(desc(revenueLedger.createdAt)),
      db.select().from(videoBoostCampaigns).orderBy(desc(videoBoostCampaigns.createdAt)),
    ]);

    const summary = {
      generatedAt: new Date().toISOString(),
      verifiedCreatorAdRevenueCents: ledgerRows
        .filter((l) => l.status === 'verified')
        .reduce((s, l) => s + l.amountCents, 0),
      verifiedBoostRevenueCents: boostRows
        .filter((b) => b.paymentStatus === 'verified')
        .reduce((s, b) => s + b.budgetCents, 0),
      completedWithdrawalsCents: wdRows
        .filter((w) => w.status === 'paid' || w.status === 'approved')
        .reduce((s, w) => s + w.amountCents, 0),
      pendingWithdrawalsCents: wdRows
        .filter((w) => w.status === 'pending')
        .reduce((s, w) => s + w.amountCents, 0),
      refundsCents: txRows
        .filter((t) => t.direction === 'boost_refund')
        .reduce((s, t) => s + t.amountCents, 0),
    };

    if (format === 'csv') {
      const header = 'ID,Direction,Gateway,ExternalRef,AmountUSD,Status,WebhookVerified,CreatedAt';
      const lines = txRows.map((t) =>
        [
          t.id,
          t.direction,
          t.gateway,
          t.externalRef,
          (t.amountCents / 100).toFixed(2),
          t.status,
          t.webhookVerified ? 'yes' : 'no',
          t.createdAt.toISOString(),
        ]
          .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
          .join(','),
      );
      const csv = [header, ...lines].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="viber-financial-report-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      res.send(csv);
      return;
    }

    res.json({ summary, transactions: txRows, withdrawals: wdRows });
  } catch (error) {
    console.error('Financial report generation failed:', error);
    res.status(500).json({ error: 'Failed to generate financial report.' });
  }
});

export default router;
