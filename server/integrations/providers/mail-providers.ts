/**
 * INB-12: mailboxes as integrations (PLT-08) — Gmail, Microsoft 365 / Outlook and any IMAP / SMTP mailbox. Each
 * sync (every 20 seconds) reads new mail into the Inbox (server/mail/service.ts); replies go out through the same mailbox.
 *
 * Admin setup:
 *   Gmail      the Google OAuth client (GOOGLE_OAUTH_CLIENT_ID / SECRET) with the Gmail API enabled and the
 *              gmail.modify scope (Google verification for live use); redirect <APP_URL>/api/integrations/oauth/callback
 *   Microsoft  the Azure app (MS_OAUTH_CLIENT_ID / SECRET) with Mail.ReadWrite and Mail.Send
 *   IMAP       nothing: the owner enters their server, email and (app) password
 */
import { CredentialsRejectedError, type IntegrationProvider, type SyncResult } from "../types";
import { gmailTransport, imapLoginTest, imapTransport, microsoftTransport, type ImapFields } from "../../mail/transports";

/** New mail reaches the Inbox within about this many seconds (each check reads only what's new). */
const MAIL_CHECK_SECONDS = 20;

const devBase = (name: string, fallback: string) => (process.env.NODE_ENV !== "production" && process.env[name]) || fallback;

async function poll(ctx: Parameters<NonNullable<IntegrationProvider["sync"]>>[0], provider: "gmail" | "microsoft_mail" | "imap_mail",
  transport: Parameters<typeof import("../../mail/service").pollMailbox>[0]["transport"], cursor: Record<string, unknown> | null): Promise<SyncResult> {
  const { pollMailbox } = await import("../../mail/service");
  const { pool } = await import("../../db");
  const { rows } = await pool.query(`SELECT account_label FROM integration_connections WHERE id = $1`, [ctx.connectionId]);
  return pollMailbox({ connectionId: ctx.connectionId, userId: ctx.userId, address: String(rows[0]?.account_label ?? ctx.externalAccountId), provider, transport }, cursor);
}

export const gmailMailbox: IntegrationProvider = {
  id: "gmail",
  name: "Gmail mailbox",
  description: "Emails to your Gmail / Google Workspace address become conversations and leads; the AI replies or drafts replies.",
  category: "email",
  setupHint: "Google Cloud → enable the Gmail API → OAuth client (same as Google Calendar) with the gmail.modify scope.",
  oauth: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    revokeUrl: "https://oauth2.googleapis.com/revoke",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.modify"],
    authorizeParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    clientIdEnv: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnv: "GOOGLE_OAUTH_CLIENT_SECRET",
  },
  syncIntervalSeconds: MAIL_CHECK_SECONDS,
  async getAccountInfo(ctx) {
    const res = await ctx.authorizedFetch(`${devBase("GMAIL_API_BASE", "https://gmail.googleapis.com")}/gmail/v1/users/me/profile`);
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data.emailAddress) throw new Error(`Gmail profile failed (${res.status})`);
    return { externalAccountId: String(data.emailAddress).toLowerCase(), label: String(data.emailAddress).toLowerCase() };
  },
  async sync(ctx, _mode, cursor) {
    return poll(ctx, "gmail", gmailTransport(ctx), cursor);
  },
};

export const microsoftMailbox: IntegrationProvider = {
  id: "microsoft_mail",
  name: "Microsoft 365 / Outlook mailbox",
  description: "Emails to your Outlook / Microsoft 365 address become conversations and leads; the AI replies or drafts replies.",
  category: "email",
  setupHint: "Azure app registration (same as Outlook Calendar) with Mail.ReadWrite and Mail.Send.",
  oauth: {
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: ["offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send"],
    authorizeParams: { prompt: "select_account" },
    clientIdEnv: "MS_OAUTH_CLIENT_ID",
    clientSecretEnv: "MS_OAUTH_CLIENT_SECRET",
  },
  syncIntervalSeconds: MAIL_CHECK_SECONDS,
  async getAccountInfo(ctx) {
    const res = await ctx.authorizedFetch(`${devBase("MS_GRAPH_API_BASE", "https://graph.microsoft.com/v1.0")}/me?$select=id,mail,userPrincipalName`);
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) throw new Error(`Microsoft profile failed (${res.status})`);
    const address = String(data.mail || data.userPrincipalName || "").toLowerCase();
    return { externalAccountId: address || String(data.id), label: address || "Microsoft mailbox" };
  },
  async sync(ctx, _mode, cursor) {
    return poll(ctx, "microsoft_mail", microsoftTransport(ctx), cursor);
  },
};

export const imapMailbox: IntegrationProvider = {
  id: "imap_mail",
  name: "Other mailbox (IMAP / SMTP)",
  description: "Any mailbox (cPanel, Zoho, Yahoo, Fastmail…): emails become conversations and leads; replies go out through your SMTP server.",
  category: "email",
  credentials: {
    fields: [
      { key: "email", label: "Email address", placeholder: "sales@yourcompany.com" },
      { key: "password", label: "Password (or app password)", secret: true },
      { key: "imapHost", label: "IMAP server", placeholder: "imap.yourcompany.com" },
      { key: "imapPort", label: "IMAP port", placeholder: "993" },
      { key: "smtpHost", label: "SMTP server", placeholder: "smtp.yourcompany.com" },
      { key: "smtpPort", label: "SMTP port", placeholder: "465 (or 587)" },
    ],
    instructions: "Use your mail provider's IMAP and SMTP settings. With two-step login (Gmail, Yahoo, iCloud, Outlook.com) create an app password.",
    async exchange(fields) {
      const f = fields as unknown as ImapFields;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email ?? "")) throw new CredentialsRejectedError("Enter the mailbox's email address");
      try {
        await imapLoginTest(f);
      } catch (e: any) {
        throw new CredentialsRejectedError(`The IMAP server didn't accept the login: ${e?.responseText || e?.message || "check the server and password"}`);
      }
      // No token: the stored details are used for each check; this "token" only marks the login as tested.
      return { accessToken: "imap-login-ok", expiresIn: 365 * 86400, account: { externalAccountId: f.email.toLowerCase(), label: f.email.toLowerCase() } };
    },
  },
  syncIntervalSeconds: MAIL_CHECK_SECONDS,
  async getAccountInfo(ctx) {
    return { externalAccountId: ctx.externalAccountId, label: ctx.externalAccountId };
  },
  async sync(ctx, _mode, cursor) {
    const { connectionFields } = await import("../service");
    const f = await connectionFields(ctx.connectionId);
    if (!f) throw new CredentialsRejectedError("The mailbox's login could not be read; reconnect it");
    return poll(ctx, "imap_mail", imapTransport(f as unknown as ImapFields), cursor);
  },
};
