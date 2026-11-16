/**
 * DSH-02: the assistant's tools — the platform's MCP tools (DSH-04), run in-process for the signed-in person.
 *
 *   Who may use what   The owner: every tool. A team member: only tools their role allows, by the same path
 *                      rules as the API (a tool's module → its API path; reading → GET, creating → POST,
 *                      changing → PATCH, deleting → DELETE). Tools a person may not use are never offered.
 *   Risk               From the PLT-07 catalogue: low (reads) run at once; medium / high (changes) wait for
 *                      the person's confirmation in the chat (server/assistant/service.ts).
 */
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { McpAuthContext } from "../mcp/context";
import { ASSISTANT_KEY_ID, recordAssistantTools, type RecordedTool } from "../approvals/mcp";
import { getAction, type Risk } from "../approvals/catalog";
import { teamMemberMay } from "../plugins/team-management-adapter";

export interface Person {
  /** The account (owner's user id). */
  userId: string;
  /** null = the owner. */
  memberId: string | null;
  /** The team member's permissions (null for the owner). */
  permissions: unknown | null;
  name: string;
}

export interface AssistantTool {
  name: string;
  category: string;
  title: string;
  description: string;
  risk: Risk;
  /** Validates the arguments the model sent. */
  schema: z.ZodObject<z.ZodRawShape>;
  /** JSON schema for the model. */
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>) => Promise<{ ok: boolean; text: string }>;
}

/** The module's API path, for team permissions. */
const CATEGORY_PATH: Record<string, string> = {
  Agents: "/api/agents",
  Campaigns: "/api/campaigns",
  Flows: "/api/flows",
  Calls: "/api/calls",
  CRM: "/api/crm",
  Contacts: "/api/contacts",
  Account: "/api/credits",
  Appointments: "/api/flow-automation",
  Webhooks: "/api/webhooks",
  Forms: "/api/flow-automation",
  Tasks: "/api/tasks",
  Maintenance: "/api/holiday-homes/tickets",
  "Holiday homes": "/api/holiday-homes",
  Finance: "/api/finance",
  Conversations: "/api/conversations",
  Dashboard: "/api/dashboard",
  Approvals: "/api/approvals",
  Messaging: "/api/messaging-campaigns",
};

export function toolPath(name: string, category: string): string {
  if (category === "Phone numbers & knowledge base") return /knowledge/.test(name) ? "/api/knowledge-base" : "/api/phone-numbers";
  return CATEGORY_PATH[category] ?? "/api/settings"; // unknown module: treated as a setting (owner / settings permission)
}

export function toolMethod(name: string, risk: Risk): string {
  if (/^draft_/.test(name)) return "POST"; // creates a draft: a team member needs the right to create
  if (risk === "low") return "GET";
  if (/^delete_/.test(name)) return "DELETE";
  if (/^(create|execute|request|book|send|report|record|buy|generate|add|test|launch)_/.test(name)) return "POST";
  return "PATCH";
}

/** May this person use the tool? (The owner may use every tool.) */
export function personMay(person: Pick<Person, "permissions">, name: string, category: string, risk: Risk) {
  return !person.permissions || teamMemberMay(toolMethod(name, risk), toolPath(name, category), person.permissions);
}

export function riskOf(name: string): Risk {
  if (name === "list_pending_approvals" || name === "get_approval") return "low";
  return getAction(`mcp.${name}`)?.risk ?? "high"; // not in the catalogue: treated as the most careful case
}

/** What the model must add to a change, shown to the person on the confirmation card. */
export const CONFIRMATION_FIELD = "confirmationText";
/** The model sets it on a step whose result the next step needs: after it runs, the assistant goes on by itself. */
export const CONTINUE_FIELD = "continueAfterConfirm";

function contentText(result: any): string {
  return Array.isArray(result?.content) ? result.content.map((c: { text?: string }) => c.text ?? "").join("\n") : JSON.stringify(result ?? null);
}

/** The tools this person may use, ready for the model (tools they may not use are left out). */
export async function toolsFor(person: Person): Promise<Map<string, AssistantTool>> {
  const ctx: McpAuthContext = { userId: person.userId, role: "user", apiKeyId: ASSISTANT_KEY_ID, scopes: ["admin"] };
  const out = new Map<string, AssistantTool>();
  for (const t of await recordAssistantTools(ctx)) {
    const risk = riskOf(t.name);
    if (!personMay(person, t.name, t.category, risk)) continue;
    out.set(t.name, build(t, risk));
  }
  return out;
}

function build(t: RecordedTool, risk: Risk): AssistantTool {
  const shape = (t.config.inputSchema ?? {}) as z.ZodRawShape;
  const schema = z.object(shape);
  const json = zodToJsonSchema(schema, { $refStrategy: "none", target: "openApi3" }) as Record<string, any>;
  delete json.$schema;
  if (risk !== "low") {
    // Changes carry a plain-language sentence for the confirmation card.
    json.properties = {
      ...(json.properties ?? {}),
      [CONFIRMATION_FIELD]: { type: "string", description: "One short sentence telling the user exactly what will happen, with names (e.g. 'Pause the campaign \"Q1 Outreach\"')." },
      [CONTINUE_FIELD]: { type: "boolean", description: "true only when this is one step of a longer plan the person asked for and a later step needs its result (e.g. the new campaign's id to choose who it calls). After the person confirms and it runs, you continue with the next step automatically." },
    };
    json.required = [...new Set([...(json.required ?? []), CONFIRMATION_FIELD])];
  }
  return {
    name: t.name,
    category: t.category,
    title: t.config.title || t.name,
    description: (t.config.description || t.config.title || t.name).slice(0, 1000),
    risk,
    schema,
    parameters: json,
    run: async (args) => {
      const result = await t.handler(args, {});
      return { ok: !result?.isError, text: contentText(result) };
    },
  };
}
