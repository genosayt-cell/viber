import { Router } from 'express';
import multer from 'multer';
import { and, count, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiConversations,
  aiKnowledgeBase,
  aiMessages,
  notifications,
  platformSettings,
  supportTickets,
  users,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { recordAdminAudit } from '../lib/local-auth.ts';
import { generateViberAiReply, VIBER_AI_WELCOME } from '../lib/viber-ai.ts';
import {
  optionalAuth,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../middleware/auth.ts';

const router = Router();

const docUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv')) {
      cb(null, true);
      return;
    }
    cb(new Error('Only .txt, .md, and .csv support documents are allowed.'));
  },
});

async function getSetting(key: string, fallback: string): Promise<string> {
  const rows = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return rows[0]?.value ?? fallback;
}

async function setSetting(key: string, value: string): Promise<void> {
  await db
    .insert(platformSettings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

async function getAdminAvailability(): Promise<{
  adminOnline: boolean;
  adminLastSeenAt: string;
}> {
  const [statusVal, lastSeenVal] = await Promise.all([
    getSetting('admin_online_status', 'offline'),
    getSetting('admin_last_seen_at', ''),
  ]);
  const lastSeenMs = lastSeenVal ? Date.parse(lastSeenVal) : 0;
  const recentHeartbeat = Boolean(lastSeenMs && Date.now() - lastSeenMs < 10 * 60 * 1000);
  const adminOnline = statusVal === 'online' && recentHeartbeat;
  return { adminOnline, adminLastSeenAt: lastSeenVal };
}

async function notifyAllAdmins(
  title: string,
  message: string,
  actorId?: number | null,
): Promise<void> {
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'admin'));

  if (admins.length === 0) return;
  await db.insert(notifications).values(
    admins.map((a) => ({
      userId: a.id,
      actorId: actorId ?? null,
      type: 'support_ticket',
      title,
      message: message.slice(0, 220),
      linkRoute: 'admin',
    })),
  );
}

// Public AI Support Status & Admin Online Indicator
router.get('/ai/status', async (_req, res) => {
  try {
    await ensureSeeded();
    const aiEnabled = (await getSetting('ai_support_enabled', 'true')) === 'true';
    const availability = await getAdminAvailability();
    res.json({
      aiEnabled,
      adminOnline: availability.adminOnline,
      adminLastSeenAt: availability.adminLastSeenAt,
      welcomeMessage: VIBER_AI_WELCOME,
    });
  } catch (error) {
    console.error('AI status check failed:', error);
    res.status(500).json({ error: 'Unable to check VIBER AI status.' });
  }
});

// Public Active FAQs
router.get('/ai/faqs', async (_req, res) => {
  try {
    await ensureSeeded();
    const faqs = await db
      .select()
      .from(aiKnowledgeBase)
      .where(and(eq(aiKnowledgeBase.isActive, true), eq(aiKnowledgeBase.isFaq, true)))
      .orderBy(aiKnowledgeBase.id);
    res.json({ faqs });
  } catch (error) {
    console.error('Fetch FAQs failed:', error);
    res.status(500).json({ error: 'Failed to load FAQs.' });
  }
});

// Fetch User/Session AI Conversations & Messages
router.get('/ai/conversations', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const sessionToken = String(req.headers['x-viber-session'] || '').trim();
    if (!req.dbUser && !sessionToken) {
      res.json({ conversations: [] });
      return;
    }

    const whereCond = req.dbUser
      ? sessionToken
        ? or(
            eq(aiConversations.userId, req.dbUser.id),
            eq(aiConversations.sessionToken, sessionToken),
          )
        : eq(aiConversations.userId, req.dbUser.id)
      : eq(aiConversations.sessionToken, sessionToken);

    const convs = await db
      .select()
      .from(aiConversations)
      .where(whereCond)
      .orderBy(desc(aiConversations.updatedAt))
      .limit(10);

    if (convs.length === 0) {
      res.json({ conversations: [] });
      return;
    }

    const convIds = convs.map((c) => c.id);
    const msgs = await db
      .select()
      .from(aiMessages)
      .where(inArray(aiMessages.conversationId, convIds))
      .orderBy(aiMessages.createdAt);

    const enriched = convs.map((c) => ({
      ...c,
      messages: msgs.filter((m) => m.conversationId === c.id),
    }));

    res.json({ conversations: enriched });
  } catch (error) {
    console.error('Fetch AI conversations failed:', error);
    res.status(500).json({ error: 'Failed to load conversations.' });
  }
});

