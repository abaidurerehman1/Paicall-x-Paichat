# MCP Server

This platform exposes an [MCP](https://modelcontextprotocol.io) (Model Context Protocol)
server so external MCP clients — Claude Desktop, Claude Code, any other MCP-compatible AI
agent — can create and manage voice agents, campaigns, flows, phone numbers, knowledge base
items, CRM leads, appointments, webhooks, and forms on your account directly, in plain
English — effectively everything a person can do from the dashboard, including full
create/read/update/delete for agents, campaigns, and flows, except two flows (purchasing a
phone number requires a search step first; test calls are annotated as destructive) that are
deliberately gated so an AI agent can't spend real money or place a real call without the
client surfacing that to you first. It exposes all three MCP primitives: **85 tools** (actions),
**8 resources** (direct read access by URI, plus 2 resource templates), and **3 prompts**
(ready-to-send workflow templates using your real account data).

It's a **remote, hosted MCP server**: it runs as part of this same backend (no separate
service to deploy) and MCP clients connect to it over HTTPS, authenticated with an API key
you generate from your dashboard.

---

## 1. Step-by-step: get connected

### Step 1 — Create an API key

1. Log in to the dashboard.
2. Go to **Settings → Developer**.
3. Click **Create API Key**.
4. Give it a name (e.g. `"Claude Desktop"`), and pick which **scopes** it should have —
   only grant what the MCP client actually needs (see [Scopes](#5-scopes) below). To use
   everything shipped today, grant: `agents:read`, `agents:write`, `campaigns:read`,
   `campaigns:write`, `calls:read`, `contacts:read`, `contacts:write`, `phone-numbers:read`,
   `phone-numbers:write`, `knowledge:read`, `knowledge:write`, `credits:read`, `flows:read`,
   `flows:write`, `appointments:read`, `webhooks:read`, `webhooks:write`, `forms:read`,
   `forms:write`.
5. Click **Create Key**. **Copy the key immediately** — it's shown once, in the format
   `agl_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`. It cannot be
   recovered later; if you lose it, revoke it and create a new one.

### Step 2 — Point an MCP client at the server

The server's MCP endpoint is:

```
https://<your-domain>/mcp
```

**Claude Desktop / Claude Code**, using [`mcp-remote`](https://www.npmjs.com/package/mcp-remote)
(a small bridge that lets stdio-only clients talk to a remote HTTP MCP server) — add to your
client's MCP config (e.g. `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "agentlabs": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://<your-domain>/mcp",
        "--header",
        "Authorization: Bearer agl_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
      ]
    }
  }
}
```

Any MCP client that natively speaks the **Streamable HTTP** transport (per the
[2025-03-26 MCP spec](https://modelcontextprotocol.io/specification/2025-03-26)) can instead
connect directly to `https://<your-domain>/mcp` with an `Authorization: Bearer <key>` header
on every request — no bridge needed.

### Step 3 — Use it

Once connected, ask your MCP client things like:

- *"Generate a flow that books dentist appointments and transfers to the front desk for emergencies, then create an agent that uses it."*
- *"List my campaigns and tell me which ones are still pending."*
- *"Create a campaign called 'Q1 Follow-ups' using my Sales Outreach agent."*

The client will call the relevant tools (`generate_flow`, `create_agent`, `list_campaigns`,
`create_campaign`, …) on your behalf, using the scopes your key was granted.

---

## 2. Available tools

