/**
 * FIN-06: Xero, QuickBooks Online and Google Sheets as PLT-08 providers. Connecting one starts the finance sync
 * (server/finance-sync/service.ts): supplier invoices become bills with their file attached (Xero, QuickBooks), and a
 * spreadsheet created for the account is kept up to date (Google Sheets).
 *
 * Admin setup (platform OAuth apps; the redirect URL is <APP_URL>/api/integrations/oauth/callback):
 *   Xero         developer.xero.com → New app (Web app) → XERO_CLIENT_ID / XERO_CLIENT_SECRET. Scopes requested:
 *                offline_access, accounting.transactions, accounting.contacts, accounting.attachments, accounting.settings.read
 *   QuickBooks   developer.intuit.com → app with com.intuit.quickbooks.accounting → QBO_CLIENT_ID / QBO_CLIENT_SECRET;
 *                QBO_SANDBOX=true for sandbox companies
 *   Sheets       the Google OAuth client (GOOGLE_OAUTH_CLIENT_ID / _SECRET) with the Google Sheets API on; scope drive.file
 *                (the app can only open the spreadsheet it creates)
 * API hosts can be pointed elsewhere outside production (XERO_API_BASE, QBO_API_BASE, GOOGLE_SHEETS_API_BASE) for tests.
 */
import type { IntegrationProvider, ProviderContext } from "../types";

const devBase = (name: string, fallback: string) => ((process.env.NODE_ENV !== "production" && process.env[name]) || fallback).replace(/\/+$/, "");
export const xeroBase = () => devBase("XERO_API_BASE", "https://api.xero.com");
export const qboBase = () => devBase("QBO_API_BASE", process.env.QBO_SANDBOX === "true" ? "https://sandbox-quickbooks.api.intuit.com" : "https://quickbooks.api.intuit.com");
export const sheetsBase = () => devBase("GOOGLE_SHEETS_API_BASE", "https://sheets.googleapis.com");

async function readJson(res: Response): Promise<any> {
  return res.json().catch(() => ({}));
}

const startSync = async (ctx: ProviderContext, provider: string) => {
  const { ensureFinanceSync } = await import("../../finance-sync/service");
  await ensureFinanceSync(ctx, provider);
};

export const xero: IntegrationProvider = {
  id: "xero",
  name: "Xero",
  description: "Supplier invoices become bills in Xero (with the invoice file attached), for the right supplier and expense account.",
  category: "accounting",
  setupHint: "developer.xero.com → My Apps → New app (Web app): add the redirect URL; the app asks for the accounting.transactions, accounting.contacts, accounting.attachments and accounting.settings.read scopes.",
  oauth: {
    authorizeUrl: "https://login.xero.com/identity/connect/authorize",
    tokenUrl: "https://identity.xero.com/connect/token",
    scopes: ["openid", "profile", "email", "offline_access", "accounting.transactions", "accounting.contacts", "accounting.attachments", "accounting.settings.read"],
    clientAuth: "basic",
    clientIdEnv: "XERO_CLIENT_ID",
    clientSecretEnv: "XERO_CLIENT_SECRET",
  },
  async getAccountInfo(ctx) {
    // The organisation (tenant) the person authorised; its id goes in the xero-tenant-id header of every call.
    const res = await ctx.authorizedFetch(`${xeroBase()}/connections`);
    const list = await readJson(res);
    if (!res.ok || !Array.isArray(list)) throw new Error(`Xero organisations lookup failed (${res.status})`);
    const org = list.find((t: any) => t.tenantType === "ORGANISATION") ?? list[0];
    if (!org?.tenantId) throw new Error("No Xero organisation was authorised: choose one when connecting");
    return { externalAccountId: String(org.tenantId), label: String(org.tenantName ?? "Xero organisation") };
  },
  onConnected: (ctx) => startSync(ctx, "xero"),
};

export const quickbooks: IntegrationProvider = {
  id: "quickbooks",
  name: "QuickBooks Online",
  description: "Supplier invoices become bills in QuickBooks (with the invoice file attached), for the right vendor and expense account.",
  category: "accounting",
  setupHint: "developer.intuit.com → create an app with the Accounting scope: add the redirect URL (production keys need Intuit's app assessment).",
  oauth: {
    authorizeUrl: "https://appcenter.intuit.com/connect/oauth2",
    tokenUrl: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
    scopes: ["com.intuit.quickbooks.accounting"],
    clientAuth: "basic",
    clientIdEnv: "QBO_CLIENT_ID",
    clientSecretEnv: "QBO_CLIENT_SECRET",
  },
  async getAccountInfo(ctx, callback) {
    // Intuit sends the company (realm) chosen on its consent screen with the redirect.
    const realm = callback?.realmId;
    if (!realm || !/^\d+$/.test(realm)) throw new Error("QuickBooks did not say which company was connected");
    const res = await ctx.authorizedFetch(`${qboBase()}/v3/company/${realm}/companyinfo/${realm}?minorversion=73`, { headers: { Accept: "application/json" } });
    const data = await readJson(res);
    return { externalAccountId: realm, label: String(data?.CompanyInfo?.CompanyName ?? `QuickBooks company ${realm}`) };
  },
  onConnected: (ctx) => startSync(ctx, "quickbooks"),
};

export const googleSheets: IntegrationProvider = {
  id: "google_sheets",
  name: "Google Sheets",
  description: "A spreadsheet in your Google Drive with every finance record, kept up to date within minutes of any change.",
  category: "accounting",
  setupHint: "The Google OAuth client used for Google Calendar, with the Google Sheets API enabled in the same Google Cloud project; scope drive.file.",
  oauth: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    revokeUrl: "https://oauth2.googleapis.com/revoke",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/drive.file"],
    authorizeParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    clientIdEnv: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnv: "GOOGLE_OAUTH_CLIENT_SECRET",
  },
  async getAccountInfo(ctx) {
    const res = await ctx.authorizedFetch((process.env.NODE_ENV !== "production" && process.env.GOOGLE_USERINFO_URL) || "https://openidconnect.googleapis.com/v1/userinfo");
    const data = await readJson(res);
    if (!res.ok || !data.sub) throw new Error(`Google userinfo failed (${res.status})`);
    return { externalAccountId: String(data.sub), label: data.email || "Google account" };
  },
  onConnected: (ctx) => startSync(ctx, "google_sheets"),
};
