/**
 * DSH-02: what a proposed change will really touch, read from the database — not from the model.
 *
 * Every id in the arguments (at any depth, e.g. options[].supplierId) is looked up in the person's own
 * account and shown by name on the confirmation card ("Campaign: Q1 Outreach"). An id that is not in the
 * account blocks the action before it is shown: a model misled by text in the data (prompt injection) or a
 * wrong guess can neither touch another account's records nor make the card describe something else.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { CONFIRMATION_FIELD } from "./tools";

export interface ActionDetail {
  label: string;
  value: string;
  /** false: an id that is not in this account (the action is blocked). */
  ok: boolean;
}

const CONTACT_LIST = `SELECT name || CASE WHEN kind = 'segment' THEN ' (segment)' ELSE
  ' (' || (SELECT count(*) FROM contact_list_members m WHERE m.list_id = l.id) || ' people)' END AS name
  FROM contact_lists l WHERE id = $1 AND user_id = $2`;

/** id argument → label and a query returning `name` for ($1 = id, $2 = account). */
const REFERENCES: Record<string, { label: string; sql: string }> = {
  campaignId: { label: "Campaign", sql: `SELECT name FROM campaigns WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL` },
  agentId: { label: "Agent", sql: `SELECT name FROM agents WHERE id = $1 AND user_id = $2` },
  flowId: { label: "Flow", sql: `SELECT name FROM flows WHERE id = $1 AND user_id = $2` },
  formId: { label: "Form", sql: `SELECT name FROM forms WHERE id = $1 AND user_id = $2` },
  webhookId: { label: "Webhook", sql: `SELECT url AS name FROM webhooks WHERE id = $1 AND user_id = $2` },
  contactId: { label: "Contact", sql: `SELECT coalesce(display_name, nullif(btrim(concat_ws(' ', first_name, last_name)), ''), primary_phone, primary_email) AS name FROM global_contacts WHERE id = $1 AND user_id = $2` },
  globalContactId: { label: "Contact", sql: `SELECT coalesce(display_name, nullif(btrim(concat_ws(' ', first_name, last_name)), ''), primary_phone, primary_email) AS name FROM global_contacts WHERE id = $1 AND user_id = $2` },
  leadId: { label: "Lead", sql: `SELECT coalesce(nullif(btrim(concat_ws(' ', first_name, last_name)), ''), phone) AS name FROM leads WHERE id = $1 AND user_id = $2` },
  propertyId: { label: "Property", sql: `SELECT name FROM properties WHERE id = $1 AND user_id = $2` },
  reservationId: { label: "Booking", sql: `SELECT coalesce(guest_name, 'Booking') || ' (' || check_in::text || ' → ' || check_out::text || ')' AS name FROM reservations WHERE id = $1 AND user_id = $2` },
  ticketId: { label: "Ticket", sql: `SELECT '#' || number || ' ' || title AS name FROM maintenance_tickets WHERE id = $1 AND user_id = $2` },
  taskId: { label: "Task", sql: `SELECT '#' || number || ' ' || title AS name FROM tasks WHERE id = $1 AND user_id = $2` },
  conversationId: { label: "Conversation", sql: `SELECT coalesce(contact_name, contact_address, 'Conversation') || ' (' || channel || ')' AS name FROM conversations WHERE id = $1 AND user_id = $2` },
  supplierId: { label: "Supplier", sql: `SELECT name FROM suppliers WHERE id = $1 AND user_id = $2` },
  supplyId: { label: "Supply", sql: `SELECT name FROM property_supplies WHERE id = $1 AND user_id = $2` },
  ownerId: { label: "Property owner", sql: `SELECT name FROM property_owners WHERE id = $1 AND user_id = $2` },
  recordId: { label: "Finance record", sql: `SELECT initcap(type) || ' #' || number AS name FROM finance_records WHERE id = $1 AND user_id = $2` },
  parentId: { label: "Linked to", sql: `SELECT initcap(type) || ' #' || number AS name FROM finance_records WHERE id = $1 AND user_id = $2` },
  flagId: { label: "Finance check", sql: `SELECT title AS name FROM finance_flags WHERE id = $1 AND user_id = $2` },
  approvalId: { label: "Approval", sql: `SELECT title AS name FROM approval_requests WHERE id = $1 AND user_id = $2` },
  // Who a call campaign calls (set_campaign_audience): lists and segments, with how many people each has.
  listId: { label: "List", sql: CONTACT_LIST },
  excludeListId: { label: "Left out list", sql: CONTACT_LIST },
  // DSH-06: a messaging campaign with what launching it does (its audience and messages).
  messagingCampaignId: {
    label: "Campaign",
    sql: `SELECT c.name || ' (' || c.status || ', ' || jsonb_array_length(c.steps) || CASE WHEN jsonb_array_length(c.steps) = 1 THEN ' step, ' ELSE ' steps, ' END ||
            coalesce((SELECT count(DISTINCT m.global_contact_id) FROM contact_list_members m
                      WHERE m.list_id IN (SELECT jsonb_array_elements_text(c.audience -> 'include'))), 0) || ' people in its lists)' AS name
          FROM messaging_campaigns c WHERE c.id = $1 AND c.user_id = $2`,
  },
};