// Main VIBER AI Chat Endpoint (RAG + Gemini)
router.post('/ai/chat', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const aiEnabled = (await getSetting('ai_support_enabled', 'true')) === 'true';
    if (!aiEnabled) {
      res.status(503).json({
        error:
          'VIBER AI Support is currently paused by an administrator. You can still submit a Support Ticket for human review.',
      });
      return;
    }

    const body = req.body as {
      message?: string;
      conversationId?: number | null;
      sessionToken?: string;
    };
    const userText =
      typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    const sessionToken =
      typeof body.sessionToken === 'string' && body.sessionToken.trim()
        ? body.sessionToken.trim().slice(0, 100)
        : String(req.headers['x-viber-session'] || '').trim().slice(0, 100);

    if (!userText) {
      res.status(400).json({ error: 'Please enter a message for VIBER AI.' });
      return;
    }
    if (!sessionToken && !req.dbUser) {
      res.status(400).json({ error: 'Missing support session token.' });
      return;
    }

    const effectiveSession = sessionToken || `user_${req.dbUser!.id}`;
    let convId =
      typeof body.conversationId === 'number' && body.conversationId > 0
        ? body.conversationId
        : null;

    if (convId) {
      const [existing] = await db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.id, convId))
        .limit(1);

      const ownsConv =
        existing &&
        ((req.dbUser && existing.userId === req.dbUser.id) ||
          existing.sessionToken === effectiveSession);

      if (!ownsConv) {
        convId = null;
      } else if (req.dbUser && !existing.userId) {
        await db
          .update(aiConversations)
          .set({ userId: req.dbUser.id })
          .where(eq(aiConversations.id, existing.id));
      }
    }

    if (!convId) {
      const [createdConv] = await db
        .insert(aiConversations)
        .values({
          userId: req.dbUser?.id ?? null,
          sessionToken: effectiveSession,
          title: userText.slice(0, 70),
          status: 'ai_active',
          topicTag: 'General',
        })
        .returning();
      convId = createdConv.id;
    }

    const [savedUserMsg] = await db
      .insert(aiMessages)
      .values({
        conversationId: convId,
        sender: 'user',
        body: userText,
        sourcesUsed: '[]',
        needsEscalation: false,
      })
      .returning();

    const history = await db
      .select({ sender: aiMessages.sender, body: aiMessages.body })
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, convId))
      .orderBy(aiMessages.createdAt);

    const availability = await getAdminAvailability();
    const reply = await generateViberAiReply({
      userMessage: userText,
      history: history.slice(0, -1),
      user: req.dbUser,
      adminOnline: availability.adminOnline,
    });

    const needsEscalation = !reply.canSolve || reply.confidence === 'low';

    const [savedAiMsg] = await db
      .insert(aiMessages)
      .values({
        conversationId: convId,
        sender: 'ai',
        body: reply.answer,
        sourcesUsed: JSON.stringify(reply.sourcesUsed),
        needsEscalation,
      })
      .returning();

    let ticketCreated: typeof supportTickets.$inferSelect | null = null;

    if (needsEscalation) {
      await db
        .update(aiConversations)
        .set({
          status: 'escalated',
          topicTag: reply.topicTag,
          unresolvedFlag: true,
          updatedAt: new Date(),
        })
        .where(eq(aiConversations.id, convId));

      const subject =
        reply.suggestedTicketSubject || `Support needed: ${userText.slice(0, 64)}`;
      const [ticket] = await db
        .insert(supportTickets)
        .values({
          conversationId: convId,
          userId: req.dbUser?.id ?? null,
          userEmail: req.dbUser?.email ?? '',
          subject,
          description: userText,
          category: reply.topicTag,
          priority: 'normal',
          status: 'open',
          createdByAi: true,
        })
        .returning();

      ticketCreated = ticket;
      await notifyAllAdmins(
        `AI Escalated Support Ticket #${ticket.id}`,
        `${subject} — ${userText}`,
        req.dbUser?.id ?? null,
      );
    } else {
      await db
        .update(aiConversations)
        .set({
          topicTag: reply.topicTag,
          updatedAt: new Date(),
        })
        .where(eq(aiConversations.id, convId));
    }

    res.json({
      conversationId: convId,
      userMessage: savedUserMsg,
      aiMessage: savedAiMsg,
      ticketCreated,
      adminOnline: availability.adminOnline,
    });
  } catch (error: unknown) {
    console.error('VIBER AI chat error:', error);
    const msg = error instanceof Error ? error.message : 'VIBER AI request failed.';
    if (msg.includes('not configured') || msg.includes('API_KEY')) {
      res.status(503).json({
        error:
          'AI_API_KEY is not configured on the server yet. Please set AI_API_KEY or GEMINI_API_KEY in Settings > Secrets, or request human support below.',
      });
      return;
    }
    res.status(500).json({ error: msg });
  }
});

