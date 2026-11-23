"use strict";
/**
 * ============================================================
 * CRM Routes - Lead Management API
 * Isolated module for CRM functionality
 * ============================================================
 */

import { Router, Request, Response } from "express";
import { isLeadChannel, type LeadChannel } from "@shared/inbound";
import { CRMStorage, DEFAULT_STAGES } from "../storage/crm-storage";
import { insertLeadSchema, insertLeadStageSchema, insertLeadNoteSchema, AI_CATEGORY_LABELS, AI_CATEGORY_COLORS, AI_CATEGORY_PRIORITY, determineAICategory, type AILeadCategory, BOARD_COLUMNS, NEW_LEADS_COLUMN, boardColumnOf, boardColumnLabel, boardColumnColor, categoryOfColumn } from "@shared/schema";
import { z } from "zod";
import { createRateLimiter } from "../middleware/rateLimiter";
// Team Management - uses adapter for optional plugin loading
import { getTeamService } from "../plugins/team-management-adapter";

interface AuthRequest extends Request {
  userId?: string;
  isTeamMember?: boolean;
  teamMember?: {
    memberId: string;
    teamId: string;
    userId: string;
    roleId: string;
    permissions: any;
    isAdminTeam?: boolean;
  };
}

async function logTeamActivity(
  req: AuthRequest, 
  action: string, 
  targetType: string, 
  targetId?: string, 
  metadata?: Record<string, any>
) {
  if (req.isTeamMember && req.teamMember) {
    try {
      const TeamService = getTeamService();
      if (TeamService) {
        await TeamService.logActivity(
          req.teamMember.teamId,
          req.teamMember.memberId,
          action,
          targetType,
          targetId,
          metadata,
          req.ip
        );
      }
    } catch (err) {
      console.error("[CRM] Failed to log team activity:", err);
    }
  }
}


/** The channel filter from the query (shared/inbound.ts LEAD_CHANNELS); "all" or anything unknown is no filter. */
const channelOf = (v: unknown): LeadChannel | undefined => (isLeadChannel(v) ? v : undefined);
const router = Router();

// Middleware to ensure user is authenticated
const requireAuth = (req: AuthRequest, res: Response, next: Function) => {
  if (!req.userId) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
};

// ============================================================
// Lead Stages Endpoints
// ============================================================

router.get("/stages", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const stages = await CRMStorage.ensureDefaultStages(req.userId!);
    res.json(stages);
  } catch (error: any) {
    console.error("[CRM] Error fetching stages:", error);
    res.status(500).json({ error: "Failed to fetch stages" });
  }
});

router.post("/stages", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = insertLeadStageSchema.parse({
      ...req.body,
      userId: req.userId,
    });

    const stage = await CRMStorage.createStage(data);
    res.json(stage);
  } catch (error: any) {
    console.error("[CRM] Error creating stage:", error);
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: "Invalid data", details: error.errors });
    }
    res.status(500).json({ error: "Failed to create stage" });
  }
});

router.patch("/stages/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name, color } = req.body;

    const stage = await CRMStorage.updateStage(id, req.userId!, { name, color });
    if (!stage) {
      return res.status(404).json({ error: "Stage not found" });
    }

    res.json(stage);
  } catch (error: any) {
    console.error("[CRM] Error updating stage:", error);
    res.status(500).json({ error: "Failed to update stage" });
  }
});

router.delete("/stages/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await CRMStorage.deleteStage(id, req.userId!);

    if (!deleted) {
      return res.status(400).json({ error: "Cannot delete default stage" });
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error("[CRM] Error deleting stage:", error);
    res.status(500).json({ error: "Failed to delete stage" });
  }
});

// CRMStorage.reorderStages issues one sequential UPDATE per element, so an unbounded
// stageIds array is the same amplification the bulk lead routes are capped for: a 2 MB
// body of short strings queues ~500k writes on a pooled connection. A pipeline never has
// anywhere near this many columns.
const MAX_STAGE_IDS = 200;

router.post("/stages/reorder", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { stageIds } = req.body;

    if (!Array.isArray(stageIds)) {
      return res.status(400).json({ error: "stageIds must be an array" });
    }

    if (stageIds.length > MAX_STAGE_IDS) {
      return res.status(400).json({ error: `Too many stages in one request (max ${MAX_STAGE_IDS})` });
    }

    // Reject (rather than filter) bad entries: the new order is the array index, so
    // dropping elements would silently renumber the caller's remaining stages.
    // Non-string ids previously reached the uuid comparison and failed as a 500 anyway.
    if (!stageIds.every((id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 128)) {
      return res.status(400).json({ error: "stageIds must be an array of stage ids" });
    }

    await CRMStorage.reorderStages(req.userId!, stageIds);
    res.json({ success: true });
  } catch (error: any) {
    console.error("[CRM] Error reordering stages:", error);
    res.status(500).json({ error: "Failed to reorder stages" });
  }
});