| Tool | Scope required | What it does |
|---|---|---|
| `list_agents` | `agents:read` | List your voice agents, optionally filtered by type. |
| `get_agent` | `agents:read` | Get full config for one agent by id. |
| `create_agent` | `agents:write` | Create a new `incoming` or `flow` agent. Provisions real infra (e.g. an ElevenLabs conversational agent) and counts against your plan's agent limit. |
| `update_agent` | `agents:write` | Update an existing agent's name, prompt, voice, first message, language, or temperature. Only the fields you pass are changed. |
| `delete_agent` | `agents:write` | **Permanently delete** an agent. Any campaign or phone number still using it stops working until reassigned. Annotated `destructiveHint: true`. |
| `list_campaigns` | `campaigns:read` | List your outbound calling campaigns. |
| `get_campaign` | `campaigns:read` | Get full details/status/progress for one campaign. |
| `create_campaign` | `campaigns:write` | Create a new (empty) campaign for an existing agent. Add contacts via the dashboard's CSV upload afterward. |
| `update_campaign` | `campaigns:write` | Update an existing campaign's name/goal/script/agent/phone number. Only the fields you pass are changed; does not affect an already-running campaign. |
| `delete_campaign` | `campaigns:write` | **Permanently delete** a campaign and its contact list (call history is preserved). Annotated `destructiveHint: true`. |
| `execute_campaign` | `campaigns:write` | Start/resume calling contacts in a campaign. |
| `pause_campaign` | `campaigns:write` | Pause a running campaign. |
| `resume_campaign` | `campaigns:write` | Resume a paused campaign. |
| `test_call_campaign` | `campaigns:write` | **Places a real, immediate phone call** to verify a campaign/agent sounds right — not a simulation, dials the number and spends credits. Annotated `destructiveHint: true`. |
| `list_flows` | `flows:read` (or `agents:read`) | List your Flow Builder flows. |
| `get_flow` | `flows:read` (or `agents:read`) | Get one flow's full nodes/edges graph by id. |
| `generate_flow` | `flows:write` (or `agents:write`) | Describe a call flow in plain English; an LLM call generates and creates a starter flow (nodes/edges) from it — the same "Generate with AI" feature in the dashboard's Flow Builder. |
| `create_flow` | `flows:write` (or `agents:write`) | Create a flow from an explicit nodes/edges graph you already have. |
| `update_flow` | `flows:write` (or `agents:write`) | Update an existing flow's name, description, nodes/edges, active status, or bound agent. Only the fields you pass are changed. |
| `delete_flow` | `flows:write` (or `agents:write`) | **Permanently delete** a flow. Any agent still bound to it stops working until reassigned. Annotated `destructiveHint: true`. |
| `list_phone_numbers` | `phone-numbers:read` | List phone numbers on your account. |
| `list_knowledge_base` | `knowledge:read` | List knowledge base items. |
| `create_knowledge_base_item` | `knowledge:write` | Add a text or URL knowledge base item. |
| `search_available_phone_numbers` | `phone-numbers:read` | Search Twilio's live inventory of numbers available for purchase. Always call before `buy_phone_number`. |
| `buy_phone_number` | `phone-numbers:write` | **Spends real money.** Purchase a number - only accepts an exact `phoneNumber` just returned by search, never a guessed one. Annotated `destructiveHint: true`. |
| `list_calls` | `calls:read` | List recent calls, most recent first, with pagination (default page size 20, max 100) and optional `campaignId`/`status` filters. Transcripts are omitted for size. |
| `get_call` | `calls:read` | Full details for one call, including transcript, AI summary, and recording URL. |
| `list_leads` | `contacts:read` | List CRM leads, with pagination and optional `stage`/`search` filters. |
| `get_lead` | `contacts:read` | Full details for one CRM lead. |
| `add_lead_note` | `contacts:write` | Add a note to a lead's timeline. |
| `get_credit_balance` | `credits:read` | Your account's current credit balance and plan type. |
| `list_appointments` | `appointments:read` (or `calls:read`) | List appointments booked by your agents, with optional date-range/status filters. |
| `list_webhooks` | `webhooks:read` | List your outbound webhook subscriptions (never returns the signing secret). |
| `create_webhook` | `webhooks:write` | Create a webhook subscription for platform events (`call.completed`, `campaign.completed`, `appointment.booked`, etc. — 29 event types). Auto-generates a signing secret, returned once. |
| `delete_webhook` | `webhooks:write` | **Permanently delete** a webhook subscription. Annotated `destructiveHint: true`. |
| `list_forms` | `forms:read` | List forms used by 'form' flow nodes to collect structured data mid-call. |
| `get_form` | `forms:read` | Full field definitions and submission count for one form. |
| `create_form` | `forms:write` | Create a form with a set of typed fields. |
| `delete_form` | `forms:write` | **Permanently delete** a form. Any 'form' flow node still referencing it needs to be reassigned. Annotated `destructiveHint: true`. |

`flows:read`/`flows:write` and `appointments:read` are the tools' dedicated scopes; each also
accepts the broader legacy scope it originally shipped under (`agents:read`/`agents:write` for
flows, `calls:read` for appointments) so existing keys keep working without a re-grant.