// Request Human Support / Create Support Ticket
router.post('/ai/escalate', optionalAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const body = req.body as {
      conversationId?: number | null;
      sessionToken?: string;
      subject?: string;
      description?: string;
      email?: string;
      category?: string;
    };

    const sessionToken =
      typeof body.sessionToken === 'string' && body.sessionToken.trim()
        ? body.sessionToken.trim().slice(0, 100)
        : String(req.headers['x-viber-session'] || 'guest_session').slice(0, 100);
    const subject =
      typeof body.subject === 'string' && body.subject.trim()
        ? body.subject.trim().slice(0, 140)
        : 'Human support request';
    const description =
      typeof body.description === 'string' && body.description.trim()
        ? body.description.trim().slice(0, 2000)
        : subject;
    const email =
      req.dbUser?.email ||
      (typeof body.email === 'string' ? body.email.trim().slice(0, 120) : '');
    const category =
      typeof body.category === 'string' && body.category.trim()
        ? body.category.trim().slice(0, 60)
        : 'Human Support';

    let convId =
      typeof body.conversationId === 'number' && body.conversationId > 0
        ? body.conversationId
        : null;

    if (!convId) {
      const [conv] = await db
        .insert(aiConversations)
        .values({
          userId: req.dbUser?.id ?? null,
          sessionToken,
          title: subject,
          status: 'human_requested',
          topicTag: category,
          unresolvedFlag: true,
        })
        .returning();
      convId = conv.id;
    } else {
      await db
        .update(aiConversations)
        .set({
          status: 'human_requested',
          unresolvedFlag: true,
          updatedAt: new Date(),
        })
        .where(eq(aiConversations.id, convId));
    }

    const [ticket] = await db
      .insert(supportTickets)
      .values({
        conversationId: convId,
        userId: req.dbUser?.id ?? null,
        userEmail: email,
        subject,
        description,
        category,
        priority: 'high',
        status: 'open',
        createdByAi: false,
      })
      .returning();

    const availability = await getAdminAvailability();
    const confirmText = availability.adminOnline
      ? `Support Ticket #${ticket.id} ("${subject}") has been sent to our online administrator team. While they review your ticket, I am still here 24/7 if you have any other questions.`
      : `Our human administrators are currently offline, so I have created Support Ticket #${ticket.id} ("${subject}") and queued an alert for them. You can continue asking me anything 24/7 while they are away.`;

    const [sysMsg] = await db
      .insert(aiMessages)
      .values({
        conversationId: convId,
        sender: 'ai',
        body: confirmText,
        sourcesUsed: '[]',
        needsEscalation: true,
      })
      .returning();

    await notifyAllAdmins(
      `Human Support Requested (#${ticket.id})`,
      `${subject}: ${description}`,
      req.dbUser?.id ?? null,
    );

    res.status(201).json({
      ticket,
      conversationId: convId,
      message: sysMsg,
      adminOnline: availability.adminOnline,
    });
  } catch (error) {
    console.error('Support escalation failed:', error);
    res.status(500).json({ error: 'Failed to create support ticket.' });
  }
});