// ============================================================
// Lead Sources (Campaigns & Incoming Connections)
// ============================================================

router.get("/sources", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const [campaigns, incomingConnections] = await Promise.all([
      CRMStorage.getUserCampaigns(req.userId!),
      CRMStorage.getUserIncomingConnections(req.userId!),
    ]);

    res.json({
      campaigns,
      incomingConnections,
    });
  } catch (error: any) {
    console.error("[CRM] Error fetching sources:", error);
    res.status(500).json({ error: "Failed to fetch sources" });
  }
});

// ============================================================
// Leads Endpoints
// ============================================================

router.get("/leads", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { sourceType, sourceId, stage, minScore, maxScore, startDate, endDate, search, page, pageSize } = req.query;

    // Get user's filter preferences
    const prefs = await CRMStorage.getCategoryPreferences(req.userId!);

    const filters = {
      stage: stage as string | undefined,
      minScore: minScore ? parseInt(minScore as string) : undefined,
      maxScore: maxScore ? parseInt(maxScore as string) : undefined,
      startDate: startDate ? new Date(startDate as string) : undefined,
      endDate: endDate ? new Date(endDate as string) : undefined,
      search: search as string | undefined,
      hideLeadsWithoutPhone: prefs?.hideLeadsWithoutPhone ?? false,
    };

    let leads;
    if (channelOf(sourceType) && sourceId && sourceId !== "all") {
      leads = await CRMStorage.getLeadsBySource(
        req.userId!,
        channelOf(sourceType)!,
        sourceId as string,
        filters
      );
    } else if (channelOf(sourceType)) {
      leads = await CRMStorage.getLeadsBySourceType(
        req.userId!,
        channelOf(sourceType)!,
        filters
      );
    } else {
      // Only paginate when the caller explicitly asks for it (page/pageSize query
      // params). Existing callers (e.g. the CRM page's client-side-paginated leads
      // list) don't send these and keep getting the full unbounded array they
      // always did, preserving current response shape/behavior for them.
      const requestsPagination = page !== undefined || pageSize !== undefined;

      if (requestsPagination) {
        const pageNum = parseInt(page as string, 10) || 1;
        const pageSizeNum = parseInt(pageSize as string, 10) || 100;
        const offset = (pageNum - 1) * pageSizeNum;

        const [paginatedLeads, totalItems] = await Promise.all([
          CRMStorage.getAllLeads(req.userId!, { ...filters, limit: pageSizeNum, offset }),
          CRMStorage.getLeadsCount(req.userId!, filters),
        ]);

        return res.json({
          data: paginatedLeads,
          pagination: {
            page: pageNum,
            pageSize: pageSizeNum,
            totalItems,
            totalPages: Math.ceil(totalItems / pageSizeNum),
          },
        });
      }

      leads = await CRMStorage.getAllLeads(req.userId!, filters);
    }

    res.json(leads);
  } catch (error: any) {
    console.error("[CRM] Error fetching leads:", error);
    res.status(500).json({ error: "Failed to fetch leads" });
  }
});

router.get("/leads/kanban", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { sourceType, sourceId } = req.query;

    if (!channelOf(sourceType) || !sourceId) {
      return res.status(400).json({ error: "sourceType (a channel) and sourceId are required" });
    }

    // Get user's filter preferences
    const prefs = await CRMStorage.getCategoryPreferences(req.userId!);
    const hideLeadsWithoutPhone = prefs?.hideLeadsWithoutPhone ?? false;

    const [stages, leads, counts] = await Promise.all([
      CRMStorage.ensureDefaultStages(req.userId!),
      CRMStorage.getLeadsBySource(
        req.userId!,
        channelOf(sourceType)!,
        sourceId as string,
        { hideLeadsWithoutPhone }
      ),
      CRMStorage.getLeadCountsByStage(
        req.userId!,
        channelOf(sourceType)!,
        sourceId as string,
        { hideLeadsWithoutPhone }
      ),
    ]);

    // Group leads by stage
    const leadsGrouped: Record<string, typeof leads> = {};
    for (const stage of stages) {
      const stageName = DEFAULT_STAGES.find(s => s.name === stage.name)?.stage || stage.name.toLowerCase().replace(/\s+/g, "_");
      leadsGrouped[stageName] = leads.filter(l => l.stage === stageName);
    }

    res.json({
      stages,
      leads: leadsGrouped,
      counts: counts.reduce((acc, c) => ({ ...acc, [c.stage]: c.count }), {}),
    });
  } catch (error: any) {
    console.error("[CRM] Error fetching kanban data:", error);
    res.status(500).json({ error: "Failed to fetch kanban data" });
  }
});

// ============================================================
// AI-Categorized Leads (Paginated) - Only qualified prospects
// ============================================================

/**
 * Get AI category definitions (labels, colors, order)
 */
