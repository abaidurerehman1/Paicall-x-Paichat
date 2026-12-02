/**
 * One Instagram account connected twice: through "Facebook & Instagram" (linked to a connected Facebook Page,
 * meta_lead_pages.ig_account_id) and through "Instagram only" (instagram_accounts). Meta may then send its DMs on
 * both, so the Integrations page warns on both cards.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";

export const FACEBOOK_PROVIDER = "meta_lead_ads";
export const INSTAGRAM_PROVIDER = "instagram_login";

/** The accounts (by @username, else id) connected through both, for the user's live connections. */
export async function instagramConnectedTwice(userId: string): Promise<string[]> {
  const { rows } = await utcQuery(pool,
    `SELECT DISTINCT coalesce(i.username, p.ig_username, i.ig_user_id) AS account
     FROM instagram_accounts i
     JOIN integration_connections ic ON ic.id = i.connection_id AND ic.status <> 'disconnected'
     JOIN meta_lead_pages p ON p.user_id = i.user_id
       AND (p.ig_account_id = i.ig_user_id OR (p.ig_username IS NOT NULL AND lower(p.ig_username) = lower(i.username)))
     JOIN integration_connections pc ON pc.id = p.connection_id AND pc.status <> 'disconnected'
     WHERE i.user_id = $1
     ORDER BY 1`,
    [userId]);
  return rows.map((r) => String(r.account));
}

/** The note each of the two cards shows, or none when no account is connected twice. */
export function connectedTwiceWarnings(accounts: string[]): Record<string, string> {
  if (!accounts.length) return {};
  const names = accounts.map((a) => (/^\d+$/.test(a) ? a : `@${a}`)).join(", ");
  const note = (other: string) =>
    `${names} is also connected through "${other}", so its messages could arrive twice. Keep one: disconnect it in one of the two.`;
  return { [FACEBOOK_PROVIDER]: note("Instagram only"), [INSTAGRAM_PROVIDER]: note("Facebook & Instagram") };
}