// User's Support Tickets
router.get('/ai/tickets', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const sessionToken = String(req.headers['x-viber-session'] || '').trim();
    if (!req.dbUser && !sessionToken) {
      res.json({ tickets: [] });
      return;
    }

    if (req.dbUser) {
      const rows = await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.userId, req.dbUser.id))
        .orderBy(desc(supportTickets.createdAt))
        .limit(30);
      res.json({ tickets: rows });
      return;
    }

    const convs = await db
      .select({ id: aiConversations.id })
      .from(aiConversations)
      .where(eq(aiConversations.sessionToken, sessionToken));
    if (convs.length === 0) {
      res.json({ tickets: [] });
      return;
    }
    const rows = await db
      .select()
      .from(supportTickets)
      .where(
        inArray(
          supportTickets.conversationId,
          convs.map((c) => c.id),
        ),
      )
      .orderBy(desc(supportTickets.createdAt))
      .limit(30);
    res.json({ tickets: rows });
  } catch (error) {
    console.error('Fetch tickets failed:', error);
    res.status(500).json({ error: 'Failed to load support tickets.' });
  }
});

// =========================================================================
// ADMIN AI MANAGEMENT ROUTES (Strictly Server-Enforced requireAdmin)
// =========================================================================

router.get('/admin/ai/overview', requireAuth, requireAdmin, async (_req, res) => {
  try {
    await ensureSeeded();
    // Refresh admin heartbeat timestamp when admin actively views dashboard
    await setSetting('admin_last_seen_at', new Date().toISOString());
    const currentOnlineFlag = await getSetting('admin_online_status', 'offline');
    if (currentOnlineFlag === 'offline') {
      await setSetting('admin_online_status', 'online');
    }

    const [aiEnabledVal, instructionsVal, adminOnlineVal, lastSeenVal] =
      await Promise.all([
        getSetting('ai_support_enabled', 'true'),
        getSetting('ai_system_instructions', ''),
        getSetting('admin_online_status', 'online'),
        getSetting('admin_last_seen_at', new Date().toISOString()),
      ]);

    const [kbDocs, convs, tickets, topicCounts] = await Promise.all([
      db.select().from(aiKnowledgeBase).orderBy(desc(aiKnowledgeBase.updatedAt)),
      db
        .select({
          id: aiConversations.id,
          userId: aiConversations.userId,
          sessionToken: aiConversations.sessionToken,
          title: aiConversations.title,
          status: aiConversations.status,
          topicTag: aiConversations.topicTag,
          unresolvedFlag: aiConversations.unresolvedFlag,
          createdAt: aiConversations.createdAt,
          updatedAt: aiConversations.updatedAt,
          userName: users.displayName,
          userEmail: users.email,
        })
        .from(aiConversations)
        .leftJoin(users, eq(aiConversations.userId, users.id))
        .orderBy(desc(aiConversations.updatedAt))
        .limit(60),
      db.select().from(supportTickets).orderBy(desc(supportTickets.createdAt)).limit(60),
      db
        .select({
          topicTag: aiConversations.topicTag,
          total: count(),
        })
        .from(aiConversations)
        .groupBy(aiConversations.topicTag)
        .orderBy(desc(count())),
    ]);

    const convIds = convs.map((c) => c.id);
    const msgs =
      convIds.length > 0
        ? await db
            .select()
            .from(aiMessages)
            .where(inArray(aiMessages.conversationId, convIds))
            .orderBy(aiMessages.createdAt)
        : [];

    const enrichedConvs = convs.map((c) => ({
      ...c,
      messages: msgs.filter((m) => m.conversationId === c.id),
    }));

    const unansweredQuestions = enrichedConvs.filter(
      (c) => c.unresolvedFlag || c.status === 'escalated' || c.status === 'human_requested',
    );

    res.json({
      settings: {
        aiEnabled: aiEnabledVal === 'true',
        systemInstructions: instructionsVal,
        adminOnlineStatus: adminOnlineVal === 'online',
        adminLastSeenAt: lastSeenVal,
      },
      knowledgeBase: kbDocs,
      conversations: enrichedConvs,
      unansweredQuestions,
      tickets,
      topProblems: topicCounts,
    });
  } catch (error) {
    console.error('Admin AI overview failed:', error);
    res.status(500).json({ error: 'Failed to load AI management dashboard.' });
  }
});