router.get("/leads/ai-categories", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    res.json({
      categories: AI_CATEGORY_PRIORITY.map(cat => ({
        id: cat,
        label: AI_CATEGORY_LABELS[cat],
        color: AI_CATEGORY_COLORS[cat],
      })),
    });
  } catch (error: any) {
    console.error("[CRM] Error fetching AI categories:", error);
    res.status(500).json({ error: "Failed to fetch AI categories" });
  }
});

/**
 * Get paginated leads filtered by AI category
 * Only returns leads that qualify (aiCategory is not null)
 * Now applies user's filter preferences (hideLeadsWithoutPhone, hiddenCategories)
 */
router.get("/leads/categorized", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { 
      aiCategory, 
      sourceType, 
      sourceId, 
      search, 
      sortBy,
      limit,
      offset 
    } = req.query;

    // Get user's filter preferences
    const prefs = await CRMStorage.getCategoryPreferences(req.userId!);

    const result = await CRMStorage.getPaginatedLeadsByCategory(req.userId!, {
      aiCategory: boardColumnOf(aiCategory) ?? undefined,
      sourceType: channelOf(sourceType),
      sourceId: sourceId === "all" ? undefined : sourceId as string | undefined,
      search: search as string | undefined,
      sortBy: sortBy as "newest" | "oldest" | "score-high" | "score-low" | undefined,
      limit: limit ? parseInt(limit as string) : 50,
      offset: offset ? parseInt(offset as string) : 0,
      hideLeadsWithoutPhone: prefs?.hideLeadsWithoutPhone ?? false,
      hiddenCategories: prefs?.hiddenCategories ?? [],
    });

    res.json(result);
  } catch (error: any) {
    console.error("[CRM] Error fetching categorized leads:", error);
    res.status(500).json({ error: "Failed to fetch categorized leads" });
  }
});

/**
 * Get lead counts by AI category
 * Now applies user's filter preferences (hideLeadsWithoutPhone, hiddenCategories)
 */
router.get("/leads/category-counts", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { sourceType, sourceId } = req.query;

    // Get user's filter preferences
    const prefs = await CRMStorage.getCategoryPreferences(req.userId!);

    const scope = {
      sourceType: channelOf(sourceType),
      sourceId: sourceId === "all" ? undefined : sourceId as string | undefined,
      hideLeadsWithoutPhone: prefs?.hideLeadsWithoutPhone ?? false,
    };
    // "All Leads" is every lead in the list, not the sum of the categories: a lead no call has categorised yet
    // (website chat, a form, an import) is in the list and must be counted.
    const [categorized, total, uncategorized] = await Promise.all([
      CRMStorage.getLeadCountsByCategory(req.userId!, { ...scope, hiddenCategories: prefs?.hiddenCategories ?? [] }),
      CRMStorage.countAllLeads(req.userId!, scope),
      CRMStorage.countAllLeads(req.userId!, { ...scope, uncategorizedOnly: true }),
    ]);
    const counts = { [NEW_LEADS_COLUMN]: uncategorized, ...categorized };

    res.json({
      counts,
      total,
      categories: BOARD_COLUMNS.map(column => ({
        id: column,
        label: boardColumnLabel(column),
        color: boardColumnColor(column),
        count: counts[column],
      })),
    });
  } catch (error: any) {
    console.error("[CRM] Error fetching category counts:", error);
    res.status(500).json({ error: "Failed to fetch category counts" });
  }
});

/**
 * AI-categorized Kanban view - shows 6 fixed columns with leads
 * Now applies user's filter preferences (hideLeadsWithoutPhone, hiddenCategories)
 */
router.get("/leads/ai-kanban", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { sourceType, sourceId, limit } = req.query;

    const leadsPerColumn = limit ? parseInt(limit as string) : 20;

    // Get user's filter preferences
    const prefs = await CRMStorage.getCategoryPreferences(req.userId!);
    const hideLeadsWithoutPhone = prefs?.hideLeadsWithoutPhone ?? false;
    const hiddenCategories = prefs?.hiddenCategories ?? [];

    // Fetch leads for each column in parallel: New (not categorised yet), then the AI categories
    const categoryResults = await Promise.all(
      BOARD_COLUMNS.map(async (category) => {
        const result = await CRMStorage.getLeadsByAICategory(req.userId!, category, {
          sourceType: channelOf(sourceType),
          sourceId: sourceId === "all" ? undefined : sourceId as string | undefined,
          limit: leadsPerColumn,
          offset: 0,
          hideLeadsWithoutPhone,
          hiddenCategories,
        });

        // Enrich leads with notes count
        const enrichedLeads = await CRMStorage.enrichLeadsWithNotesCount(result.leads);

        return {
          category,
          label: boardColumnLabel(category),
          color: boardColumnColor(category),
          leads: enrichedLeads,
          total: result.total,
          hasMore: result.hasMore,
        };
      })
    );

    // Build response
    const columns = categoryResults.reduce((acc, result) => {
      acc[result.category] = {
        leads: result.leads,
        total: result.total,
        hasMore: result.hasMore,
      };
      return acc;
    }, {} as Record<string, { leads: any[]; total: number; hasMore: boolean }>);

    res.json({
      categories: categoryResults.map(r => ({
        id: r.category,
        label: r.label,
        color: r.color,
        total: r.total,
      })),
      columns,
    });
  } catch (error: any) {
    console.error("[CRM] Error fetching AI kanban data:", error);
    res.status(500).json({ error: "Failed to fetch AI kanban data" });
  }
});