Tools annotated `destructiveHint: true` — `buy_phone_number`, `test_call_campaign`, and every
`delete_*` tool (`delete_agent`, `delete_campaign`, `delete_flow`, `delete_webhook`,
`delete_form`) — are the ones that spend real money, place a real call, or permanently remove
data. MCP clients that respect
[tool annotations](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#tool-annotations)
(Claude Desktop among them) surface a confirmation prompt before calling these, rather than the
model silently executing them.

**Example — `create_agent`:**

```jsonc
// Input
{
  "type": "incoming",
  "name": "Support Line Agent",
  "systemPrompt": "You are a friendly support agent for Acme Co...",
  "elevenLabsVoiceId": "21m00Tcm4TlvDq8ikWAM",
  "firstMessage": "Thanks for calling Acme, how can I help?"
}

// Output (relayed from POST /api/agents)
{
  "id": "a1b2c3...",
  "userId": "u1...",
  "type": "incoming",
  "name": "Support Line Agent",
  "elevenLabsAgentId": "el_...",
  "createdAt": "2026-08-12T03:00:00.000Z",
  ...
}
```

### Tools for the business modules (DSH-04)

One tool layer for the in-app assistant, AI employees and external MCP clients. Every tool has a
scope, a risk level and an approval policy (PLT-07). **High-risk tools — money, messages to
customers, cancelling — wait for a person's approval by default** when an AI calls them; the owner
can change that per tool on the Approvals page. Reads are annotated `readOnlyHint`, high-risk tools
`destructiveHint`.

| Tool | Scope | Risk | What it does |
|---|---|---|---|
| `list_tasks` `get_task` `list_task_assignees` `suggest_task_assignees` | `tasks:read` | low | Tasks and who can do them (OPS-01/02). |
| `create_task` `update_task` `update_task_status` `add_task_comment` | `tasks:write` | medium | Create and move tasks. |
| `list_properties` `get_property` | `properties:read` | low | Holiday homes and their details (never door codes or the Wi-Fi password). |
| `list_reservations` `get_reservation` | `properties:read` | low | Bookings and owner blocks. |
| `create_reservation` | `properties:write` | medium | A direct booking or owner block. |
| `cancel_reservation` | `properties:write` | **high** | Cancels a direct booking (door code revoked, revenue voided). |
| `list_supplies` | `properties:read` | low | A property's consumables, stock and what is low (HHO-16). |
| `report_supply_usage` | `properties:write` | medium | Supplies used (low stock opens a restock task). |
| `record_restock` | `properties:write` | **high** | Supplies brought in and their cost (an expense). |
| `list_tickets` `get_ticket` | `maintenance:read` | low | Maintenance tickets and their timeline. |
| `create_ticket` `update_ticket_status` | `maintenance:write` | medium | Open a ticket; move it on (the guest is told). |
| `list_suppliers` `suggest_suppliers` `get_ticket_quotes` | `maintenance:read` | low | The supplier directory, matching suppliers, quotes with the recommendation. |
| `request_supplier_quotes` | `maintenance:write` | medium | Ask suitable suppliers for a price and a time. |
| `book_supplier` `choose_quote` | `maintenance:write` | **high** | Commit to a supplier (spend rules then decide). |
| `list_finance_records` `get_finance_record` `finance_report` `list_finance_flags` | `finance:read` | low | The ledger, reports (profit per property per month …) and the finance checks. |
| `resolve_finance_flag` | `finance:write` | medium | Resolve or dismiss (with a note) a finance check. |
| `create_finance_record` | `finance:write` | **high** | Record money in the ledger. |
| `list_conversations` `get_conversation` | `conversations:read` | low | The unified inbox. |
| `send_message` | `conversations:write` | **high** | Reply to a customer or guest on their channel. |
| `update_contact` | `contacts:write` | medium | Correct a contact's name, company or tags. |
| `list_pending_approvals` | — | low | What waits for a person (deciding stays with people). |

Not yet available because the modules don't exist yet: prospecting, contact lists and outreach sequences (PRO / CAL-04 / CMP-04).

### Dashboard tools (DSH-02 / DSH-03 / DSH-05 / DSH-07)

The same tools the in-app assistant uses to answer questions. All read-only.

| Tool | Scope | Risk | What it does |
|---|---|---|---|
| `get_briefing` | `dashboard:read` | low | "What's happening today?": check-ins / check-outs, cleaning and who does it, guest issues, maintenance jobs, quotes, low stock, yesterday's calling, what waits for a person. |
| `get_campaign_performance` | `dashboard:read` | low | Calls, connected, failed, interested, appointments, follow-ups and leads that need a person, per campaign, for a period (default yesterday). |
| `list_needs_attention` | `dashboard:read` | low | Everything waiting for a person across modules, most urgent first, with links. |
| `search_records` | `dashboard:read` | low | Find contacts, leads, calls, conversations, properties, bookings, tasks, tickets, invoices, suppliers and campaigns by name, email, phone number (any format) or #number. |

`list_leads` also takes `period` (today, this_week, last_month …, in the account's time zone) or
`createdFrom` / `createdTo`; its `total` is the exact count for "how many leads came in this week?".

**Still deliberately not included:**
- **Updating or deleting** webhooks and forms — only create/read/list/delete exist for those
  today (no `update_webhook`/`update_form`); agents, campaigns, and flows now have full
  create/read/update/delete. Use the dashboard for webhook/form edits in the meantime.
- **A generic query/filter language for CRM leads or analytics** beyond the `stage`/`search`
  filters `list_leads` already takes.

---

## 3. Resources

Resources are read-only, no-parameter data an agent can inspect directly (`resources/list`,
`resources/read`) instead of invoking as an action — the MCP equivalent of "attach this file."
URI scheme: `agentlabs://<collection>[/<id>]`. Every resource enforces the same scope its
equivalent tool requires.

| Resource | Scope required | Description |
|---|---|---|
| `agentlabs://agents` | `agents:read` | List of your agents (id, name, type). |
| `agentlabs://agents/{agentId}` | `agents:read` | Full config for one agent (resource template). |
| `agentlabs://campaigns` | `campaigns:read` | List of your campaigns (id, name, status). |
| `agentlabs://campaigns/{campaignId}` | `campaigns:read` | Full details for one campaign (resource template). |
| `agentlabs://flows` | `agents:read` | List of your flows (id, name). |
| `agentlabs://calls/{callId}` | `calls:read` | Full details for one call (resource template; the full call list is unbounded, so it's the paginated `list_calls` tool instead of a resource). Ownership is checked with a single targeted query, not by loading the account's whole call history. |
| `agentlabs://credits` | `credits:read` | Your current credit balance and plan type. |

The two resource templates (`agents/{agentId}`, `campaigns/{campaignId}`) each implement a
`list` callback, so `resources/templates/list` and `resources/list` both surface every valid
id an MCP client can plug into the template — a client doesn't have to guess ids.

---

## 4. Prompts

Prompts are ready-to-send messages that embed your real account data, for workflows an agent
would otherwise have to assemble itself from several tool calls.

| Prompt | Arguments | Scope required | What it produces |
|---|---|---|---|
| `analyze_campaign_performance` | `campaignId` | `campaigns:read`, `calls:read` | A prompt with the campaign's call counts by status/sentiment/classification and a sample of AI call summaries, asking for conversion analysis, common objections, and recommendations. |
| `summarize_lead` | `leadId` | `contacts:read` | A prompt with the lead's details and full note history, asking for a 2-3 sentence summary and one recommended next action. |
| `design_voice_agent_workflow` | `requirement` (plain English) | none | A step-by-step plan for using this server's tools (`generate_flow` → `create_agent` → `create_campaign` → `execute_campaign`) to build what was described, with an explicit instruction to confirm before any credit-spending or real-phone-number step. |

---

## 5. Scopes

Scopes are defined once, platform-wide (`API_SCOPES` in `shared/schema.ts`) and used by both
the REST API key system and the MCP tools above:

| Scope | Meaning |
|---|---|
| `calls:read` | View calls. Also accepted (legacy) for `list_appointments`. `calls:write` (trigger/manage calls) exists in the platform's scope list but isn't used by any MCP tool yet - `test_call_campaign` uses `campaigns:write` instead, since it acts through a campaign. |
| `campaigns:read` / `campaigns:write` | View / manage campaigns, including `test_call_campaign`. |
| `agents:read` / `agents:write` | View / manage agents. Also accepted (legacy) for the flow tools. |
| `contacts:read` / `contacts:write` | View / manage CRM leads. |
| `knowledge:read` / `knowledge:write` | View / manage knowledge base items. |
| `phone-numbers:read` / `phone-numbers:write` | View numbers / search + purchase numbers. |
| `webhooks:read` / `webhooks:write` | View / manage webhook subscriptions. |
| `credits:read` | View credit balance. |
| `analytics:read` | View analytics (not used by any MCP tool yet). |
| `flows:read` / `flows:write` | Dedicated flow scopes - view / manage flows. `agents:read`/`agents:write` are also accepted for backward compatibility. |
| `appointments:read` | Dedicated appointment scope - view appointments. `calls:read` is also accepted for backward compatibility. |
| `forms:read` / `forms:write` | View / manage forms. |
| `tasks:read` / `tasks:write` | View / create and move tasks. |
| `maintenance:read` / `maintenance:write` | View tickets, suppliers and quotes / open tickets, ask for quotes, book suppliers. |
| `properties:read` / `properties:write` | View properties, bookings and supplies / manage direct bookings, supply usage and restocks. |
| `finance:read` / `finance:write` | View the ledger, reports and checks / record money, resolve checks. |
| `conversations:read` / `conversations:write` | View inbox conversations / send messages to customers and guests. |
| `dashboard:read` | View the briefing, calling results, what needs attention, and search across records. |
| `admin` | Implies every scope above. Grant with caution. |

A key missing a tool's required scope doesn't cause a connection error — the tool still
appears in the client's tool list (so the model can see it exists), but calling it returns an
error result explaining which scope is missing, so the client/model can react (e.g. by telling
you to grant it) instead of the whole session failing.

---

## 6. Security model

- **Keys, not passwords.** A key is `agl_<8-char prefix>_<60-char secret>`. Only the prefix is
  stored in plaintext (for lookup); the secret is bcrypt-hashed and never stored or logged in
  full after the one-time creation response.
- **Scoped.** Every tool call checks the calling key's scopes before doing anything.
- **Rate-limited per key**, not just per-IP — each key has its own `rateLimit`/`rateLimitWindow`
  (default 100 requests/minute), tracked in the `api_rate_limits` table so it's correct across
  multiple server instances. The check-then-increment sequence is wrapped in a transaction
  serialized by `pg_advisory_xact_lock` keyed on `(apiKeyId, windowStart)`, so two requests
  arriving in the same window queue on the lock instead of both reading "no row yet" and each
  inserting their own row — closing what was previously a documented, low-severity race.
- **IP allow-listing** — optionally restrict a key to specific source IPs at creation time.
- **Revocable and expirable** — delete a key from Settings → Developer at any time; optionally
  set an expiry date at creation.
- **Audited** — every authenticated request (MCP or REST) is logged to `api_audit_logs`
  (method, path, status code, response time, IP, user agent) for later review. Request bodies
  are not stored in the audit log, since MCP tool-call arguments can contain arbitrary data
  that isn't safe to log unfiltered.
- **Session isolation.** Each MCP connection gets its own server-side session bound to both the
  user and the *specific* API key that created it (not just the user) — a request presenting a
  different key, even a valid one on the same account, for someone else's session id is
  rejected with 403 rather than silently reusing that session's scopes.
- **Approval for high-risk tools (PLT-07, DSH-04).** Every tool is in the approvals catalogue with
  a risk level. High-risk tools (`destructiveHint`) need a person's approval by default when an AI
  calls them: the call returns "waiting for approval" and runs once approved. The owner can make a
  tool autonomous, approval-only or forbidden (per AI agent too) on the Approvals page.
- **Destructive-action annotations.** `buy_phone_number` and `test_call_campaign` are marked
  `destructiveHint: true` per the MCP spec's [tool annotations](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#tool-annotations),
  so compliant clients prompt for confirmation before an AI agent spends money or places a real
  call, rather than executing it silently.

---

## 7. Architecture (for anyone maintaining this)

```
MCP client (Claude Desktop, etc.)
        │  HTTPS, Authorization: Bearer <api key>
        ▼
POST/GET/DELETE /mcp            (server/mcp/routes.ts)
        │  requireApiKeyScope() (server/middleware/apiKeyAuth.ts)
        │    - validates the key, checks scopes/expiry/IP allowlist/rate limit
        │    - sets req.userId / req.userRole / req.apiKeyId / req.apiKeyScopes
        ▼
Session lookup by 'mcp-session-id' header, or a fresh session on 'initialize'
        │
        ▼
createSessionMcpServer(ctx)      (server/mcp/server.ts)
        │  registers every tool/resource/prompt group, each bound to this
        │  session's McpAuthContext
        ▼
server/mcp/tools/{agents,campaigns,flows,phone-and-knowledge-base,calls,crm,account,appointments,webhooks,forms}.ts
server/mcp/resources/index.ts
server/mcp/prompts/index.ts
        │  each checks its own required scope (hasScope from server/mcp/context.ts), then either:
        │    - reads via the storage/db layer directly (list/get tools, all resources), or
        │    - writes via callInternalApi()  (server/mcp/internal-api-client.ts)
        │  failures are returned as categorized tool content (server/mcp/errors.ts:
        │  AuthenticationError/AuthorizationError/ValidationError/NotFoundError/
        │  ConflictError/RateLimitError/ExternalServiceError/InternalServerError),
        │  never thrown - internal detail (stack traces, DB errors) never reaches the client
        ▼
callInternalApi() mints a short-lived internal JWT for the key's owning user
(reusing generateShortAccessToken from server/middleware/auth.ts) and calls this
same server's own REST route (e.g. POST /api/agents) over a loopback HTTP request.
```

Separately, a background sweep (`sweepIdleSessions`, module-level `setInterval` in
`routes.ts`, every 5 minutes) evicts any session idle longer than 30 minutes — closing its
transport and removing it from the `sessions` Map — so a client that disconnects abnormally
(crash, network drop) without sending the terminating `DELETE` doesn't leak its session/transport
forever. Every session lookup (`resolveSession`) stamps `lastActivityAt` on success, so an
active session's idle clock keeps resetting. `sweepIdleSessions` is exported and a `__testOnly`
hook (`hasSession`, `backdateSessionActivity`, `clearAllSessions`) is exposed specifically so
tests can trigger and assert on a sweep deterministically instead of faking/advancing real
timers across a live async HTTP connection.

### File layout

```
server/mcp/
├── routes.ts              Express mounting, session map, transport wiring
├── server.ts               createSessionMcpServer() - wires every tool/resource/prompt group
├── context.ts               McpAuthContext, hasScope, result helpers (jsonResult, scopeErrorResult, ...)
├── errors.ts                 McpToolError + the 8-category taxonomy, toToolErrorResult()
├── internal-api-client.ts   callInternalApi() - authenticated loopback HTTP to this server's own REST routes
├── tools/
│   ├── agents.ts
│   ├── campaigns.ts
│   ├── flows.ts
│   ├── phone-and-knowledge-base.ts
│   ├── calls.ts
│   ├── crm.ts
│   ├── account.ts
│   ├── appointments.ts
│   ├── webhooks.ts
│   └── forms.ts
├── resources/
│   └── index.ts             All MCP Resources (agentlabs:// URI scheme)
├── prompts/
│   └── index.ts             All MCP Prompts
└── tests/
    ├── errors.test.ts          Unit tests for the error taxonomy
    ├── context.test.ts          Unit tests for hasScope/hasAnyScope + result helpers
    ├── protocol.test.ts          Real Client<->Server protocol tests over InMemoryTransport
    └── http-transport.test.ts     Real Client<->Express<->routes.ts tests over actual HTTP
                                     (see Testing below - this is the layer protocol.test.ts
                                     does not exercise, and where the Critical bug below lived)
```

### A Critical bug found and fixed here: sessions died right after the handshake

`routes.ts` used to call `transport.close()` from a `res.on('close', ...)` handler attached
while handling the `initialize` request. Node fires a response's `'close'` event as soon as
that response finishes sending — not only on an abrupt client disconnect — so this fired in
the same tick as the initialize response itself, marking the transport permanently closed
before the client could ever send a second request. Every following request on that session
(a tool call, `tools/list`, even the client's own `DELETE` to clean up) hit the SDK's
`_closed` short-circuit and got a generic 404, making the server usable for exactly one
request per connection. Fixed by removing that handler entirely — `transport.onclose` (set
internally by the SDK, invoked from its own `DELETE` handling) is the correct hook for
"this session ended," and it already drove the `sessions` Map cleanup via `onsessionclosed`.
`server/mcp/tests/http-transport.test.ts` exists specifically because
`server/mcp/tests/protocol.test.ts`'s `InMemoryTransport` pairing bypasses `routes.ts`'s
Express handlers entirely and could never have caught this - every test in that new file
sends at least two requests over one real HTTP session as a standing regression guard.

**Why loopback HTTP instead of calling business logic directly:** several creation endpoints
(agent creation, campaign creation) have real validation and provisioning logic — plan-limit
checks, ElevenLabs agent provisioning, phone-number ownership/conflict checks — embedded
directly in their Express route handlers rather than factored into standalone service
functions. Reusing the REST route via an authenticated internal request gets all of that for
free and keeps it in exactly one place, at the cost of one extra local HTTP hop per write.

### The REST API Plugin

API key management itself (`GET/POST /api/user/api-keys`, `POST /api/user/api-keys/:id/regenerate`,
`DELETE /api/user/api-keys/:id`) lives in `plugins/rest-api/index.ts`, not `server/`. This
isn't arbitrary — `server/routes.ts` already had a dynamic-import hook expecting exactly this
file (`importPlugin('plugins/rest-api/index.ts')`), guarded by a try/catch that logged
`"[REST API Plugin] Not installed - skipping direct registration"` because the file never
existed. The dashboard's Settings → Developer tab (`client/src/components/api-keys/ApiKeysTab.tsx`)
was already built end-to-end against this exact contract and was simply dead UI behind a
`isRestApiPluginEnabled` flag that could never turn on. This MCP work implements that missing
plugin file, which is what makes both the Developer tab and MCP key issuance functional.

`plugins/rest-api/index.ts` also receives `callServices` (`OutboundCallService`,
`PlivoCallService`, `TwilioOpenAICallService`, an ElevenLabs credential resolver) from
`server/routes.ts`, intended for a full external v1 REST API (trigger a call, etc.) beyond key
management. That's out of scope for this MCP-focused pass and those services are currently
unused by the plugin — a reasonable next step if the goal becomes a general-purpose partner
REST API rather than an MCP-focused one.

**Production build note:** the plugin file is dynamically imported at runtime by path, so
esbuild's static bundling of `server/index.ts` can't see or inline it. `npm run build` compiles
it separately to `plugins/rest-api/index.js` (co-located with the source, not under `dist/`) so
the same runtime path resolution that works in dev (via `tsx`, which imports `.ts` directly)
also finds a loadable file in production.

## 8. Testing

```bash
npm run test:mcp        # vitest run - all server/mcp/tests/*.test.ts
npm run test:mcp:watch  # same, in watch mode
npm run verify:mcp      # tsc --noEmit, then vitest run scoped to server/mcp
```

74 tests across 4 files:

- **`errors.test.ts`** (unit) — every error constructor tags the right category; internal
  detail (a raw DB error, an arbitrary thrown value) never leaks into the client-facing text.
- **`context.test.ts`** (unit) — `hasScope`/`hasAnyScope`'s exact-match semantics (no scope
  implies another by string prefix), `admin` implying everything, and each result helper's
  output shape.
- **`protocol.test.ts`** (protocol + authorization/security) — a real MCP `Client` from the SDK
  talks to a real `McpServer` (the actual `createSessionMcpServer`, unmodified) over
  `InMemoryTransport.createLinkedPair()`: genuine `initialize`/`tools/list`/`tools/call`/
  `resources/list`/`resources/read`/`prompts/list`/`prompts/get` JSON-RPC round trips, not
  mocked protocol behavior. Only the data layer (`storage`, `CRMStorage`, `db`, the internal
  API loopback client) is stubbed with `vi.mock`, since this environment has no live Postgres
  — every assertion is about real MCP protocol correctness or real authorization logic, not
  about what a mock was told to return. Covers:
  - Every tool/resource/prompt is discoverable and every tool has a description.
  - **Cross-tenant IDOR**: `get_agent`/`agentlabs://agents/{id}` for another user's agent id
    returns `NotFoundError` and never that user's data.
  - **Scope enforcement**: a key without `agents:write` is refused by `create_agent` *and*
    never reaches the internal API loopback (verified via the mock's call count) - denial
    happens before any side effect, not after.
  - **Scope enforcement doesn't hide the tool**: a key without `credits:read` still sees
    `get_credit_balance` in `tools/list` (so a client/model knows it exists) but calling it
    is refused - matches the "no confusing whole-session failure" design in the Scopes section.
  - **Destructive-action annotations**: `buy_phone_number`/`test_call_campaign` are confirmed
    `destructiveHint: true`, and `buy_phone_number` rejects a non-E.164 number without
    reaching the internal API.
  - **Backward-compatible scopes**: `create_flow` succeeds for a key with only the legacy
    `agents:write` scope, succeeds for a key with only the dedicated `flows:write` scope, and
    is refused (with zero internal API calls) for a key with neither.
  - Malformed input (missing required argument) and an unknown tool name both fail cleanly
    with an `isError` result instead of crashing or hanging the session.
  - **`list_leads` pagination**, backed by realistic fixture data (5 leads, mixed pipeline
    stages) rather than an always-empty mock: the first page and `total` are correct
    independent of page size, `offset` advances to the next page without re-returning earlier
    leads, the `stage` filter narrows both the page and the total consistently, and a second
    user never sees the first user's leads.
  - **Every `update_*`/`delete_*` tool** (`update_agent`, `delete_agent`, `update_campaign`,
    `delete_campaign`, `update_flow`, `delete_flow`, `delete_webhook`, `delete_form`), table-
    driven: refused without its scope with zero internal API calls, succeeds with its scope and
    calls the internal API with the exact `PATCH`/`DELETE` method and path, and is annotated
    with the correct `destructiveHint`. Plus: `update_agent`/`update_campaign`/`update_flow`
    each reject a call that provides no fields to change, with a `ValidationError`.
- **`http-transport.test.ts`** (real HTTP protocol + regression suite) — an actual Express app
  with `registerMcpRoutes` mounted, listening on a real ephemeral port, driven by the SDK's
  `StreamableHTTPClientTransport` over genuine HTTP (not `InMemoryTransport`). This is the one
  file that exercises `routes.ts` itself rather than bypassing it, and it's where the Critical
  session-lifecycle bug above was actually caught. `apiKeyAuth` is mocked (not storage/db), so
  this still needs no live Postgres while fully exercising the real Express routing, the real
  `sessions` Map, and the real SDK transport/session lifecycle. Covers: a session surviving
  multiple requests (the regression test for the bug above), a real tool call after listing
  tools, a request with a different `apiKeyId` (same user) being rejected with 403 even when
  reusing a valid session id, `DELETE` actually terminating a session (a reused id gets 404
  afterward), and an unauthenticated request never reaching session creation at all. Also
  covers the **idle-session cleanup sweep**: a freshly-created session survives a sweep, a
  session backdated past the 30-minute TTL is evicted and becomes unusable (404) afterward, a
  session backdated to just under the TTL survives, and a request on a session resets its idle
  clock so it survives a sweep timed past what would otherwise have been its eviction point -
  driven through the exported `sweepIdleSessions()` and `__testOnly` hooks rather than faking
  real timers over the live HTTP connection.

Not runnable in this environment: a true end-to-end test against a live Postgres instance
(campaign creation actually reaching the DB, a real ElevenLabs agent provisioning call, an
actual phone number purchase, etc.) and a live-network test of an actual `mcp-remote` client
connecting over HTTPS to a deployed instance. Both are integration-only concerns the vitest
suite's mocked data layer can't exercise; run manually against a real database and a real
deployment before relying on this in production.

### Adding a new tool

1. Add the scope to `API_SCOPES` in `shared/schema.ts` if it doesn't already cover what you need.
2. Add a `server.registerTool(...)` call in the relevant file under `server/mcp/tools/` (or a
   new file, registered in `server/mcp/server.ts`).
3. Check `hasScope(ctx, "...")` first and return `scopeErrorResult(...)` if missing.
4. For a read, query `storage`/`db` directly. For a write with real business logic already
   living in a REST route, use `callInternalApi(ctx.userId, ctx.role, method, path, body)`
   rather than duplicating that logic.
5. Return `jsonResult(data)` on success. On failure, prefer the categorized helpers —
   `notFoundResult(message)`, `validationResult(message)`, or `scopeErrorResult(scope)` — over
   the generic `errorResult(message)`, which is for relaying an unknown-category error like an
   internal API's own error message. Never throw directly out of a tool handler; MCP errors
   should be returned as tool content (`isError: true`) so the calling model can see and react
   to them, not surfaced as an opaque JSON-RPC protocol error.
6. Add a test in `server/mcp/tests/protocol.test.ts` covering at minimum: the tool is
   discoverable, a call without the required scope is refused before any side effect, and (if
   the tool takes an id) a call for another user's resource returns `NotFoundError` rather than
   that user's data.