router.put('/admin/ai/settings', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      aiEnabled?: boolean;
      systemInstructions?: string;
      adminOnlineStatus?: boolean;
    };
    if (typeof body.aiEnabled === 'boolean') {
      await setSetting('ai_support_enabled', body.aiEnabled ? 'true' : 'false');
    }
    if (typeof body.systemInstructions === 'string') {
      await setSetting('ai_system_instructions', body.systemInstructions.trim().slice(0, 4000));
    }
    if (typeof body.adminOnlineStatus === 'boolean') {
      await setSetting('admin_online_status', body.adminOnlineStatus ? 'online' : 'offline');
      await setSetting('admin_last_seen_at', new Date().toISOString());
    }
    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_ai_settings',
      targetType: 'ai_settings',
      targetId: 'global',
      summary: 'Updated VIBER AI Support settings',
      ipAddress: String(req.ip || ''),
    });
    res.json({ updated: true });
  } catch (error) {
    console.error('Admin AI settings update failed:', error);
    res.status(500).json({ error: 'Failed to update AI settings.' });
  }
});

router.post('/admin/ai/knowledge', requireAuth, requireAdmin, async (req, res) => {
  try {
    const body = req.body as {
      title?: string;
      category?: string;
      content?: string;
      keywords?: string;
      isFaq?: boolean;
    };
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
    const content = typeof body.content === 'string' ? body.content.trim().slice(0, 8000) : '';
    if (!title || !content) {
      res.status(400).json({ error: 'Document title and content are required.' });
      return;
    }
    const [created] = await db
      .insert(aiKnowledgeBase)
      .values({
        title,
        category:
          typeof body.category === 'string' && body.category.trim()
            ? body.category.trim().slice(0, 60)
            : 'General',
        content,
        keywords: typeof body.keywords === 'string' ? body.keywords.trim().slice(0, 400) : '',
        isFaq: Boolean(body.isFaq),
        isActive: true,
      })
      .returning();
    res.status(201).json({ doc: created });
  } catch (error) {
    console.error('Create KB doc failed:', error);
    res.status(500).json({ error: 'Failed to create knowledge document.' });
  }
});

router.post('/admin/ai/knowledge/upload', requireAuth, requireAdmin, (req, res) => {
  docUpload.single('file')(req, res, async (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'Document upload failed.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'No support document provided.' });
      return;
    }
    try {
      const text = req.file.buffer.toString('utf8').trim().slice(0, 12000);
      if (!text) {
        res.status(400).json({ error: 'Uploaded file is empty.' });
        return;
      }
      const baseTitle = req.file.originalname.replace(/\.(txt|md|csv)$/i, '');
      const category =
        typeof (req.body as { category?: string }).category === 'string' &&
        (req.body as { category: string }).category.trim()
          ? (req.body as { category: string }).category.trim().slice(0, 60)
          : 'Support Docs';
      const [created] = await db
        .insert(aiKnowledgeBase)
        .values({
          title: baseTitle.slice(0, 160),
          category,
          content: text,
          keywords: baseTitle.toLowerCase(),
          isFaq: false,
          isActive: true,
        })
        .returning();
      res.status(201).json({ doc: created });
    } catch (uploadErr) {
      console.error('Save uploaded KB doc failed:', uploadErr);
      res.status(500).json({ error: 'Failed to save support document.' });
    }
  });
});