/**
 * Load more leads for a specific AI category (infinite scroll)
 */
router.get("/leads/ai-kanban/:category", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { sourceType, sourceId, limit, offset } = req.query;
    const category = boardColumnOf(req.params.category);
    if (!category) {
      return res.status(400).json({ error: "Invalid category" });
    }

    const result = await CRMStorage.getLeadsByAICategory(
      req.userId!,
      category,
      {
        sourceType: channelOf(sourceType),
        sourceId: sourceId === "all" ? undefined : sourceId as string | undefined,
        limit: limit ? parseInt(limit as string) : 20,
        offset: offset ? parseInt(offset as string) : 0,
      }
    );

    // Enrich leads with notes count
    const enrichedLeads = await CRMStorage.enrichLeadsWithNotesCount(result.leads);

    res.json({ ...result, leads: enrichedLeads });
  } catch (error: any) {
    console.error("[CRM] Error loading more leads:", error);
    res.status(500).json({ error: "Failed to load more leads" });
  }
});

/**
 * Manually set a lead's AI category (for drag-and-drop)
 */
router.patch("/leads/:id/ai-category", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    // A category, or "new" (back to the board's New column: no category).
    const column = boardColumnOf(req.body?.aiCategory);
    if (!column) {
      return res.status(400).json({ error: "Invalid AI category" });
    }

    const lead = await CRMStorage.getLeadById(id, req.userId!);
    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    const updatedLead = await CRMStorage.updateLead(id, req.userId!, { aiCategory: categoryOfColumn(column) });

    // Log activity
    await CRMStorage.createActivity({
      leadId: id,
      userId: req.userId!,
      activityType: "stage_change",
      title: "Category Changed",
      description: `Lead moved to ${boardColumnLabel(column)}`,
    });

    res.json(updatedLead);
  } catch (error: any) {
    console.error("[CRM] Error updating lead AI category:", error);
    res.status(500).json({ error: "Failed to update lead AI category" });
  }
});

/**
 * Recategorize a single lead (manually trigger AI categorization)
 */
router.post("/leads/:id/recategorize", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const lead = await CRMStorage.getLeadById(id, req.userId!);

    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    const aiCategory = determineAICategory({
      hasAppointment: lead.hasAppointment,
      hasFormSubmission: lead.hasFormSubmission,
      hasTransfer: lead.hasTransfer,
      hasCallback: lead.hasCallback,
      callbackScheduled: lead.callbackScheduled,
      leadScore: lead.leadScore,
      sentiment: lead.sentiment,
    });

    const updatedLead = await CRMStorage.updateLead(id, req.userId!, { aiCategory });

    res.json(updatedLead);
  } catch (error: any) {
    console.error("[CRM] Error recategorizing lead:", error);
    res.status(500).json({ error: "Failed to recategorize lead" });
  }
});

/**
 * Backfill all leads with AI categorization
 */
router.post("/leads/backfill-categories", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const allLeads = await CRMStorage.getAllLeads(req.userId!);
    
    let updated = 0;
    for (const lead of allLeads) {
      const aiCategory = determineAICategory({
        hasAppointment: lead.hasAppointment,
        hasFormSubmission: lead.hasFormSubmission,
        hasTransfer: lead.hasTransfer,
        hasCallback: lead.hasCallback,
        callbackScheduled: lead.callbackScheduled,
        leadScore: lead.leadScore,
        sentiment: lead.sentiment,
      });

      if (aiCategory !== lead.aiCategory) {
        await CRMStorage.updateLead(lead.id, req.userId!, { aiCategory });
        updated++;
      }
    }

    res.json({ 
      success: true, 
      message: `Categorized ${updated} leads out of ${allLeads.length} total`,
      updated,
      total: allLeads.length,
    });
  } catch (error: any) {
    console.error("[CRM] Error backfilling categories:", error);
    res.status(500).json({ error: "Failed to backfill categories" });
  }
});

router.get("/leads/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const lead = await CRMStorage.getLeadById(id, req.userId!);

    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    res.json(lead);
  } catch (error: any) {
    console.error("[CRM] Error fetching lead:", error);
    res.status(500).json({ error: "Failed to fetch lead" });
  }
});

