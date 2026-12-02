"use strict";

import { Router, Request, Response } from "express";
import { RouteContext, AuthRequest } from "./common";
import { eq, and } from "drizzle-orm";
import { 
  campaigns, contacts, calls, agents, phoneNumbers, incomingConnections, sipPhoneNumbers, plivoPhoneNumbers 
} from "@shared/schema";
import { ElevenLabsService, takesFirstMessageOverride } from "../services/elevenlabs";
import { ElevenLabsPoolService } from "../services/elevenlabs-pool";
import { BatchCallingService } from "../services/batch-calling";
import { PlanLimitExceededError } from "../services/contact-upload-service";
import { ScheduleInputError, scheduleUpdateFrom } from "@shared/campaign-schedule";
import { launchErrorMessage } from "../services/campaign-launch-errors";
import { autoStartFields } from "../services/campaign-auto-start";
import { deleteEngineCallsForCampaign, isNonElevenLabsBatchJob } from "../calling/engine-campaign-calls";
import { addContactsToCampaign, CampaignContactError, removeContactFromCampaign, typedContact } from "../services/campaign-contacts";
import { getPluginStatus } from "../plugins/loader";
import { strictRateLimiter } from "../middleware/rateLimiter";
import { checkDial } from "../calling/compliance";
import { campaignPreflight } from "../calling/preflight";
import { callGreeting, ensureElevenLabsGreeting, firstWords } from "../calling/greeting";
import { pool } from "../db";

/** Answers a failed contact add / remove: the plan limit, a refused contact, or a generic error. */
function sendContactError(res: Response, error: unknown, fallback: string) {
  if (error instanceof PlanLimitExceededError) {
    return res.status(403).json({
      error: error.message,
      upgradeRequired: error.upgradeRequired,
      currentContacts: error.currentContacts,
      maxContacts: error.maxContacts,
    });
  }
  if (error instanceof CampaignContactError) return res.status(error.status).json({ error: error.message });
  console.error(`${fallback}:`, error);
  return res.status(500).json({ error: fallback });
}