/** "supplierIds": ["…", "…"] is shown like several "supplierId" lines. */
const singular = (key: string) => (key.endsWith("Ids") ? key.slice(0, -1) : null);

const MAX_VALUE = 300;
const MAX_DETAILS = 25;

const humanKey = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

function plain(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "string") return v.slice(0, MAX_VALUE);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v).slice(0, MAX_VALUE);
}

type Leaf = { path: string[]; key: string; value: unknown };

/** Scalars and arrays of scalars, with their path (e.g. options › 1 › supplierId). */
function leaves(value: unknown, path: string[] = []): Leaf[] {
  if (Array.isArray(value) && value.some((v) => v && typeof v === "object")) {
    return value.flatMap((v, i) => leaves(v, [...path, String(i + 1)]));
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => leaves(v, [...path, k]));
  }
  return path.length ? [{ path, key: path[path.length - 1], value }] : [];
}

/** The card's lines, ids resolved by name within the account. */
export async function describeAction(userId: string, args: Record<string, unknown>): Promise<{ details: ActionDetail[]; unknownRefs: string[] }> {
  const details: ActionDetail[] = [];
  const unknownRefs: string[] = [];
  for (const leaf of leaves(args).filter((l) => l.key !== CONFIRMATION_FIELD).slice(0, MAX_DETAILS)) {
    const prefix = leaf.path.slice(0, -1).map(humanKey).join(" › ");
    const many = singular(leaf.key);
    if (many && REFERENCES[many] && Array.isArray(leaf.value)) {
      const ref = REFERENCES[many];
      const names: string[] = [];
      for (const id of leaf.value.slice(0, 20).map(String)) {
        let name: string | null = null;
        try { name = (await utcQuery(pool, ref.sql, [id, userId])).rows[0]?.name ?? null; } catch { name = null; }
        if (name == null) unknownRefs.push(`${ref.label} "${id.slice(0, 60)}"`);
        names.push(name ?? `${id.slice(0, 60)} — not in your account`);
      }
      details.push({ label: [prefix, `${ref.label}s`].filter(Boolean).join(" › "), value: names.join(", ").slice(0, MAX_VALUE), ok: names.length === leaf.value.length && !names.some((x) => x.endsWith("not in your account")) });
      continue;
    }
    const ref = REFERENCES[leaf.key];
    if (ref && typeof leaf.value === "string" && leaf.value) {
      let name: string | null = null;
      try {
        const { rows } = await utcQuery(pool, ref.sql, [leaf.value, userId]);
        name = rows[0]?.name ?? null;
      } catch {
        name = null; // not a valid id for that table (e.g. not a uuid)
      }
      const label = prefix ? `${prefix} › ${ref.label}` : ref.label;
      if (name == null) unknownRefs.push(`${ref.label} "${leaf.value.slice(0, 60)}"`);
      details.push({ label, value: name ?? `${leaf.value.slice(0, 60)} — not in your account`, ok: name != null });
      continue;
    }
    details.push({ label: [prefix, humanKey(leaf.key)].filter(Boolean).join(" › "), value: plain(leaf.value), ok: true });
  }
  return { details, unknownRefs };
}