router.patch("/leads/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    
    // Get current lead state before update
    const previousLead = await CRMStorage.getLeadById(id, req.userId!);
    if (!previousLead) {
      return res.status(404).json({ error: "Lead not found" });
    }
    
    const previousStage = previousLead.stage;
    const previousStageId = previousLead.stageId;
    
    const { id: _id, userId: _userId, createdAt: _createdAt, ...allowedUpdates } = req.body;

    const lead = await CRMStorage.updateLead(id, req.userId!, allowedUpdates);

    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    // Log activity if stage or stageId actually changed after update
    const stageChanged = lead.stage !== previousStage || lead.stageId !== previousStageId;
    if (stageChanged) {
      const stages = await CRMStorage.getStagesByUser(req.userId!);
      const fromStageName = stages.find(s => s.id === previousStageId)?.name || previousStage;
      const toStageName = stages.find(s => s.id === lead.stageId)?.name || lead.stage;
      await CRMStorage.logStageChange(id, req.userId!, previousStage, lead.stage, fromStageName, toStageName);
    }

    res.json(lead);
  } catch (error: any) {
    console.error("[CRM] Error updating lead:", error);
    res.status(500).json({ error: "Failed to update lead" });
  }
});

router.patch("/leads/:id/stage", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { stage, stageId } = req.body;

    if (!stage) {
      return res.status(400).json({ error: "stage is required" });
    }

    const lead = await CRMStorage.updateLeadStage(id, req.userId!, stage, stageId);

    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    res.json(lead);
  } catch (error: any) {
    console.error("[CRM] Error updating lead stage:", error);
    res.status(500).json({ error: "Failed to update lead stage" });
  }
});

// ============================================================
// Bulk Actions
// ============================================================

// Every bulk endpoint fans out per-id database work (and tagging fans out per id *per tag*),
// so an unbounded body turns one request into millions of sequential writes that pin a
// connection and fill the shared database. Bound what a single request can ask for.
const MAX_BULK_IDS = 1000;
const MAX_BULK_TAGS = 20;
const MAX_TAG_LENGTH = 100;

// Repeating a capped bulk call is cheap for the caller and expensive for the database, so
// also cap how often one account can fire them - well above anything the CRM UI produces
// from real clicks, but low enough that a script can't saturate the connection pool.
const bulkActionRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyGenerator: (req: Request) => `crm-bulk:${(req as AuthRequest).userId || req.ip || "unknown"}`,
  message: "Too many bulk lead operations, please wait a moment and try again",
});

// Duplicate ids multiply the per-id work for free, and non-string entries never match a
// lead anyway - drop both before anything touches the database.
function dedupeLeadIds(ids: unknown[]): string[] {
  return Array.from(
    new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 128))
  );
}

router.post("/leads/bulk/ai-category", requireAuth, bulkActionRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const { ids, aiCategory } = req.body;

    if (!Array.isArray(ids) || !aiCategory) {
      return res.status(400).json({ error: "ids array and aiCategory are required" });
    }

    if (ids.length > MAX_BULK_IDS) {
      return res.status(400).json({ error: `Too many leads in one request (max ${MAX_BULK_IDS})` });
    }

    const column = boardColumnOf(aiCategory);
    if (!column) {
      return res.status(400).json({ error: "Invalid AI category" });
    }

    let updated = 0;
    for (const id of dedupeLeadIds(ids)) {
      const lead = await CRMStorage.getLeadById(id, req.userId!);
      if (lead) {
        await CRMStorage.updateLead(id, req.userId!, { aiCategory: categoryOfColumn(column) });
        await CRMStorage.createActivity({
          leadId: id,
          userId: req.userId!,
          activityType: "stage_change",
          title: "Category Changed",
          description: `Lead moved to ${boardColumnLabel(column)}`,
        });
        updated++;
      }
    }

    res.json({ success: true, count: updated });
  } catch (error: any) {
    console.error("[CRM] Error bulk updating AI category:", error);
    res.status(500).json({ error: "Failed to bulk update AI category" });
  }
});