export function createCampaignRoutes(ctx: RouteContext): Router {
  const router = Router();
  const { 
    db, storage, authenticateToken, authenticateHybrid, upload, escapeCSV,
    campaignExecutor, webhookDeliveryService, contactUploadService
  } = ctx;

  // Get all campaigns
  router.get("/api/campaigns", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const requestsPagination = req.query.page !== undefined || req.query.pageSize !== undefined;

      if (requestsPagination) {
        const page = parseInt(req.query.page as string, 10) || 1;
        const pageSize = parseInt(req.query.pageSize as string, 10) || 25;
        const offset = (page - 1) * pageSize;

        const [paginatedCampaigns, totalItems] = await Promise.all([
          storage.getUserCampaigns(req.userId!, pageSize, offset),
          storage.getUserCampaignsCount(req.userId!)
        ]);

        const totalPages = Math.ceil(totalItems / pageSize);

        res.json({
          data: paginatedCampaigns,
          pagination: {
            page,
            pageSize,
            totalItems,
            totalPages
          }
        });
      } else {
        const allCampaigns = await storage.getUserCampaigns(req.userId!);
        res.json(allCampaigns);
      }
    } catch (error: any) {
      console.error("Get campaigns error:", error);
      res.status(500).json({ error: "Failed to get campaigns" });
    }
  });

  // Get deleted campaigns
  router.get("/api/campaigns/deleted", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const deletedCampaigns = await storage.getUserDeletedCampaigns(req.userId!);
      res.json(deletedCampaigns);
    } catch (error: any) {
      console.error("Get deleted campaigns error:", error);
      res.status(500).json({ error: "Failed to get deleted campaigns" });
    }
  });

  // Restore a deleted campaign
  router.patch("/api/campaigns/:id/restore", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaignIncludingDeleted(req.params.id);
      
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Access denied" });
      }
      
      if (!campaign.deletedAt) {
        return res.status(400).json({ error: "Campaign is not deleted" });
      }
      
      await storage.restoreCampaign(req.params.id);
      
      const restoredCampaign = await storage.getCampaign(req.params.id);
      res.json(restoredCampaign);
    } catch (error: any) {
      console.error("Restore campaign error:", error);
      res.status(500).json({ error: "Failed to restore campaign" });
    }
  });

  // Permanently delete a deleted campaign
  router.delete("/api/campaigns/:id/permanent", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaignIncludingDeleted(req.params.id);

      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Access denied" });
      }

      if (!campaign.deletedAt) {
        return res.status(400).json({ error: "Campaign must be deleted before it can be permanently removed" });
      }

      await storage.permanentlyDeleteCampaign(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Permanently delete campaign error:", error);
      res.status(500).json({ error: "Failed to permanently delete campaign" });
    }
  });

  // Create campaign
  router.post("/api/campaigns", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const {
        name, type, goal, script, flowId, agentId, voiceId, phoneNumberId, sipPhoneNumberId, plivoPhoneNumberId, scheduledFor,
        scheduleEnabled, scheduleTimeStart, scheduleTimeEnd, scheduleDays, scheduleTimezone,
      } = req.body;

      if (!name || !type) {
        return res.status(400).json({ error: "Name and type are required" });
      }

      if (!agentId) {
        return res.status(400).json({ error: "Please select an agent for this campaign" });
      }

      if (flowId && script) {
        return res.status(400).json({ error: "Cannot use both visual flow and custom script. Please choose one." });
      }

      const user = await storage.getUser(req.userId!);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      const plan = await storage.getPlanByName(user.planType || "free");
      if (!plan) {
        return res.status(500).json({ error: "Plan configuration not found" });
      }

      const existingCampaigns = await storage.getUserCampaigns(req.userId!);
      // Skip limit check if explicitly unlimited (-1 or 999)
      if (plan.maxCampaigns !== -1 && plan.maxCampaigns !== 999 && existingCampaigns.length >= plan.maxCampaigns) {
        return res.status(403).json({ 
          error: `Campaign limit reached. Your ${plan.displayName} allows maximum ${plan.maxCampaigns} campaign(s).`,
          upgradeRequired: true
        });
      }

      const agent = await storage.getAgent(agentId);
      if (!agent || agent.userId !== req.userId) {
        return res.status(403).json({ error: "Invalid agent selection" });
      }

      if (phoneNumberId) {
        const phoneNumber = await storage.getPhoneNumber(phoneNumberId);
        if (!phoneNumber) {
          return res.status(403).json({ error: "Invalid phone number selection" });
        }
        
        const isOwned = phoneNumber.userId === req.userId;
        const isSystemPool = phoneNumber.userId === null && phoneNumber.isSystemPool === true;
        
        if (isSystemPool && user.planType === "pro") {
          return res.status(403).json({ 
            error: "Pro users cannot use system numbers",
            message: "As a Pro plan user, please purchase your own phone number for campaigns. System pool numbers are only available for Free plan users."
          });
        }
        
        if (!isOwned && !isSystemPool) {
          return res.status(403).json({ error: "Invalid phone number selection" });
        }

        // A number already connected as an incoming line can also be used for outbound
        // campaigns — one Twilio number handles both directions, so this no longer blocks it.
      }

      // Validate SIP phone number if provided (only when SIP plugin is enabled)
      if (sipPhoneNumberId) {
        const plugins = await getPluginStatus();
        const sipPlugin = plugins.find(p => p.name === "sip-engine");
        if (!sipPlugin?.enabled) {
          return res.status(400).json({ error: "SIP Engine plugin is not enabled" });
        }

        const [sipPhoneNumber] = await db
          .select()
          .from(sipPhoneNumbers)
          .where(eq(sipPhoneNumbers.id, sipPhoneNumberId))
          .limit(1);

        if (!sipPhoneNumber) {
          return res.status(404).json({ error: "SIP phone number not found" });
        }

        // Validate ownership
        if (sipPhoneNumber.userId !== req.userId) {
          return res.status(403).json({ error: "You don't have access to this SIP phone number" });
        }

        // Validate engine compatibility with agent
        if (agent.telephonyProvider && sipPhoneNumber.engine !== agent.telephonyProvider) {
          return res.status(400).json({ 
            error: "Engine mismatch",
            message: `The selected SIP phone number uses ${sipPhoneNumber.engine} engine but the agent uses ${agent.telephonyProvider}. Please select a compatible phone number.`
          });
        }
      }

      // Validate Plivo phone number if provided
      if (plivoPhoneNumberId) {
        const [plivoPhoneNumber] = await db
          .select()
          .from(plivoPhoneNumbers)
          .where(eq(plivoPhoneNumbers.id, plivoPhoneNumberId))
          .limit(1);

        if (!plivoPhoneNumber) {
          return res.status(404).json({ error: "Plivo phone number not found" });
        }

        // Validate ownership
        if (plivoPhoneNumber.userId !== req.userId) {
          return res.status(403).json({ error: "You don't have access to this Plivo phone number" });
        }

        // Validate agent is using Plivo telephony
        if (agent.telephonyProvider !== "plivo" && agent.telephonyProvider !== "plivo_openai") {
          return res.status(400).json({ 
            error: "Engine mismatch",
            message: `Cannot use a Plivo phone number with a ${agent.telephonyProvider || "Twilio"} agent. Please select a Plivo agent for this campaign.`
          });
        }
      }

      const scheduleFields = {
        scheduleEnabled: scheduleEnabled ?? false,
        scheduleTimeStart: scheduleTimeStart || null,
        scheduleTimeEnd: scheduleTimeEnd || null,
        scheduleDays: Array.isArray(scheduleDays) ? scheduleDays : null,
        scheduleTimezone: scheduleTimezone || "America/New_York",
      };
      // With a schedule it starts on its own when the calling window opens (once it has contacts).
      const start = autoStartFields({ status: "pending", scheduledFor: null, ...scheduleFields }, scheduledFor ? new Date(scheduledFor) : null);
      const campaign = await storage.createCampaign({
        userId: req.userId!,
        agentId,
        voiceId: voiceId || null,
        phoneNumberId: phoneNumberId || null,
        sipPhoneNumberId: sipPhoneNumberId || null,
        plivoPhoneNumberId: plivoPhoneNumberId || null,
        flowId: flowId || null,
        name,
        type,
        goal: goal || null,
        script: script || null,
        status: start.status ?? "pending",
        totalContacts: 0,
        scheduledFor: start.scheduledFor ?? (scheduledFor || null),
        // The "Schedule" wizard step (time window + days + timezone) collected these and
        // showed them on the Review step, but this route never read or persisted any of
        // them — the campaign ran with no schedule restriction regardless of what was
        // configured.
        ...scheduleFields,
        startedAt: null,
        completedAt: null,
      });

      res.json(campaign);
    } catch (error: any) {
      console.error("Create campaign error:", error);
      res.status(500).json({ error: "Failed to create campaign" });
    }
  });

  // Get single campaign
  router.get("/api/campaigns/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.id);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      res.json(campaign);
    } catch (error: any) {
      console.error("Get campaign error:", error);
      res.status(500).json({ error: "Failed to get campaign" });
    }
  });

  // Export campaign data
  router.get("/api/campaigns/:id/export", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.id);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      // CAL-07: the outcome column, and ?outcome= to export only those calls.
      const outcomeFilter = typeof req.query.outcome === "string" && req.query.outcome ? req.query.outcome : null;
      const callsList = (await withOutcomes(req.userId!, await storage.getCampaignCalls(campaign.id)))
        .filter((c) => !outcomeFilter || c.outcome === outcomeFilter);
      
      const contactIds = callsList.map(c => c.contactId).filter(Boolean) as string[];
      const uniqueContactIds = Array.from(new Set(contactIds));
      const contactsArray = await Promise.all(
        uniqueContactIds.map(id => storage.getContact(id))
      );
      
      const contactMap = new Map(
        contactsArray.filter(Boolean).map(c => [c!.id, c])
      );
      
      const headers = [
        "Contact Name",
        "Phone Number",
        "Email",
        "Call Status",
        "Lead Classification",
        "Outcome",
        "Duration (seconds)",
        "Call Started",
        "Call Ended",
        "Transcript",
        "AI Summary",
        "Error Message"
      ];

      const csvRows = [headers.join(",")];

      for (const call of callsList) {
        const contact = call.contactId ? contactMap.get(call.contactId) : undefined;
        const fullName = contact ? `${contact.firstName} ${contact.lastName || ""}`.trim() : "";
        const phone = contact?.phone || "";
        const email = contact?.email || "";
        
        const row = [
          escapeCSV(fullName),
          escapeCSV(phone),
          escapeCSV(email),
          escapeCSV(call.status || ""),
          escapeCSV(call.classification || ""),
          escapeCSV(call.outcomeLabel || ""),
          call.duration || 0,
          escapeCSV(call.startedAt ? new Date(call.startedAt).toISOString() : ""),
          escapeCSV(call.endedAt ? new Date(call.endedAt).toISOString() : ""),
          escapeCSV(call.transcript || ""),
          escapeCSV(call.aiSummary || ""),
          ""
        ];
        
        csvRows.push(row.join(","));
      }

      const csv = csvRows.join("\n");
      const filename = `campaign-${campaign.name.replace(/[^a-z0-9]/gi, "-")}-${new Date().toISOString().split("T")[0]}.csv`;
      
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (error: any) {
      console.error("Export campaign error:", error);
      res.status(500).json({ error: "Failed to export campaign" });
    }
  });

  // Update campaign
  router.patch("/api/campaigns/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.id);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      const { agentId, voiceId, phoneNumberId, sipPhoneNumberId, plivoPhoneNumberId, name, type, goal, script, scheduledFor } = req.body;

      if (agentId) {
        const agent = await storage.getAgent(agentId);
        if (!agent || agent.userId !== req.userId) {
          return res.status(403).json({ error: "Invalid agent selection" });
        }
      }

      if (phoneNumberId) {
        const phoneNumber = await storage.getPhoneNumber(phoneNumberId);
        if (!phoneNumber || phoneNumber.userId !== req.userId) {
          return res.status(403).json({ error: "Invalid phone number selection" });
        }
      }

      if (plivoPhoneNumberId) {
        const [plivoPhoneNumber] = await db
          .select()
          .from(plivoPhoneNumbers)
          .where(eq(plivoPhoneNumbers.id, plivoPhoneNumberId))
          .limit(1);
        if (!plivoPhoneNumber || plivoPhoneNumber.userId !== req.userId) {
          return res.status(403).json({ error: "Invalid Plivo phone number selection" });
        }
      }

      // Validate SIP phone number if provided (only when SIP plugin is enabled)
      if (sipPhoneNumberId) {
        const plugins = await getPluginStatus();
        const sipPlugin = plugins.find(p => p.name === "sip-engine");
        if (!sipPlugin?.enabled) {
          return res.status(400).json({ error: "SIP Engine plugin is not enabled" });
        }
        
        const [sipPhone] = await db
          .select()
          .from(sipPhoneNumbers)
          .where(and(
            eq(sipPhoneNumbers.id, sipPhoneNumberId),
            eq(sipPhoneNumbers.userId, req.userId!)
          ))
          .limit(1);
        
        if (!sipPhone) {
          return res.status(403).json({ error: "Invalid SIP phone number selection" });
        }

        // Validate engine compatibility with agent (if agentId is being updated or already set)
        const targetAgentId = agentId || campaign.agentId;
        if (targetAgentId) {
          const agent = await storage.getAgent(targetAgentId);
          if (agent?.telephonyProvider && sipPhone.engine !== agent.telephonyProvider) {
            return res.status(400).json({ 
              error: "Engine mismatch",
              message: `The selected SIP phone number uses ${sipPhone.engine} engine but the agent uses ${agent.telephonyProvider}. Please select a compatible phone number.`
            });
          }
        }
      }

      const allowedUpdate: Record<string, any> = {};
      if (name !== undefined) allowedUpdate.name = name;
      if (type !== undefined) allowedUpdate.type = type;
      if (goal !== undefined) allowedUpdate.goal = goal;
      if (script !== undefined) allowedUpdate.script = script;
      if (agentId !== undefined) allowedUpdate.agentId = agentId;
      if (voiceId !== undefined) allowedUpdate.voiceId = voiceId;
      if (phoneNumberId !== undefined) allowedUpdate.phoneNumberId = phoneNumberId;
      if (sipPhoneNumberId !== undefined) allowedUpdate.sipPhoneNumberId = sipPhoneNumberId;
      if (plivoPhoneNumberId !== undefined) allowedUpdate.plivoPhoneNumberId = plivoPhoneNumberId;
      if (scheduledFor !== undefined) allowedUpdate.scheduledFor = scheduledFor;
      // The calling window (start / end time, days, time zone, on/off) was missing here, so edits were dropped.
      try {
        Object.assign(allowedUpdate, scheduleUpdateFrom(req.body ?? {}));
      } catch (e) {
        if (e instanceof ScheduleInputError) return res.status(400).json({ error: e.message });
        throw e;
      }
      // A schedule turned on (or changed) on a campaign that hasn't started makes it start on its own; turned off,
      // it waits for Start again.
      const scheduleTouched = ["scheduleEnabled", "scheduleTimeStart", "scheduleTimeEnd", "scheduleDays", "scheduleTimezone", "scheduledFor"]
        .some((k) => k in allowedUpdate);
      if (scheduleTouched) {
        Object.assign(allowedUpdate, autoStartFields({ ...campaign, ...allowedUpdate }, scheduledFor ? new Date(scheduledFor) : null));
      }

      await storage.updateCampaign(req.params.id, allowedUpdate);
      // Contacts waiting for the old calling window are re-checked against the new one at the next dial (their
      // wait time came from the old window: a campaign moved to 17:53 still waited for tomorrow's old start).
      if (scheduleTouched) {
        await pool.query(`UPDATE contacts SET next_call_at = NULL WHERE campaign_id = $1 AND status = 'pending' AND next_call_at IS NOT NULL`, [campaign.id]);
      }
      const updated = await storage.getCampaign(req.params.id);
      res.json(updated);
    } catch (error: any) {
      console.error("Update campaign error:", error);
      res.status(500).json({ error: "Failed to update campaign" });
    }
  });

  // Delete campaign
  router.delete("/api/campaigns/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.id);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      await storage.deleteCampaign(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Delete campaign error:", error);
      res.status(500).json({ error: "Failed to delete campaign" });
    }
  });

  // Get campaign contacts
  router.get("/api/campaigns/:campaignId/contacts", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      const contactsList = await storage.getCampaignContacts(req.params.campaignId);
      res.json(contactsList);
    } catch (error: any) {
      console.error("Get contacts error:", error);
      res.status(500).json({ error: "Failed to get contacts" });
    }
  });

  // Upload contacts to campaign
  router.post("/api/campaigns/:campaignId/contacts/upload", authenticateToken, upload.single("file"), async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }
      const fileContent = await contactUploadService.readFileContent(req.file);
      const parsedRows = contactUploadService.parseContactsFromCSV(fileContent, req.params.campaignId);
      res.json(await addContactsToCampaign(campaign, parsedRows));
    } catch (error: any) {
      sendContactError(res, error, "Failed to upload contacts");
    }
  });

  // One contact typed in on the campaign page (no CSV).
  router.post("/api/campaigns/:campaignId/contacts", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      const result = await addContactsToCampaign(campaign, [typedContact(campaign.id, req.body ?? {})]);
      if (!result.count && result.removedDnc) {
        return res.status(400).json({ error: "This number is on your do-not-call list, so it was not added" });
      }
      res.json(result);
    } catch (error: any) {
      sendContactError(res, error, "Failed to add the contact");
    }
  });

  router.delete("/api/campaigns/:campaignId/contacts/:contactId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      await removeContactFromCampaign(campaign, req.params.contactId);
      res.json({ success: true });
    } catch (error: any) {
      sendContactError(res, error, "Failed to remove the contact");
    }
  });

  // Get campaign calls
  router.get("/api/campaigns/:campaignId/calls", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      // CAL-07: each call with its outcome; ?outcome= filters by it.
      const callsList = await withOutcomes(req.userId!, await storage.getCampaignCalls(req.params.campaignId));
      const outcome = typeof req.query.outcome === "string" && req.query.outcome ? req.query.outcome : null;
      res.json(outcome ? callsList.filter((c) => c.outcome === outcome) : callsList);
    } catch (error: any) {
      console.error("Get campaign calls error:", error);
      res.status(500).json({ error: "Failed to get campaign calls" });
    }
  });

  // Get campaign batch job (campaignId param version)
  router.get("/api/campaigns/:campaignId/batch", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      if (!campaign.batchJobId) {
        return res.status(404).json({ error: "No batch job associated with this campaign" });
      }

      // Twilio / Plivo + OpenAI runs have no ElevenLabs batch: their status comes from their own calls.
      if (isNonElevenLabsBatchJob(campaign.batchJobId)) {
        const batchJob = await campaignExecutor.getBatchJobStatus(campaign.id);
        if (!batchJob) return res.status(404).json({ error: "No batch job associated with this campaign" });
        return res.json({ batchJob, stats: BatchCallingService.getBatchStats(batchJob) });
      }

      if (!campaign.agentId) {
        return res.status(400).json({ error: "Campaign has no agent assigned" });
      }

      const agent = await storage.getAgent(campaign.agentId);
      if (!agent) {
        return res.status(400).json({ error: "Agent not found" });
      }

      const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
      if (!credential) {
        return res.status(500).json({ error: "No credential found for agent" });
      }

      const batchService = new BatchCallingService(credential.apiKey);
      const batchJob = await batchService.getBatch(campaign.batchJobId);
      const stats = BatchCallingService.getBatchStats(batchJob);

      res.json({ batchJob, stats });
    } catch (error: any) {
      console.error("Get batch job error:", error);
      res.status(500).json({ error: "Failed to get batch job status" });
    }
  });

  // Cancel campaign batch job
  router.post("/api/campaigns/:campaignId/batch/cancel", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      if (!campaign.batchJobId) {
        return res.status(400).json({ error: "No batch job to cancel" });
      }

      if (!campaign.agentId) {
        return res.status(400).json({ error: "Campaign has no agent assigned" });
      }

      const agent = await storage.getAgent(campaign.agentId);
      if (!agent) {
        return res.status(400).json({ error: "Agent not found" });
      }

      const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
      if (!credential) {
        return res.status(500).json({ error: "No credential found for agent" });
      }

      const batchService = new BatchCallingService(credential.apiKey);
      const result = await batchService.cancelBatch(campaign.batchJobId);

      await storage.updateCampaign(campaign.id, {
        status: "cancelled",
        batchJobStatus: "cancelled",
      });

      res.json({ success: true, result });
    } catch (error: any) {
      console.error("Cancel batch job error:", error);
      res.status(500).json({ error: "Failed to cancel batch job" });
    }
  });

  // Retry campaign batch job
  router.post("/api/campaigns/:campaignId/batch/retry", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const campaign = await storage.getCampaign(req.params.campaignId);
      if (!campaign || campaign.userId !== req.userId) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      if (!campaign.batchJobId) {
        return res.status(400).json({ error: "No batch job to retry" });
      }

      if (!campaign.agentId) {
        return res.status(400).json({ error: "Campaign has no agent assigned" });
      }

      const agent = await storage.getAgent(campaign.agentId);
      if (!agent) {
        return res.status(400).json({ error: "Agent not found" });
      }

      const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
      if (!credential) {
        return res.status(500).json({ error: "No credential found for agent" });
      }

      // CAL-01/02: a new screened batch of the contacts not reached yet, instead of ElevenLabs
      // re-dialing its own list (which would skip DNC, call caps and calling hours).
      const { batchJob: result, contactsToCall } = await campaignExecutor.resumeWithNewBatch(campaign.id);

      res.json({ success: true, result, contactsToCall });
    } catch (error: any) {
      console.error("Retry batch job error:", error);
      res.status(500).json({ error: "Failed to retry batch job" });
    }
  });

  // Validate campaign before execution
  router.get("/api/campaigns/:id/validate", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      
      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      
      const validation = await campaignExecutor.validateCampaign(id);
      
      res.json({
        valid: validation.valid,
        errors: validation.errors,
        warnings: validation.warnings,
        canStart: validation.valid,
      });
    } catch (error: any) {
      console.error("Campaign validation error:", error);
      res.status(500).json({ error: "Failed to validate campaign" });
    }
  });

  // Execute campaign
  // Re-run a campaign that has already finished.
  //
  // `/execute` deliberately refuses anything that is not pending/draft/scheduled, so a campaign
  // that has completed (or failed) had no route back: its contacts are marked completed/failed and
  // the queue builder skips those, so even forcing the status back would dial nobody. Operators
  // were left creating a duplicate campaign, or asking someone to reset rows by hand.
  //
  // This clears the previous run - contact statuses, call rows, counters - and hands straight over
  // to the same execute path, so there is exactly one code path that starts calls.
  router.post("/api/campaigns/:id/restart", authenticateHybrid, strictRateLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;

      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      // Never reset a live run - that would orphan calls already in flight.
      if (campaign.status === "running" || campaign.status === "in_progress") {
        return res.status(400).json({ error: "Campaign is currently running. Stop it before restarting." });
      }

      const previousCalls = await db
        .select({ id: calls.id })
        .from(calls)
        .where(eq(calls.campaignId, id));

      if (previousCalls.length > 0) {
        const ids = previousCalls.map(c => c.id);
        const { flowExecutions } = await import("@shared/schema");
        const { inArray } = await import("drizzle-orm");
        // flow_executions first: it holds an FK on call_id.
        await db.delete(flowExecutions).where(inArray(flowExecutions.callId, ids));
        await db.delete(calls).where(inArray(calls.id, ids));
      }

      // The queue only loads contacts that are neither completed nor failed, so this is the line
      // that actually makes a re-run dial anybody. A re-run is a fresh start: the attempt count and the
      // retry wait go too, or the attempts rule ("1 attempt per contact") would finish everyone undialled.
      await db
        .update(contacts)
        .set({ status: "pending", attempts: 0, lastAttemptAt: null, nextCallAt: null })
        .where(eq(contacts.campaignId, id));

      await db.update(campaigns).set({
        status: "pending",
        completedCalls: 0,
        failedCalls: 0,
        startedAt: null,
        batchJobId: null,
        batchJobStatus: null,
        errorMessage: null,
      } as any).where(eq(campaigns.id, id));

      const engineCalls = await deleteEngineCallsForCampaign(id);
      console.log(`🔁 [Campaign] Restarted ${id}: cleared ${previousCalls.length + engineCalls} call row(s), contacts reset to pending`);

      res.json({
        success: true,
        message: "Campaign reset and ready to start",
        clearedCalls: previousCalls.length,
        status: "pending",
      });
    } catch (error: any) {
      console.error("Campaign restart error:", error);
      res.status(500).json({ error: "Failed to restart campaign" });
    }
  });

  router.post("/api/campaigns/:id/execute", authenticateHybrid, strictRateLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      
      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      
      if (campaign.status !== "pending" && campaign.status !== "draft" && campaign.status !== "scheduled") {
        return res.status(400).json({ error: "Campaign is already running or completed" });
      }

      // CAL-04: the campaign's lists / segments become its contacts now (segments as they are at launch).
      try {
        const { syncAudience } = await import("../contact-lists/service");
        await syncAudience(req.userId!, campaign.id);
        // CAL-12: every contact gets its A/B variant before the first dial (exact shares).
        const { assignVariants } = await import("../campaign-variants/service");
        await assignVariants(campaign.id);
        Object.assign(campaign, await storage.getCampaign(campaign.id));
      } catch (e: any) {
        return res.status(e?.status ?? 500).json({ error: e?.message ?? "The campaign's lists could not be applied" });
      }
      
      // Check for phone number based on agent type
      // SIP phone numbers are only valid when SIP plugin is enabled
      let hasSipPhoneNumber = false;
      if ((campaign as any).sipPhoneNumberId) {
        const plugins = await getPluginStatus();
        const sipPlugin = plugins.find(p => p.name === "sip-engine");
        if (!sipPlugin?.enabled) {
          // SIP phone number is configured but plugin is disabled - return clear error
          return res.status(400).json({ 
            error: "SIP Engine plugin is not enabled",
            message: "This campaign uses a SIP phone number, but the SIP Engine plugin is currently disabled. Please contact your administrator to enable the plugin."
          });
        }
        // Verify the SIP phone number exists and belongs to user
        const [sipPhone] = await db
          .select()
          .from(sipPhoneNumbers)
          .where(and(
            eq(sipPhoneNumbers.id, (campaign as any).sipPhoneNumberId),
            eq(sipPhoneNumbers.userId, req.userId!)
          ))
          .limit(1);
        hasSipPhoneNumber = !!sipPhone;
      }
      
      if (!campaign.agentId || (!campaign.phoneNumberId && !campaign.plivoPhoneNumberId && !hasSipPhoneNumber)) {
        return res.status(400).json({ error: "Campaign must have agent and phone number configured" });
      }
      
      // A number connected as an incoming line is still fine to run this campaign on — one
      // number can be used for both inbound and outbound.

      const user = await storage.getUser(req.userId!);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      
      const totalContacts = campaign.totalContacts || 0;
      if (totalContacts === 0) {
        return res.status(400).json({ error: "Campaign has no contacts. Please add contacts before starting." });
      }
      
      const estimatedMinutes = totalContacts * 2;
      const estimatedCredits = estimatedMinutes;
      
      if (user.credits < estimatedCredits) {
        return res.status(402).json({ 
          error: "Insufficient credits",
          message: `You need approximately ${estimatedCredits} credits to run this campaign (${totalContacts} contacts × ~2 min/call). You currently have ${user.credits} credits. Please purchase more credits to continue.`,
          required: estimatedCredits,
          available: user.credits
        });
      }
      
      // CAL-01/02: DNC / opt-outs are skipped per contact; missing consent blocks launch when the policy says so.
      const compliance = await campaignPreflight(campaign.userId, id);
      if (compliance.blocked) {
        return res.status(409).json({ error: compliance.warnings.join(" "), code: "CONSENT_REQUIRED", compliance });
      }

      const result = await campaignExecutor.executeCampaign(id);

      webhookDeliveryService.triggerEvent(req.userId!, "campaign.started", {
        campaign: { 
          id: campaign.id, 
          name: campaign.name, 
          type: campaign.type,
          totalContacts: campaign.totalContacts,
          agentId: campaign.agentId,
          phoneNumberId: campaign.phoneNumberId,
        },
        startedAt: new Date().toISOString(),
        totalCallsScheduled: result.batchJob.total_calls_scheduled,
        batchJobId: result.batchJob.id,
      }, id).catch(err => {
        console.error("❌ [Webhook] Error triggering campaign.started event:", err);
      });
      
      res.json({ 
        message: "Campaign started with batch job", 
        campaignId: id,
        batchJobId: result.batchJob.id,
        batchJobStatus: result.batchJob.status,
        totalCallsScheduled: result.batchJob.total_calls_scheduled,
        estimatedCredits,
        availableCredits: user.credits,
        compliance,
      });
    } catch (error: any) {
      console.error("Campaign execution error:", error);
      const { status, message } = launchErrorMessage(error, "Failed to execute campaign");
      res.status(status).json({ error: message });
    }
  });

  // Cancel campaign
  router.post("/api/campaigns/:id/cancel", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      
      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      
      if (!campaign.batchJobId) {
        return res.status(400).json({ error: "Campaign has no active batch job to cancel" });
      }
      
      const batchJob = await campaignExecutor.cancelCampaign(id);
      
      res.json({ 
        message: "Campaign cancelled", 
        campaignId: id,
        batchJob
      });
    } catch (error: any) {
      console.error("Campaign cancel error:", error);
      res.status(500).json({ error: "Failed to cancel campaign" });
    }
  });

  // Retry campaign
  router.post("/api/campaigns/:id/retry", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      
      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      
      if (!campaign.batchJobId) {
        return res.status(400).json({ error: "Campaign has no batch job to retry" });
      }
      
      const batchJob = await campaignExecutor.retryCampaign(id);
      
      res.json({ 
        message: "Campaign retry started", 
        campaignId: id,
        batchJob
      });
    } catch (error: any) {
      console.error("Campaign retry error:", error);
      res.status(500).json({ error: "Failed to retry campaign" });
    }
  });

  // Stop campaign (legacy)
  router.post("/api/campaigns/:id/stop", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      
      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      
      if (campaign.batchJobId) {
        await campaignExecutor.cancelCampaign(id);
      } else {
        await campaignExecutor.stopCampaign(id);
      }
      
      res.json({ message: "Campaign stopped", campaignId: id });
    } catch (error: any) {
      console.error("Campaign stop error:", error);
      res.status(500).json({ error: "Failed to stop campaign" });
    }
  });

  // Pause campaign
  router.post("/api/campaigns/:id/pause", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      
      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      
      if (campaign.status !== "running" && campaign.status !== "in-progress" && campaign.status !== "in_progress") {
        return res.status(400).json({ error: "Campaign is not running" });
      }
      
      if (campaign.batchJobId) {
        const batchJob = await campaignExecutor.pauseCampaign(id, "manual");
        res.json({ 
          message: "Campaign paused", 
          campaignId: id,
          batchJob
        });
      } else {
        await storage.updateCampaign(id, {
          status: "paused",
        });
        
        webhookDeliveryService.triggerEvent(req.userId!, "campaign.paused", {
          campaign: { 
            id: campaign.id, 
            name: campaign.name,
            type: campaign.type,
            totalContacts: campaign.totalContacts,
            completedCalls: campaign.completedCalls,
            successfulCalls: campaign.successfulCalls,
            failedCalls: campaign.failedCalls,
          },
          pausedAt: new Date().toISOString(),
          reason: "manual",
        }, id).catch(err => {
          console.error("❌ [Webhook] Error triggering campaign.paused event:", err);
        });
        
        res.json({ message: "Campaign paused", campaignId: id });
      }
    } catch (error: any) {
      console.error("Campaign pause error:", error);
      res.status(500).json({ error: "Failed to pause campaign" });
    }
  });

  // Resume campaign
  router.post("/api/campaigns/:id/resume", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      
      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }
      
      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }
      
      if (campaign.status !== "paused" && campaign.status !== "completed" && campaign.status !== "failed") {
        return res.status(400).json({ error: "Campaign cannot be resumed. Must be paused, completed, or failed." });
      }

      // A number connected as an incoming line is still fine to resume this campaign on —
      // one number can be used for both inbound and outbound.
      
      if (campaign.batchJobId) {
        // Campaign has existing batch job - retry it via ElevenLabs API
        const batchJob = await campaignExecutor.resumeCampaign(id, "manual");
        res.json({ 
          message: "Campaign resumed", 
          campaignId: id,
          batchJob
        });
      } else {
        // Campaign has no batch job - create a new one for pending/failed contacts only
        console.log(`▶️ [Campaign Resume] Campaign ${id} has no batchJobId, creating new batch for pending contacts...`);
        
        const result = await campaignExecutor.resumeWithNewBatch(id);
        
        if (!result.batchJob && result.contactsToCall === 0) {
          return res.json({ 
            message: "All contacts already called successfully, nothing to resume",
            campaignId: id
          });
        }
        
        webhookDeliveryService.triggerEvent(req.userId!, "campaign.started", {
          campaign: { 
            id: campaign.id, 
            name: campaign.name,
            type: campaign.type,
            totalContacts: campaign.totalContacts,
            completedCalls: campaign.completedCalls,
            successfulCalls: campaign.successfulCalls,
            failedCalls: campaign.failedCalls,
          },
          resumedAt: new Date().toISOString(),
          isResume: true,
          contactsToCall: result.contactsToCall,
        }, id).catch(err => {
          console.error("❌ [Webhook] Error triggering campaign.started (resumed) event:", err);
        });
        
        res.json({ 
          message: `Campaign resumed with ${result.contactsToCall} pending contacts`, 
          campaignId: id,
          batchJob: result.batchJob,
          contactsToCall: result.contactsToCall
        });
      }
    } catch (error: any) {
      console.error("Campaign resume error:", error);
      const { status, message } = launchErrorMessage(error, "Failed to resume campaign");
      res.status(status).json({ error: message });
    }
  });

  // Test call for campaign
  router.post("/api/campaigns/:id/test-call", authenticateHybrid, strictRateLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;
      const { phoneNumber } = req.body;

      const campaign = await storage.getCampaign(id);
      if (!campaign) {
        return res.status(404).json({ error: "Campaign not found" });
      }

      if (campaign.userId !== req.userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      if (!phoneNumber) {
        return res.status(400).json({ error: "Phone number is required" });
      }

      if (!phoneNumber.startsWith("+")) {
        return res.status(400).json({ error: "Phone number must include country code (e.g., +1234567890)" });
      }

      // CAL-01: never place a call to a number on a do-not-call list, test calls included.
      const verdict = await checkDial({ userId: campaign.userId, purpose: "test", phone: phoneNumber, campaignId: campaign.id });
      if (!verdict.allowed) {
        return res.status(409).json({ error: verdict.detail, code: "DIAL_BLOCKED", reason: verdict.reason });
      }

      // The test call uses the agent's own engine. It always went through ElevenLabs, so a Twilio + OpenAI agent was
      // tested with its old ElevenLabs copy (old script / voice), not what the campaign will actually run.
      const testAgent = campaign.agentId ? await storage.getAgent(campaign.agentId) : null;
      if (testAgent && testAgent.userId === req.userId && testAgent.telephonyProvider === "twilio_openai") {
        if (!campaign.phoneNumberId) {
          return res.status(400).json({ error: "Campaign must have a phone number configured" });
        }
        const { TwilioOpenAICallService } = await import("../engines/twilio-openai/services/twilio-openai-call.service");
        // No campaignId on the call: a test is not one of the campaign's calls (stats, completion).
        const result = await TwilioOpenAICallService.initiateCall({
          userId: campaign.userId,
          agentId: testAgent.id,
          toNumber: phoneNumber,
          fromNumberId: campaign.phoneNumberId,
          metadata: { isTestCall: true, testForCampaignId: campaign.id, testForCampaignName: campaign.name },
        });
        if (!result.success || !result.callId) {
          return res.status(502).json({ error: result.error || "The test call could not be placed" });
        }
        console.log(`📞 [Test Call] ${testAgent.name} via Twilio + OpenAI → ${phoneNumber} (call ${result.callId})`);
        return res.json({ success: true, message: "Test call initiated via Twilio + OpenAI", callId: result.callId, twilioSid: result.twilioCallSid ?? null });
      }
      if (testAgent?.telephonyProvider === "plivo") {
        return res.status(400).json({ error: "Test calls from the campaign page aren't available for Plivo agents yet. Start the campaign with your own number as a contact to try it." });
      }

      if (!campaign.phoneNumberId) {
        return res.status(400).json({ error: "Campaign must have a phone number configured" });
      }

      let [campaignPhone] = await db
        .select()
        .from(phoneNumbers)
        .where(eq(phoneNumbers.id, campaign.phoneNumberId))
        .limit(1);

      if (!campaignPhone) {
        return res.status(404).json({ error: "Campaign phone number not found" });
      }

      // SECURITY: Verify phone belongs to campaign owner
      // System pool numbers (null userId) are allowed for free-tier users
      const isSystemPoolNumber = campaignPhone.isSystemPool === true && campaignPhone.userId === null;
      if (!isSystemPoolNumber && campaignPhone.userId !== campaign.userId) {
        console.warn(`⚠️ [Campaign Test] Phone ${campaignPhone.id} does not belong to campaign owner`);
        return res.status(403).json({
          error: "Phone number access denied",
          message: "This phone number is not associated with your account."
        });
      }

      // Check agent first before any ElevenLabs-specific operations
      if (!campaign.agentId) {
        return res.status(400).json({ error: "Campaign must have an agent configured" });
      }

      const [agentForSync] = await db
        .select()
        .from(agents)
        .where(eq(agents.id, campaign.agentId))
        .limit(1);

      // Skip ElevenLabs sync for non-ElevenLabs agents (Plivo, Twilio+OpenAI)
      const isElevenLabsAgent = !agentForSync?.telephonyProvider || 
        (agentForSync.telephonyProvider !== "plivo" && agentForSync.telephonyProvider !== "twilio_openai");

      // AUTO-FIX: If phone lacks ElevenLabs sync and agent uses ElevenLabs, try to sync
      if (!campaignPhone.elevenLabsPhoneNumberId && isElevenLabsAgent) {
        console.log(`📞 [Campaign Test] Phone ${campaignPhone.phoneNumber} missing ElevenLabs sync - attempting auto-sync`);
        
        if (!agentForSync?.elevenLabsCredentialId) {
          return res.status(400).json({ 
            error: "Phone number not synced with ElevenLabs",
            message: "Please sync your phone numbers with ElevenLabs in the Phone Numbers section."
          });
        }
        
        try {
          const { PhoneMigrator } = await import("../engines/elevenlabs-migration/phone-migrator");
          const migrationResult = await PhoneMigrator.syncPhoneToAgentCredential(
            campaignPhone.id,
            campaign.agentId
          );
          
          if (migrationResult.success && migrationResult.newElevenLabsPhoneId) {
            console.log(`✅ [Campaign Test] Phone synced successfully via PhoneMigrator`);
            // Re-fetch updated phone record to ensure we have correct state
            const [updatedPhone] = await db
              .select()
              .from(phoneNumbers)
              .where(eq(phoneNumbers.id, campaignPhone.id))
              .limit(1);
            if (updatedPhone) {
              campaignPhone = updatedPhone;
            }
            // Validate refreshed phone has expected credential after sync
            if (!campaignPhone.elevenLabsCredentialId || !campaignPhone.elevenLabsPhoneNumberId) {
              console.error(`❌ [Campaign Test] Phone sync returned success but DB state invalid`);
              return res.status(500).json({
                error: "Phone sync inconsistent",
                message: "Phone sync reported success but database state is invalid. Please try again."
              });
            }
          } else {
            return res.status(400).json({ 
              error: "Phone number sync failed",
              message: "Could not sync phone number with ElevenLabs. Please try syncing from the Phone Numbers page.",
              suggestion: "Visit Phone Numbers page and click 'Sync to ElevenLabs' for this number."
            });
          }
        } catch (syncError: any) {
          console.error(`❌ [Campaign Test] Phone sync failed:`, syncError);
          return res.status(400).json({ 
            error: "Phone sync failed",
            message: syncError.message || "Failed to sync phone number with ElevenLabs. Please try again."
          });
        }
      }

      if (!campaign.agentId) {
        return res.status(400).json({ error: "Campaign must have an agent configured" });
      }

      const [agent] = await db
        .select()
        .from(agents)
        .where(eq(agents.id, campaign.agentId))
        .limit(1);

      if (!agent || !agent.elevenLabsAgentId) {
        return res.status(400).json({ error: "Agent not found or not synced with ElevenLabs" });
      }

      const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
      if (!credential) {
        return res.status(500).json({ error: "No ElevenLabs credential found for agent" });
      }

      console.log(`📞 [Test Call] Initiating test call via ElevenLabs native API`);
      console.log(`   Campaign: ${campaign.name} (${campaign.id})`);
      console.log(`   To: ${phoneNumber}`);
      console.log(`   From: ${campaignPhone.phoneNumber} (ElevenLabs ID: ${campaignPhone.elevenLabsPhoneNumberId})`);
      console.log(`   Agent: ${agent.name} (ElevenLabs ID: ${agent.elevenLabsAgentId})`);
      console.log(`   Credential: ${credential.name}`);

      const [callRecord] = await db
        .insert(calls)
        .values({
          userId: campaign.userId,
          campaignId: campaign.id,
          contactId: null,
          agentId: agent.id,
          phoneNumber: phoneNumber,
          fromNumber: campaignPhone.phoneNumber,
          toNumber: phoneNumber,
          status: "initiated",
          callDirection: "outgoing",
          startedAt: new Date(),
        })
        .returning();

      const elevenLabsSvc = new ElevenLabsService(credential.apiKey);
      // CAL-02: the agent opens with the account's AI disclosure / recording notice.
      await ensureElevenLabsGreeting(agent, elevenLabsSvc);
      
      try {
        const callResult = await elevenLabsSvc.initiateOutboundCall({
          phoneNumberId: campaignPhone.elevenLabsPhoneNumberId ?? "",
          toNumber: phoneNumber,
          ownerUserId: campaign.userId,
          agentId: agent.elevenLabsAgentId,
          // An override replaces the agent's first message, so it carries the notices too (CAL-02).
          firstMessage: agent.firstMessage && takesFirstMessageOverride(agent)
            ? firstWords(await callGreeting(campaign.userId), agent.firstMessage)
            : undefined,
        });

        console.log(`✅ [Test Call] ElevenLabs call initiated`);
        console.log(`   Conversation ID: ${callResult.conversation_id}`);
        if (callResult.call_sid) {
          console.log(`   Call SID: ${callResult.call_sid}`);
        }

        await db
          .update(calls)
          .set({ 
            elevenLabsConversationId: callResult.conversation_id,
            twilioSid: callResult.call_sid || null,
            status: "ringing",
            metadata: {
              initiatedVia: "elevenlabs_native",
              agentName: agent.name,
              credentialName: credential.name,
              isTestCall: true,
            }
          })
          .where(eq(calls.id, callRecord.id));

        // Trigger call.started webhook event
        try {
          await webhookDeliveryService.triggerEvent(campaign.userId, "call.started", {
            campaign: { id: campaign.id, name: campaign.name, type: campaign.type },
            contact: { phone: phoneNumber },
            agent: { id: agent.id, name: agent.name },
            call: {
              id: callRecord.id,
              status: "initiated",
              phoneNumber: phoneNumber,
              startedAt: callRecord.startedAt,
              conversationId: callResult.conversation_id,
              twilioSid: callResult.call_sid,
            }
          }, campaign.id).catch(err => {
            console.error(`Failed to trigger call.started webhook: ${err.message}`);
          });
        } catch (webhookError: any) {
          console.error(`Failed to trigger call.started webhook: ${webhookError.message}`);
        }

        res.json({ 
          success: true, 
          message: "Test call initiated successfully via ElevenLabs",
          callId: callRecord.id,
          conversationId: callResult.conversation_id,
          twilioSid: callResult.call_sid
        });

      } catch (callError: any) {
        console.error(`❌ [Test Call] ElevenLabs call initiation failed:`, callError);
        
        await db
          .update(calls)
          .set({ 
            status: "failed",
            endedAt: new Date(),
            metadata: { error: `ElevenLabs error: ${callError.message}` }
          })
          .where(eq(calls.id, callRecord.id));
        
        throw new Error(`ElevenLabs call failed: ${callError.message}`);
      }

    } catch (error: any) {
      console.error("Test call error:", error);
      res.status(500).json({ 
        error: "Failed to initiate test call"
      });
    }
  });

  return router;
}

/** CAL-07: the outcome of each call (call_outcomes), with its label from the workspace's list. */
async function withOutcomes<T extends { id: string }>(userId: string, list: T[]): Promise<Array<T & { outcome: string | null; outcomeLabel: string | null }>> {
  if (!list.length) return [];
  const [{ pool }, { getOutcomeList }, { outcomeLabel }] = await Promise.all([import("../db"), import("../call-wrapup/service"), import("@shared/call-outcomes")]);
  const [{ rows }, defs] = await Promise.all([
    pool.query(`SELECT call_id, outcome FROM call_outcomes WHERE user_id = $1 AND call_table = 'calls' AND call_id = ANY ($2::varchar[])`, [userId, list.map((c) => c.id)]),
    getOutcomeList(userId),
  ]);
  const byCall = new Map(rows.map((r: any) => [r.call_id, r.outcome as string | null]));
  return list.map((c) => { const o = byCall.get(c.id) ?? null; return { ...c, outcome: o, outcomeLabel: o ? outcomeLabel(defs, o) : null }; });
}