router.patch('/admin/ai/knowledge/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params['id']);
    const body = req.body as {
      title?: string;
      category?: string;
      content?: string;
      keywords?: string;
      isFaq?: boolean;
      isActive?: boolean;
    };
    const updates: Partial<typeof aiKnowledgeBase.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.title = body.title.trim().slice(0, 160);
    }
    if (typeof body.category === 'string' && body.category.trim()) {
      updates.category = body.category.trim().slice(0, 60);
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.content = body.content.trim().slice(0, 8000);
    }
    if (typeof body.keywords === 'string') {
      updates.keywords = body.keywords.trim().slice(0, 400);
    }
    if (typeof body.isFaq === 'boolean') updates.isFaq = body.isFaq;
    if (typeof body.isActive === 'boolean') updates.isActive = body.isActive;

    const [updated] = await db
      .update(aiKnowledgeBase)
      .set(updates)
      .where(eq(aiKnowledgeBase.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Knowledge article not found.' });
      return;
    }
    res.json({ doc: updated });
  } catch (error) {
    console.error('Update KB doc failed:', error);
    res.status(500).json({ error: 'Failed to update knowledge article.' });
  }
});

router.delete('/admin/ai/knowledge/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params['id']);
    await db.delete(aiKnowledgeBase).where(eq(aiKnowledgeBase.id, id));
    res.json({ deleted: true });
  } catch (error) {
    console.error('Delete KB doc failed:', error);
    res.status(500).json({ error: 'Failed to delete knowledge article.' });
  }
});

router.post(
  '/admin/ai/conversations/:id/reply',
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const convId = Number(req.params['id']);
      const body = req.body as { message?: string; markResolved?: boolean };
      const text =
        typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
      if (!text) {
        res.status(400).json({ error: 'Reply message is required.' });
        return;
      }

      const [conv] = await db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.id, convId))
        .limit(1);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      const [savedMsg] = await db
        .insert(aiMessages)
        .values({
          conversationId: convId,
          sender: 'admin',
          body: text,
          sourcesUsed: '[]',
          needsEscalation: false,
        })
        .returning();

      await db
        .update(aiConversations)
        .set({
          status: body.markResolved ? 'resolved' : 'ai_active',
          unresolvedFlag: body.markResolved ? false : conv.unresolvedFlag,
          updatedAt: new Date(),
        })
        .where(eq(aiConversations.id, convId));

      if (conv.userId) {
        await db.insert(notifications).values({
          userId: conv.userId,
          actorId: req.dbUser!.id,
          type: 'support_reply',
          title: 'VIBER Support replied to your conversation',
          message: text.slice(0, 140),
          linkRoute: 'home',
        });
      }

      res.status(201).json({ message: savedMsg });
    } catch (error) {
      console.error('Admin reply failed:', error);
      res.status(500).json({ error: 'Failed to send reply.' });
    }
  },
);

router.patch('/admin/ai/tickets/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const ticketId = Number(req.params['id']);
    const body = req.body as { status?: string; adminReply?: string };
    const status =
      body.status === 'open' ||
      body.status === 'in_progress' ||
      body.status === 'resolved' ||
      body.status === 'closed'
        ? body.status
        : 'resolved';
    const adminReply =
      typeof body.adminReply === 'string' ? body.adminReply.trim().slice(0, 2000) : '';

    const [updated] = await db
      .update(supportTickets)
      .set({
        status,
        adminReply,
        updatedAt: new Date(),
      })
      .where(eq(supportTickets.id, ticketId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }

    if (updated.conversationId && (status === 'resolved' || status === 'closed')) {
      await db
        .update(aiConversations)
        .set({ status: 'resolved', unresolvedFlag: false, updatedAt: new Date() })
        .where(eq(aiConversations.id, updated.conversationId));
    }

    if (updated.userId) {
      await db.insert(notifications).values({
        userId: updated.userId,
        actorId: req.dbUser!.id,
        type: 'support_ticket',
        title: `Support Ticket #${updated.id} ${updated.status}`,
        message: adminReply || `Your ticket "${updated.subject}" was updated to ${updated.status}.`,
        linkRoute: 'home',
      });
    }

    await recordAdminAudit({
      adminUserId: req.dbUser!.id,
      action: 'update_support_ticket',
      targetType: 'support_ticket',
      targetId: ticketId,
      summary: `Updated support ticket #${ticketId} to ${updated.status}`,
      ipAddress: String(req.ip || ''),
    });

    res.json({ ticket: updated });
  } catch (error) {
    console.error('Update ticket failed:', error);
    res.status(500).json({ error: 'Failed to update support ticket.' });
  }
});

export default router;