router.post("/leads/bulk/stage", requireAuth, bulkActionRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const { ids, stage, stageId } = req.body;

    if (!Array.isArray(ids) || !stage) {
      return res.status(400).json({ error: "ids array and stage are required" });
    }

    if (ids.length > MAX_BULK_IDS) {
      return res.status(400).json({ error: `Too many leads in one request (max ${MAX_BULK_IDS})` });
    }

    const leadIds = dedupeLeadIds(ids);

    // Get stage name for activity logging
    const stages = await CRMStorage.getStagesByUser(req.userId!);
    const targetStage = stages.find(s => s.id === stageId || s.name.toLowerCase().replace(/\s+/g, "_") === stage);
    const stageName = targetStage?.name || stage;

    // Get current leads to log stage changes
    const currentLeads = await Promise.all(
      leadIds.map(id => CRMStorage.getLeadById(id, req.userId!))
    );

    const count = await CRMStorage.bulkUpdateStage(leadIds, req.userId!, stage, stageId);

    // Log activity for each lead
    for (const lead of currentLeads) {
      if (lead && lead.stage !== stage) {
        const fromStageName = stages.find(s => s.id === lead.stageId)?.name || lead.stage;
        await CRMStorage.logStageChange(lead.id, req.userId!, lead.stage, stage, fromStageName, stageName);
      }
    }

    // Log team member activity
    await logTeamActivity(req, "bulk_update_stage", "leads", undefined, {
      leadCount: leadIds.length,
      toStage: stageName,
    });

    res.json({ success: true, updated: count });
  } catch (error: any) {
    console.error("[CRM] Error bulk updating stage:", error);
    res.status(500).json({ error: "Failed to bulk update stage" });
  }
});

router.post("/leads/bulk/tags", requireAuth, bulkActionRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const { ids, tags } = req.body;

    if (!Array.isArray(ids) || !Array.isArray(tags)) {
      return res.status(400).json({ error: "ids and tags must be arrays" });
    }

    // The activity log below writes one row per (lead, tag) pair, so the two array lengths
    // multiply - without both caps a single request can queue billions of INSERTs.
    if (ids.length > MAX_BULK_IDS) {
      return res.status(400).json({ error: `Too many leads in one request (max ${MAX_BULK_IDS})` });
    }

    if (tags.length > MAX_BULK_TAGS) {
      return res.status(400).json({ error: `Too many tags in one request (max ${MAX_BULK_TAGS})` });
    }

    const leadIds = dedupeLeadIds(ids);
    const newTags = Array.from(
      new Set(
        tags.filter((tag): tag is string =>
          typeof tag === "string" && tag.trim().length > 0 && tag.length <= MAX_TAG_LENGTH
        )
      )
    );

    const count = await CRMStorage.bulkAddTags(leadIds, req.userId!, newTags);

    // Log tag activities
    for (const leadId of leadIds) {
      for (const tag of newTags) {
        await CRMStorage.logTagChange(leadId, req.userId!, "added", tag);
      }
    }

    // Log team member activity
    await logTeamActivity(req, "bulk_add_tags", "leads", undefined, {
      leadCount: leadIds.length,
      tags: newTags,
    });

    res.json({ success: true, updated: count });
  } catch (error: any) {
    console.error("[CRM] Error bulk adding tags:", error);
    res.status(500).json({ error: "Failed to bulk add tags" });
  }
});

router.post("/leads/bulk/assign", requireAuth, bulkActionRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const { ids, assignedUserId } = req.body;

    if (!Array.isArray(ids) || !assignedUserId) {
      return res.status(400).json({ error: "ids array and assignedUserId are required" });
    }

    if (ids.length > MAX_BULK_IDS) {
      return res.status(400).json({ error: `Too many leads in one request (max ${MAX_BULK_IDS})` });
    }

    const leadIds = dedupeLeadIds(ids);

    const count = await CRMStorage.bulkAssign(leadIds, req.userId!, assignedUserId);

    // Log team member activity
    await logTeamActivity(req, "bulk_assign_leads", "leads", undefined, {
      leadCount: leadIds.length,
      assignedToUserId: assignedUserId,
    });

    res.json({ success: true, updated: count });
  } catch (error: any) {
    console.error("[CRM] Error bulk assigning:", error);
    res.status(500).json({ error: "Failed to bulk assign" });
  }
});

// ============================================================
// Lead Notes
// ============================================================

router.get("/leads/:leadId/notes", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { leadId } = req.params;
    const lead = await CRMStorage.getLeadById(leadId, req.userId!);
    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }
    const notes = await CRMStorage.getNotesByLead(leadId, req.userId!);
    res.json(notes);
  } catch (error: any) {
    console.error("[CRM] Error fetching notes:", error);
    res.status(500).json({ error: "Failed to fetch notes" });
  }
});

router.post("/leads/:leadId/notes", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { leadId } = req.params;
    const { content } = req.body;

    if (!content) {
      return res.status(400).json({ error: "content is required" });
    }

    const lead = await CRMStorage.getLeadById(leadId, req.userId!);
    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    const note = await CRMStorage.createNote({
      leadId,
      userId: req.userId!,
      content,
    });

    // Log note activity
    await CRMStorage.logNoteAdded(leadId, req.userId!, note.id, content);

    // Log team member activity
    await logTeamActivity(req, "add_note", "lead", leadId, {
      noteId: note.id,
      contentPreview: content.substring(0, 100),
    });

    res.json(note);
  } catch (error: any) {
    console.error("[CRM] Error creating note:", error);
    res.status(500).json({ error: "Failed to create note" });
  }
});

