import { GoogleGenAI, Type } from '@google/genai';
import { desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiKnowledgeBase,
  connectedAccounts,
  mediaItems,
  musicReleases,
  platformSettings,
  revenueLedger,
  withdrawalRequests,
} from '../db/schema.ts';
import type { DbUser } from '../middleware/auth.ts';

export const VIBER_AI_WELCOME =
  "Hello! Welcome to VIBER. I'm your AI assistant, available 24/7. Ask me anything about music, videos, uploading, distribution, your account or earning opportunities. How can I help you today?";

export interface RagDocument {
  id: number;
  title: string;
  category: string;
  content: string;
  keywords: string;
  isFaq: boolean;
  score: number;
}

export interface AiChatReply {
  answer: string;
  topicTag: string;
  confidence: 'high' | 'medium' | 'low';
  canSolve: boolean;
  suggestedTicketSubject: string;
  sourcesUsed: string[];
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env['AI_API_KEY'] || process.env['GEMINI_API_KEY'];
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'AI_API_KEY (or GEMINI_API_KEY) is not configured on the server.',
    );
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Lightweight PostgreSQL RAG retriever: scores active knowledge base documents
 * using weighted keyword, title, category, and content term frequency matching.
 */
export async function retrieveRelevantKnowledge(
  query: string,
  limit = 5,
): Promise<RagDocument[]> {
  const docs = await db
    .select()
    .from(aiKnowledgeBase)
    .where(eq(aiKnowledgeBase.isActive, true));

  const queryLower = query.toLowerCase();
  const tokens = Array.from(new Set(tokenize(query)));

  const scored: RagDocument[] = docs.map((doc) => {
    const titleLower = doc.title.toLowerCase();
    const catLower = doc.category.toLowerCase();
    const kwLower = doc.keywords.toLowerCase();
    const bodyLower = doc.content.toLowerCase();

    let score = 0;
    for (const token of tokens) {
      if (titleLower.includes(token)) score += 5;
      if (kwLower.includes(token)) score += 4;
      if (catLower.includes(token)) score += 3;
      if (bodyLower.includes(token)) {
        const occurrences = bodyLower.split(token).length - 1;
        score += Math.min(4, occurrences);
      }
    }

    if (queryLower.includes(catLower) && catLower.length > 2) {
      score += 4;
    }

    return {
      id: doc.id,
      title: doc.title,
      category: doc.category,
      content: doc.content,
      keywords: doc.keywords,
      isFaq: doc.isFaq,
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.filter((d) => d.score > 0).slice(0, limit);
  if (top.length > 0) {
    return top;
  }
  // Fallback to core overview & FAQ docs when query is very broad (e.g. "hi", "help")
  return scored.slice(0, Math.min(3, scored.length));
}

async function buildVerifiedUserContext(user: DbUser | undefined): Promise<string> {
  if (!user) {
    return 'Caller Status: Guest visitor (not signed in). Cannot verify personal earnings, uploads, or release statuses until they sign in.';
  }

  const [myMedia, myReleases, myAccounts, myLedger, myWithdrawals] =
    await Promise.all([
      db
        .select({ id: mediaItems.id, title: mediaItems.title, mediaType: mediaItems.mediaType })
        .from(mediaItems)
        .where(eq(mediaItems.creatorId, user.id))
        .orderBy(desc(mediaItems.createdAt))
        .limit(10),
      db
        .select({
          songTitle: musicReleases.songTitle,
          overallStatus: musicReleases.overallStatus,
          releaseDate: musicReleases.releaseDate,
        })
        .from(musicReleases)
        .where(eq(musicReleases.artistId, user.id))
        .orderBy(desc(musicReleases.createdAt))
        .limit(10),
      db
        .select({
          platform: connectedAccounts.platform,
          isConnected: connectedAccounts.isConnected,
          accountHandle: connectedAccounts.accountHandle,
        })
        .from(connectedAccounts)
        .where(eq(connectedAccounts.userId, user.id)),
      db
        .select({ amountCents: revenueLedger.amountCents, status: revenueLedger.status })
        .from(revenueLedger)
        .where(eq(revenueLedger.creatorId, user.id)),
      db
        .select({
          amountCents: withdrawalRequests.amountCents,
          status: withdrawalRequests.status,
        })
        .from(withdrawalRequests)
        .where(eq(withdrawalRequests.creatorId, user.id)),
    ]);

  const verifiedEarningsCents = myLedger
    .filter((l) => l.status === 'verified')
    .reduce((sum, l) => sum + l.amountCents, 0);
  const claimedCents = myWithdrawals
    .filter((w) => w.status !== 'rejected')
    .reduce((sum, w) => sum + w.amountCents, 0);
  const availableBalanceCents = Math.max(0, verifiedEarningsCents - claimedCents);

  const connectedList = myAccounts
    .filter((a) => a.isConnected)
    .map((a) => `${a.platform} (${a.accountHandle})`)
    .join(', ');

  return [
    `Verified Signed-In User Context (Read-Only Facts):`,
    `- Display Name: ${user.displayName} (@${user.username})`,
    `- Account Type: ${user.accountType} | Role: ${user.role}`,
    `- Verified Creator Badge: ${user.isVerified ? 'Yes' : 'No'}`,
    `- Monetization Status: ${user.monetizationEligible ? 'Approved Partner' : user.monetizationStatus}`,
    `- Verified Total Earnings: $${(verifiedEarningsCents / 100).toFixed(2)} | Available Balance: $${(availableBalanceCents / 100).toFixed(2)}`,
    `- Total Uploads: ${myMedia.length} (${myMedia.map((m) => `${m.title} [${m.mediaType}]`).join('; ') || 'none'})`,
    `- Music Releases: ${myReleases.length} (${myReleases.map((r) => `${r.songTitle}: ${r.overallStatus}`).join('; ') || 'none'})`,
    `- Connected Distribution Accounts: ${connectedList || 'None linked yet'}`,
  ].join('\n');
}

export async function generateViberAiReply(params: {
  userMessage: string;
  history: { sender: string; body: string }[];
  user?: DbUser;
  adminOnline: boolean;
}): Promise<AiChatReply> {
  const ai = getAiClient();

  const [settingsRows, relevantDocs, verifiedUserContext] = await Promise.all([
    db.select().from(platformSettings),
    retrieveRelevantKnowledge(params.userMessage, 5),
    buildVerifiedUserContext(params.user),
  ]);

  const settingsMap: Record<string, string> = {};
  for (const s of settingsRows) {
    settingsMap[s.key] = s.value;
  }

  const adminInstructions =
    settingsMap['ai_system_instructions'] ||
    'You are VIBER AI, the 24/7 customer support assistant for VIBER. Be friendly, professional, patient, and step-by-step.';
  const revSharePct = settingsMap['creator_rev_share_pct'] || '55';
  const minWithdrawDollars = (
    Number(settingsMap['min_withdrawal_cents'] || '2500') / 100
  ).toFixed(2);

  const kbContext = relevantDocs
    .map(
      (doc, idx) =>
        `[Doc ${idx + 1}: ${doc.title} | Category: ${doc.category}]\n${doc.content}`,
    )
    .join('\n\n');

  const conversationTranscript = params.history
    .slice(-8)
    .map((m) => `${m.sender.toUpperCase()}: ${m.body}`)
    .join('\n');

  const systemInstruction = [
    adminInstructions,
    '',
    'CRITICAL GROUNDING & SAFETY RULES:',
    '1. Answer using ONLY verified facts from the VIBER Knowledge Base, Live Platform Configuration, and Verified Signed-In User Context below.',
    '2. NEVER invent or fabricate payment statuses, withdrawal approvals, earnings amounts, account changes, or music distribution results.',
    '3. Do NOT claim you performed a sensitive account action (such as changing a password, approving monetization, issuing a payout, or publishing to Spotify). Always guide the user to perform and confirm the action in the appropriate VIBER page, or offer to create a support ticket for an administrator.',
    '4. If a question asks for human admin action, billing dispute resolution, bug investigation outside the knowledge base, or something you cannot verify with certainty, set canSolve to false and provide a clear suggestedTicketSubject so VIBER creates a support ticket for the administrator.',
    `5. Current Human Admin Availability: ${params.adminOnline ? 'Online' : 'Offline (VIBER AI is assisting 24/7 and any created ticket will notify the admin)'}.`,
    `6. Live Platform Settings: Creator Ad Revenue Share = ${revSharePct}%, Minimum Withdrawal = $${minWithdrawDollars}.`,
  ].join('\n');

  const prompt = [
    '=== VIBER KNOWLEDGE BASE (RETRIEVED CONTEXT) ===',
    kbContext || 'No specific knowledge base entries matched.',
    '',
    '=== VERIFIED USER ACCOUNT CONTEXT ===',
    verifiedUserContext,
    '',
    '=== RECENT CONVERSATION ===',
    conversationTranscript || '(New conversation)',
    '',
    '=== CURRENT USER QUESTION ===',
    params.userMessage,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          answer: {
            type: Type.STRING,
            description:
              'Clear, friendly, step-by-step customer support answer grounded in the VIBER knowledge base and verified context.',
          },
          topicTag: {
            type: Type.STRING,
            description:
              'One concise topic category: Accounts, Uploading, Distribution, Analytics, Monetization, Troubleshooting, Platform Guide, or General.',
          },
          confidence: {
            type: Type.STRING,
            description: 'One of: high, medium, low.',
          },
          canSolve: {
            type: Type.BOOLEAN,
            description:
              'True if answered from verified VIBER docs/context. False if human admin intervention, bug investigation, or missing data requires a support ticket.',
          },
          suggestedTicketSubject: {
            type: Type.STRING,
            description:
              'Short support ticket subject if canSolve is false, otherwise empty string.',
          },
        },
        required: ['answer', 'topicTag', 'confidence', 'canSolve', 'suggestedTicketSubject'],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as Partial<AiChatReply>;

  const confidence =
    parsed.confidence === 'high' ||
    parsed.confidence === 'medium' ||
    parsed.confidence === 'low'
      ? parsed.confidence
      : 'medium';

  return {
    answer:
      typeof parsed.answer === 'string' && parsed.answer.trim()
        ? parsed.answer.trim()
        : 'I could not verify an answer for that request, so I have logged it for a VIBER administrator to review.',
    topicTag:
      typeof parsed.topicTag === 'string' && parsed.topicTag.trim()
        ? parsed.topicTag.trim()
        : 'General',
    confidence,
    canSolve: typeof parsed.canSolve === 'boolean' ? parsed.canSolve : true,
    suggestedTicketSubject:
      typeof parsed.suggestedTicketSubject === 'string'
        ? parsed.suggestedTicketSubject.trim()
        : '',
    sourcesUsed: relevantDocs.map((d) => d.title),
  };
}
