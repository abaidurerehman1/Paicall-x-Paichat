"use strict";
import { Router, Response } from "express";
import { checkAdminOrTeamMember, requireAdminPermission, AdminRequest } from "../middleware/admin-auth";
import { storage } from "../storage";
import Stripe from "stripe";
import {
  getStripeCurrency,
} from "../services/stripe-service";

import {
  registerUsersRoutes,
  registerPlansRoutes,
  registerCreditPackagesRoutes,
  registerSettingsRoutes,
  registerConnectionsRoutes,
  registerWebhooksSetupRoutes,
  registerBrandingRoutes,
  registerSmtpRoutes,
  registerSeoRoutes,
  registerPhoneNumbersRoutes,
  registerElevenlabsPoolRoutes,
  registerCallsModerationRoutes,
  registerSystemUpdateRoutes,
} from "./admin/index";

const router = Router();

router.use(checkAdminOrTeamMember);

registerUsersRoutes(router);
registerPlansRoutes(router);
registerCreditPackagesRoutes(router);
registerSettingsRoutes(router);
registerConnectionsRoutes(router);
registerWebhooksSetupRoutes(router);
registerBrandingRoutes(router);
registerSmtpRoutes(router);
registerSeoRoutes(router);
registerPhoneNumbersRoutes(router);
registerElevenlabsPoolRoutes(router);
registerCallsModerationRoutes(router);
registerSystemUpdateRoutes(router);

async function getStripeClient(): Promise<Stripe | null> {
  try {
    const dbSetting = await storage.getGlobalSetting("stripe_secret_key");
    const secretKey = (dbSetting?.value as string) || process.env.STRIPE_SECRET_KEY;
    
    if (!secretKey) {
      return null;
    }
    
    return new Stripe(secretKey, { apiVersion: "2025-10-29.clover" });
  } catch (error) {
    console.error("Error initializing Stripe client:", error);
    return null;
  }
}

async function getDefaultCurrency(): Promise<string> {
  try {
    const currencyConfig = await getStripeCurrency();
    return currencyConfig.currency;
  } catch (error) {
    console.error("Error getting default currency:", error);
    return "USD";
  }
}

router.get("/analytics", async (req: AdminRequest, res: Response) => {
  try {
    const { timeRange = "30d" } = req.query;
    const analytics = await storage.getGlobalAnalytics(timeRange as string);
    res.json(analytics);
  } catch (error) {
    console.error("Error fetching analytics:", error);
    res.status(500).json({ error: "Failed to fetch analytics" });
  }
});

router.get("/contacts", requireAdminPermission("users", "view_users", "read"), async (req: AdminRequest, res: Response) => {
  try {
    const { contacts, campaigns, users: usersTable } = await import("@shared/schema");
    const { db } = await import("../db");
    const { eq, desc, sql } = await import("drizzle-orm");

    // Get pagination parameters
    const page = parseInt(req.query.page as string, 10) || 1;
    const pageSize = parseInt(req.query.pageSize as string, 10) || 50;
    const offset = (page - 1) * pageSize;

    // Dedup key: same normalization the old in-memory logic used
    // (trim + lowercase). Contacts with an empty/null phone are excluded
    // from the dedup set entirely, matching the previous behavior where
    // a falsy phoneKey was never added to the unique-by-phone map.
    const phoneKey = sql`trim(lower(${contacts.phone}))`;

    // Contacts can be re-used across campaigns/users, so the same phone
    // number may legitimately appear as multiple contact rows. The old
    // code deduped those by phone (keeping the most recent by createdAt)
    // in memory after pulling the entire table. The left joins here are
    // many-to-one (a contact has at most one campaign, a campaign at most
    // one user), so they don't fan out rows on their own - the duplication
    // being deduped is genuine duplicate contact rows, not a join artifact.
    // DISTINCT ON (phone) with ORDER BY phone, createdAt DESC reproduces
    // "keep the most recent record per phone number" at the SQL level.
    const dedupedContacts = db
      .selectDistinctOn([phoneKey], {
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        phone: contacts.phone,
        email: contacts.email,
        customFields: contacts.customFields,
        status: contacts.status,
        createdAt: contacts.createdAt,
        campaignId: contacts.campaignId,
        // Aliased: inside the subquery contacts.email/users.email and campaigns.name/users.name
        // would otherwise share a column name, and the outer select failed with
        // 'column reference "email" is ambiguous' (admin Contacts tab returned 500).
        campaignName: sql<string | null>`${campaigns.name}`.as("campaign_name"),
        userId: campaigns.userId,
        userName: sql<string | null>`${usersTable.name}`.as("user_name"),
        userEmail: sql<string | null>`${usersTable.email}`.as("user_email"),
      })
      .from(contacts)
      .leftJoin(campaigns, eq(contacts.campaignId, campaigns.id))
      .leftJoin(usersTable, eq(campaigns.userId, usersTable.id))
      .where(sql`${phoneKey} <> ''`)
      .orderBy(phoneKey, desc(contacts.createdAt))
      .as("deduped_contacts");

    const [paginatedContacts, [{ totalItems }]] = await Promise.all([
      db
        .select()
        .from(dedupedContacts)
        .orderBy(desc(dedupedContacts.createdAt))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ totalItems: sql<number>`count(distinct ${phoneKey})`.mapWith(Number) })
        .from(contacts)
        .where(sql`${phoneKey} <> ''`),
    ]);

    const totalPages = Math.ceil(totalItems / pageSize);

    res.json({
      data: paginatedContacts,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages
      }
    });
  } catch (error) {
    console.error("Error fetching admin contacts:", error);
    res.status(500).json({ error: "Failed to fetch contacts" });
  }
});

export const adminRouter = router;
export default router;