router.patch("/notes/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { content } = req.body;

    if (!content) {
      return res.status(400).json({ error: "content is required" });
    }

    const note = await CRMStorage.updateNote(id, req.userId!, content);

    if (!note) {
      return res.status(404).json({ error: "Note not found" });
    }

    res.json(note);
  } catch (error: any) {
    console.error("[CRM] Error updating note:", error);
    res.status(500).json({ error: "Failed to update note" });
  }
});

router.delete("/notes/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await CRMStorage.deleteNote(id, req.userId!);

    if (!deleted) {
      return res.status(404).json({ error: "Note not found" });
    }

    // Log team member activity
    await logTeamActivity(req, "delete_note", "note", id);

    res.json({ success: true });
  } catch (error: any) {
    console.error("[CRM] Error deleting note:", error);
    res.status(500).json({ error: "Failed to delete note" });
  }
});

// ============================================================
// Lead Activities (Activity Timeline)
// ============================================================

router.get("/leads/:leadId/activities", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { leadId } = req.params;
    const activities = await CRMStorage.getActivitiesByLead(leadId, req.userId!);
    res.json(activities);
  } catch (error: any) {
    console.error("[CRM] Error fetching activities:", error);
    res.status(500).json({ error: "Failed to fetch activities" });
  }
});

router.post("/leads/bulk/delete", requireAuth, bulkActionRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const { ids } = req.body;

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: "ids must be a non-empty array" });
    }

    if (ids.length > MAX_BULK_IDS) {
      return res.status(400).json({ error: `Too many leads in one request (max ${MAX_BULK_IDS})` });
    }

    const leadIds = dedupeLeadIds(ids);
    if (leadIds.length === 0) {
      return res.status(400).json({ error: "ids must be a non-empty array" });
    }

    const deletedCount = await CRMStorage.bulkDeleteLeads(leadIds, req.userId!);

    // Log team member activity
    await logTeamActivity(req, "bulk_delete_leads", "leads", undefined, {
      deletedCount,
    });

    res.json({ deleted: deletedCount });
  } catch (error: any) {
    console.error("[CRM] Error bulk deleting leads:", error);
    res.status(500).json({ error: "Failed to bulk delete leads" });
  }
});

// ============================================================
// Analytics
// ============================================================

router.get("/analytics", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const analytics = await CRMStorage.getAnalytics(req.userId!);
    res.json(analytics);
  } catch (error: any) {
    console.error("[CRM] Error fetching analytics:", error);
    res.status(500).json({ error: "Failed to fetch analytics" });
  }
});

// ============================================================
// CSV Export
// ============================================================

router.get("/export/csv", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const leads = await CRMStorage.getAllLeads(req.userId!);
    const stages = await CRMStorage.getStagesByUser(req.userId!);
    const notes = await Promise.all(leads.map(l => CRMStorage.getNotesByLead(l.id, req.userId!)));

    // Create stage name lookup
    const stageNameMap = new Map<string, string>();
    for (const stage of stages) {
      stageNameMap.set(stage.id, stage.name);
    }

    // Group leads by stage
    const leadsByStage = new Map<string, typeof leads>();
    for (const lead of leads) {
      const stageName = lead.stageId ? (stageNameMap.get(lead.stageId) || lead.stage) : lead.stage;
      if (!leadsByStage.has(stageName)) {
        leadsByStage.set(stageName, []);
      }
      leadsByStage.get(stageName)!.push(lead);
    }

    // Build CSV content
    const csvRows: string[] = [];
    
    // Header row
    csvRows.push([
      "Stage",
      "First Name",
      "Last Name",
      "Phone",
      "Email",
      "Company",
      "Source Type",
      "Lead Score",
      "Sentiment",
      "AI Summary",
      "AI Next Action",
      "Has Appointment",
      "Appointment Date",
      "Has Form Submission",
      "Has Transfer",
      "Transferred To",
      "Has Callback",
      "Callback Scheduled",
      "Tags",
      "Notes",
      "Created At",
      "Updated At"
    ].map(col => `"${col}"`).join(","));

    // Data rows grouped by stage
    let leadIndex = 0;
    Array.from(leadsByStage.entries()).sort((a, b) => {
      const aStage = stages.find(s => s.name === a[0]);
      const bStage = stages.find(s => s.name === b[0]);
      return (aStage?.order || 0) - (bStage?.order || 0);
    }).forEach(([stageName, stageLeads]) => {
      for (const lead of stageLeads) {
        const leadNotes = notes[leadIndex] || [];
        const notesText = leadNotes.map(n => n.content).join(" | ");
        
        csvRows.push([
          stageName,
          lead.firstName || "",
          lead.lastName || "",
          lead.phone || "",
          lead.email || "",
          lead.company || "",
          lead.sourceType || "",
          lead.leadScore?.toString() || "",
          lead.sentiment || "",
          lead.aiSummary || "",
          lead.aiNextAction || "",
          lead.hasAppointment ? "Yes" : "No",
          lead.appointmentDate ? new Date(lead.appointmentDate).toISOString() : "",
          lead.hasFormSubmission ? "Yes" : "No",
          lead.hasTransfer ? "Yes" : "No",
          lead.transferredTo || "",
          lead.hasCallback ? "Yes" : "No",
          lead.callbackScheduled ? new Date(lead.callbackScheduled).toISOString() : "",
          (lead.tags || []).join(", "),
          notesText,
          lead.createdAt ? new Date(lead.createdAt).toISOString() : "",
          lead.updatedAt ? new Date(lead.updatedAt).toISOString() : ""
        ].map(col => {
          // Neutralize CSV/Excel formula injection (e.g. a lead's name/notes containing
          // "=HYPERLINK(...)") by prefixing a tab when the field starts with =, +, -, or @,
          // same mitigation as the shared escapeCSV() helper.
          let str = String(col);
          if (/^[=+\-@]/.test(str)) str = `\t${str}`;
          return `"${str.replace(/"/g, '""')}"`;
        }).join(","));
        
        leadIndex++;
      }
    });

    const csvContent = csvRows.join("\n");
    
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="leads-export-${new Date().toISOString().split("T")[0]}.csv"`);
    res.send(csvContent);
  } catch (error: any) {
    console.error("[CRM] Error exporting CSV:", error);
    res.status(500).json({ error: "Failed to export CSV" });
  }
});

// Get all unique tags
router.get("/tags", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const tags = await CRMStorage.getAllUniqueTags(req.userId!);
    res.json(tags);
  } catch (error: any) {
    console.error("[CRM] Error fetching tags:", error);
    res.status(500).json({ error: "Failed to fetch tags" });
  }
});

// ============================================================
// Category Preferences (Colors, Order, Sorting)
// ============================================================

router.get("/preferences", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const prefs = await CRMStorage.getOrCreateCategoryPreferences(req.userId!);
    res.json(prefs);
  } catch (error: any) {
    console.error("[CRM] Error fetching preferences:", error);
    res.status(500).json({ error: "Failed to fetch preferences" });
  }
});

router.patch("/preferences", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { 
      columnOrder, 
      colorOverrides, 
      columnSortPreferences,
      hideLeadsWithoutPhone,
      categoryPipelineMappings,
      hotScoreThreshold,
      warmScoreThreshold,
      hiddenCategories
    } = req.body;
    const prefs = await CRMStorage.updateCategoryPreferences(req.userId!, {
      columnOrder,
      colorOverrides,
      columnSortPreferences,
      hideLeadsWithoutPhone,
      categoryPipelineMappings,
      hotScoreThreshold,
      warmScoreThreshold,
      hiddenCategories,
    });
    res.json(prefs);
  } catch (error: any) {
    console.error("[CRM] Error updating preferences:", error);
    res.status(500).json({ error: "Failed to update preferences" });
  }
});

router.patch("/preferences/color/:categoryId", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { categoryId } = req.params;
    const { color } = req.body;
    if (!color) {
      return res.status(400).json({ error: "color is required" });
    }
    const prefs = await CRMStorage.updateCategoryColor(req.userId!, categoryId, color);
    res.json(prefs);
  } catch (error: any) {
    console.error("[CRM] Error updating color:", error);
    res.status(500).json({ error: "Failed to update color" });
  }
});

router.patch("/preferences/order", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { columnOrder } = req.body;
    if (!Array.isArray(columnOrder)) {
      return res.status(400).json({ error: "columnOrder must be an array" });
    }
    // This is the order of the fixed AI category columns, so a legitimate value is a
    // handful of short ids. Without a bound the whole 2 MB body is persisted in the
    // preferences row, which GET /leads re-reads on every request.
    if (
      columnOrder.length > 50 ||
      !columnOrder.every((id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 128)
    ) {
      return res.status(400).json({ error: "columnOrder must be an array of category ids" });
    }
    const prefs = await CRMStorage.updateColumnOrder(req.userId!, columnOrder);
    res.json(prefs);
  } catch (error: any) {
    console.error("[CRM] Error updating order:", error);
    res.status(500).json({ error: "Failed to update order" });
  }
});

router.patch("/preferences/sort/:categoryId", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { categoryId } = req.params;
    const { sortBy } = req.body;
    if (!["newest", "oldest", "score-high", "score-low"].includes(sortBy)) {
      return res.status(400).json({ error: "sortBy must be one of: newest, oldest, score-high, score-low" });
    }
    const prefs = await CRMStorage.updateColumnSort(req.userId!, categoryId, sortBy);
    res.json(prefs);
  } catch (error: any) {
    console.error("[CRM] Error updating sort:", error);
    res.status(500).json({ error: "Failed to update sort" });
  }
});

export default router;
