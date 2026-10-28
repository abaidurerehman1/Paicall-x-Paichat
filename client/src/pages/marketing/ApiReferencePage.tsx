import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  CalendarClock,
  Check,
  ClipboardList,
  Code,
  Code2,
  CreditCard,
  Database,
  ExternalLink,
  FileText,
  Globe,
  KeyRound,
  Layers,
  ListChecks,
  Lock,
  Phone,
  Puzzle,
  Radio,
  Server,
  Share2,
  Shield,
  Timer,
  Users,
  Webhook,
  Workflow,
  Zap,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/* Building blocks                                                     */
/* ------------------------------------------------------------------ */

type Access = "READ" | "WRITE";

const ACCESS_STYLES: Record<Access, string> = {
  READ: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  WRITE: "border-amber-400/30 bg-amber-400/10 text-amber-200",
};

function AccessBadge({ access }: { access: Access }) {
  return (
    <span
      className={`font-mono inline-flex w-[68px] shrink-0 items-center justify-center rounded-md border px-2 py-1 text-[11px] font-semibold tracking-wider ${ACCESS_STYLES[access]}`}
    >
      {access}
    </span>
  );
}

type Tool = {
  name: string;
  access: Access;
  scope: string;
  description: string;
  /** Marked on tools whose own definition warns they act on the real world. */
  caution?: boolean;
};

type ToolGroup = {
  title: string;
  icon: typeof Bot;
  scopes: string;
  blurb: string;
  tools: Tool[];
};

function ToolCard({ group }: { group: ToolGroup }) {
  const Icon = group.icon;
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
      <div className="border-b border-white/10 px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
            <Icon className="h-[18px] w-[18px] text-brand-teal" aria-hidden="true" />
          </span>
          <h3 className="font-heading text-lg text-hero-foreground">{group.title}</h3>
          <span className="font-mono ml-auto rounded-full border border-white/10 bg-slate-950/60 px-2.5 py-1 text-[11px] text-hero-muted">
            {group.scopes}
          </span>
        </div>
        <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{group.blurb}</p>
      </div>

      <ul className="divide-y divide-white/10">
        {group.tools.map((tool) => (
          <li key={tool.name} className="px-5 py-4 sm:px-6">
            <div className="flex items-start gap-3">
              <AccessBadge access={tool.access} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <code className="font-mono break-all text-[13px] text-hero-foreground sm:text-sm">{tool.name}</code>
                  {tool.caution ? (
                    <span className="font-body inline-flex items-center gap-1 rounded-full border border-amber-400/25 bg-amber-400/[0.07] px-2 py-0.5 text-[11px] text-amber-200">
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      Real-world effect
                    </span>
                  ) : null}
                </div>
                <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{tool.description}</p>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CodeBlock({ label, language, code }: { label: string; language: string; code: string }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-950/70">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Code2 className="h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
          <span className="font-body truncate text-sm font-medium text-hero-foreground">{label}</span>
        </div>
        <span className="font-body shrink-0 rounded-full border border-white/10 px-2.5 py-1 text-[11px] uppercase tracking-wider text-hero-muted">
          {language}
        </span>
      </div>
      <div className="overflow-x-auto">
        <pre className="px-4 py-4 text-[13px] leading-relaxed sm:text-sm">
          <code className="font-mono text-slate-300">{code}</code>
        </pre>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Content                                                             */
/* ------------------------------------------------------------------ */

const AUTH_SNIPPET = `# Every request carries your API key.
# Preferred: an Authorization header.
curl -X POST https://<your-paicall-domain>/mcp \\
  -H "Authorization: Bearer agl_1a2b3c4d_<secret>"

# Also accepted, for clients that cannot set Authorization:
curl -X POST https://<your-paicall-domain>/mcp \\
  -H "x-api-key: agl_1a2b3c4d_<secret>"`;

const CLIENT_CONFIG_SNIPPET = `{
  "mcpServers": {
    "paicall": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote",
        "https://<your-paicall-domain>/mcp",
        "--header",
        "Authorization: Bearer agl_1a2b3c4d_<secret>"
      ]
    }
  }
}`;

const INITIALIZE_SNIPPET = `POST /mcp
Authorization: Bearer agl_1a2b3c4d_<secret>
Content-Type: application/json
Accept: application/json, text/event-stream

{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": { "name": "my-integration", "version": "1.0.0" }
  }
}

# The response carries an mcp-session-id header.
# Send it back on every later request on this session.`;

const TOOL_CALL_SNIPPET = `POST /mcp
mcp-session-id: <session-id>

{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "list_calls",
    "arguments": { "status": "completed", "limit": 25 }
  }
}

# Result content is a text block holding the JSON payload:
{
  "content": [
    { "type": "text", "text": "[ { \\"id\\": \\"<call-id>\\", ... } ]" }
  ]
}`;

const ERROR_SNIPPET = `# No key, or a key the server cannot verify — HTTP layer:
HTTP/1.1 401 Unauthorized

{
  "error": "Missing API key. Pass it as 'Authorization: Bearer <key>' or an 'x-api-key' header."
}

# A valid key without the scope a tool needs — tool layer:
{
  "isError": true,
  "content": [
    {
      "type": "text",
      "text": "[AuthorizationError] This API key is missing the required scope: campaigns:write"
    }
  ]
}`;

const TOOL_GROUPS: ToolGroup[] = [
  {
    title: "Agents",
    icon: Bot,
    scopes: "agents:read / agents:write",
    blurb: "Create and configure the voice agents that answer and place calls, then read them back.",
    tools: [
      { name: "list_agents", access: "READ", scope: "agents:read", description: "List your agents, optionally filtered to incoming or flow agents." },
      { name: "get_agent", access: "READ", scope: "agents:read", description: "Full configuration for one agent by id." },
      {
        name: "create_agent",
        access: "WRITE",
        scope: "agents:write",
        description: "Create an incoming agent from a system prompt and voice, or a flow agent bound to a Flow Builder graph. Provisions real infrastructure and counts against your plan's agent limit.",
        caution: true,
      },
      { name: "update_agent", access: "WRITE", scope: "agents:write", description: "Update an agent. Only the fields you send are changed." },
      { name: "delete_agent", access: "WRITE", scope: "agents:write", description: "Permanently delete an agent. Campaigns or numbers still using it stop working until reassigned.", caution: true },
    ],
  },
  {
    title: "Campaigns",
    icon: Radio,
    scopes: "campaigns:read / campaigns:write",
    blurb: "Outbound calling runs over a contact list, plus the controls that start, pause and stop them.",
    tools: [
      { name: "list_campaigns", access: "READ", scope: "campaigns:read", description: "List your outbound calling campaigns." },
      { name: "get_campaign", access: "READ", scope: "campaigns:read", description: "One campaign in full, including status and progress." },
      { name: "create_campaign", access: "WRITE", scope: "campaigns:write", description: "Create an empty campaign for an existing agent. Contacts are uploaded from the dashboard." },
      { name: "update_campaign", access: "WRITE", scope: "campaigns:write", description: "Update a campaign. Pause first if you need to change agent or number mid-run." },
      { name: "execute_campaign", access: "WRITE", scope: "campaigns:write", description: "Start or resume calling the campaign's contacts. This places real calls.", caution: true },
      { name: "pause_campaign", access: "WRITE", scope: "campaigns:write", description: "Stop placing new calls. Calls already in progress finish normally." },
      { name: "resume_campaign", access: "WRITE", scope: "campaigns:write", description: "Resume a paused campaign." },
      { name: "test_call_campaign", access: "WRITE", scope: "campaigns:write", description: "Dial one number immediately with the campaign's agent. A real call that spends credits.", caution: true },
      { name: "delete_campaign", access: "WRITE", scope: "campaigns:write", description: "Delete a campaign and its contact list. History from calls already made is kept.", caution: true },
    ],
  },
  {
    title: "Calls",
    icon: Phone,
    scopes: "calls:read",
    blurb: "Every completed and recent call, with transcripts, summaries and recordings attached.",
    tools: [
      { name: "list_calls", access: "READ", scope: "calls:read", description: "Recent calls, newest first, filterable by campaign and status. Transcripts are omitted for size." },
      { name: "get_call", access: "READ", scope: "calls:read", description: "One call in full: transcript, AI summary, and recording URL where available." },
    ],
  },
  {
    title: "Flows",
    icon: Workflow,
    scopes: "flows:read / flows:write",
    blurb: "The visual Flow Builder graphs that flow agents run, including generating a starter flow from a description. Older keys scoped to agents:read / agents:write are still accepted here.",
    tools: [
      { name: "list_flows", access: "READ", scope: "flows:read", description: "List your Flow Builder conversation flows." },
      { name: "get_flow", access: "READ", scope: "flows:read", description: "One flow's full nodes and edges graph." },
      { name: "generate_flow", access: "WRITE", scope: "flows:write", description: "Describe a call flow in plain English and get a generated starter flow back, the same way the dashboard does it." },
      { name: "create_flow", access: "WRITE", scope: "flows:write", description: "Create a flow from an explicit nodes and edges graph you already have." },
      { name: "update_flow", access: "WRITE", scope: "flows:write", description: "Update a flow's name, graph, active state or bound agent." },
      { name: "delete_flow", access: "WRITE", scope: "flows:write", description: "Permanently delete a flow. Agents bound to it stop working until reassigned.", caution: true },
    ],
  },
  {
    title: "Phone numbers",
    icon: Server,
    scopes: "phone-numbers:read / phone-numbers:write",
    blurb: "The numbers your agents answer on and dial from, and the live inventory you can buy from.",
    tools: [
      { name: "list_phone_numbers", access: "READ", scope: "phone-numbers:read", description: "Numbers on your account and their current agent assignment." },
      { name: "search_available_phone_numbers", access: "READ", scope: "phone-numbers:read", description: "Search live inventory for numbers available to purchase. Always call this before buying." },
      { name: "buy_phone_number", access: "WRITE", scope: "phone-numbers:write", description: "Purchase a number returned by the search above. Spends real money and is released from the dashboard, not here.", caution: true },
    ],
  },
  {
    title: "Knowledge base",
    icon: Database,
    scopes: "knowledge:read / knowledge:write",
    blurb: "The retrieval sources an agent answers from — pasted text or a URL. File uploads stay in the dashboard.",
    tools: [
      { name: "list_knowledge_base", access: "READ", scope: "knowledge:read", description: "List the knowledge base items agents can reference." },
      { name: "create_knowledge_base_item", access: "WRITE", scope: "knowledge:write", description: "Add a text or URL knowledge source." },
    ],
  },
  {
    title: "CRM",
    icon: Users,
    scopes: "contacts:read / contacts:write",
    blurb: "The leads your calls generate, and the timeline notes an integration can write back to them.",
    tools: [
      { name: "list_leads", access: "READ", scope: "contacts:read", description: "List CRM leads, filterable by pipeline stage or a text search." },
      { name: "get_lead", access: "READ", scope: "contacts:read", description: "Full details for one lead." },
      { name: "add_lead_note", access: "WRITE", scope: "contacts:write", description: "Append a note to a lead's timeline." },
    ],
  },
  {
    title: "Appointments",
    icon: CalendarClock,
    scopes: "appointments:read",
    blurb: "Bookings made during a call, by an appointment flow node or the agent's booking tool.",
    tools: [
      { name: "list_appointments", access: "READ", scope: "appointments:read", description: "List booked appointments, filterable by date range or status. A calls:read key is also accepted." },
    ],
  },
  {
    title: "Webhooks",
    icon: Webhook,
    scopes: "webhooks:read / webhooks:write",
    blurb: "Push call and agent events into your own systems. The signing secret is returned once, at creation.",
    tools: [
      { name: "list_webhooks", access: "READ", scope: "webhooks:read", description: "List your subscriptions. Never returns the signing secret." },
      { name: "create_webhook", access: "WRITE", scope: "webhooks:write", description: "Subscribe a URL to a set of events. The signing secret comes back once and cannot be retrieved again." },
      { name: "delete_webhook", access: "WRITE", scope: "webhooks:write", description: "Permanently delete a subscription.", caution: true },
    ],
  },
  {
    title: "Forms",
    icon: ClipboardList,
    scopes: "forms:read / forms:write",
    blurb: "The structured field sets a form flow node collects mid-call.",
    tools: [
      { name: "list_forms", access: "READ", scope: "forms:read", description: "List your forms, in summary." },
      { name: "get_form", access: "READ", scope: "forms:read", description: "One form's full field definitions and submission count." },
      { name: "create_form", access: "WRITE", scope: "forms:write", description: "Create a form with typed fields." },
      { name: "delete_form", access: "WRITE", scope: "forms:write", description: "Permanently delete a form. Flow nodes referencing it need reassigning.", caution: true },
    ],
  },
  {
    title: "Account",
    icon: CreditCard,
    scopes: "credits:read",
    blurb: "What is left in the tank — calls stop when an account runs out of credits.",
    tools: [
      { name: "get_credit_balance", access: "READ", scope: "credits:read", description: "Current credit balance and plan type." },
    ],
  },
];

const CONVENTIONS = [
  {
    icon: Globe,
    title: "One endpoint",
    body: "Everything is served from your own Paicall installation at /mcp — POST to send messages, GET to open the event stream, DELETE to end the session.",
  },
  {
    icon: Zap,
    title: "Streamable HTTP",
    body: "The transport is JSON-RPC over Streamable HTTP, so any MCP-compatible client connects without a bespoke SDK.",
  },
  {
    icon: Layers,
    title: "Session per connection",
    body: "Initialize once and the response returns an mcp-session-id. Pass it on every later request; a session belongs to the key that opened it.",
  },
  {
    icon: ListChecks,
    title: "Scope checked per tool",
    body: "The transport accepts any valid key, then each tool checks its own scope. A client can list every tool, but only call the ones its key allows.",
  },
];

const SCOPES = [
  { scope: "agents:read / agents:write", meaning: "View or manage voice agents." },
  { scope: "campaigns:read / campaigns:write", meaning: "View or manage outbound campaigns, including starting calls." },
  { scope: "calls:read / calls:write", meaning: "View call history and details, or trigger and manage calls." },
  { scope: "flows:read / flows:write", meaning: "View or manage Flow Builder conversation flows." },
  { scope: "contacts:read / contacts:write", meaning: "View or manage contacts and CRM leads." },
  { scope: "knowledge:read / knowledge:write", meaning: "View knowledge bases, or add sources to them." },
  { scope: "phone-numbers:read / phone-numbers:write", meaning: "View numbers, or search and purchase new ones." },
  { scope: "webhooks:read / webhooks:write", meaning: "View or manage webhook subscriptions." },
  { scope: "forms:read / forms:write", meaning: "View or manage forms and their submissions." },
  { scope: "appointments:read", meaning: "View appointments booked by your agents." },
  { scope: "credits:read", meaning: "View credit balance and usage." },
  { scope: "analytics:read", meaning: "View analytics data." },
  { scope: "admin", meaning: "Implies every scope above. Grant it sparingly." },
];

const STATUS_CODES = [
  { code: "200", label: "OK", body: "The message was accepted. Read the JSON-RPC body for the result." },
  { code: "400", label: "Bad Request", body: "A malformed message, or a repeated mcp-session-id header." },
  { code: "401", label: "Unauthorized", body: "No key was sent, or the key is malformed, unknown, revoked or expired." },
  { code: "403", label: "Forbidden", body: "The key is valid but its IP allow-list excludes you, or the session belongs to a different key." },
  { code: "404", label: "Not Found", body: "The session id is unknown or has expired. Reconnect to start a new one." },
  { code: "429", label: "Too Many Requests", body: "The key exceeded its configured rate limit for the current window." },
  { code: "500", label: "Server Error", body: "Something failed on our side. Retry with backoff; detail is logged server-side, not returned." },
];

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function ApiReferencePage() {
  return (
    <MarketingPageShell
      title="API Reference — Paicall API"
      description="An overview of the Paicall API: scoped API keys, the hosted MCP server at /mcp, and tools for agents, campaigns, calls, flows, phone numbers, knowledge base, CRM, webhooks and forms."
      keywords={[
        "Paicall API reference",
        "voice agent API",
        "AI calling API",
        "MCP server",
        "API key authentication",
        "call transcripts API",
        "outbound campaign API",
      ]}
    >
      <div data-testid="page-api-reference">
        <MarketingPageHero
          eyebrow="API Reference"
          title="The Paicall API, at a glance"
          subtitle="Mint a scoped API key and point any MCP-compatible client at your instance: create agents, launch campaigns, pull transcripts, and wire events into your own stack."
        />

        {/* ---------------------------------------------------------- */}
        {/* 1. At a glance + live docs pointer                          */}
        {/* ---------------------------------------------------------- */}
        <section className="relative bg-transparent px-5 py-16 sm:px-6 lg:py-20">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <Globe className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <p className="font-body mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-hero-muted">Endpoint</p>
                <code className="font-mono mt-2 block break-all text-[15px] text-hero-foreground">
                  https://&lt;your-domain&gt;/mcp
                </code>
              </div>
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <KeyRound className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <p className="font-body mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-hero-muted">Auth</p>
                <code className="font-mono mt-2 block break-all text-[15px] text-hero-foreground">
                  Authorization: Bearer &lt;key&gt;
                </code>
              </div>
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <Share2 className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <p className="font-body mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-hero-muted">Protocol</p>
                <code className="font-mono mt-2 block break-all text-[15px] text-hero-foreground">
                  MCP over Streamable HTTP
                </code>
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-4 rounded-2xl border border-blue-400/20 bg-blue-500/[0.06] p-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                <p className="font-body text-base leading-relaxed text-hero-muted">
                  <span className="font-semibold text-hero-foreground">This page is an overview of the API surface.</span>{" "}
                  The full, always-current reference — every tool, parameter and scope — is served by your own Paicall
                  instance and stays in step with the version you are running.
                </p>
              </div>
              <a
                href="/api/docs"
                className="font-body inline-flex shrink-0 items-center gap-2 rounded-full border border-white/15 bg-slate-950/50 px-5 py-2.5 text-sm font-medium text-hero-foreground transition-colors hover:border-blue-400/40 hover:bg-slate-900/70"
                data-testid="link-live-api-docs"
              >
                Open the live reference
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* 2. Authentication — two-column split                        */}
        {/* ---------------------------------------------------------- */}
        <section className="relative border-t border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-2 lg:gap-14">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Authentication</p>
                <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  One API key, scoped to exactly what it needs
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  Create keys in your dashboard settings. A key looks like{" "}
                  <code className="font-mono rounded bg-slate-950/60 px-1.5 py-0.5 text-[13px] text-hero-foreground">
                    agl_&lt;prefix&gt;_&lt;secret&gt;
                  </code>
                  . The secret half is hashed before it is stored, so the full key is shown once at creation and can never
                  be recovered afterwards — copy it into your secret manager right away.
                </p>

                <ul className="mt-8 space-y-4">
                  {[
                    {
                      icon: Lock,
                      title: "Scoped permissions",
                      body: "Each key carries an explicit list of scopes. Call a tool the key does not cover and it returns an error naming the scope it is missing.",
                    },
                    {
                      icon: Shield,
                      title: "IP allow-list and expiry",
                      body: "Optionally pin a key to specific IP addresses and give it an expiry date, so a leaked key has a short and narrow blast radius.",
                    },
                    {
                      icon: Activity,
                      title: "Audited on every call",
                      body: "Method, path, status code and response time are recorded per key, so you can see exactly what an integration is doing.",
                    },
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.title} className="flex gap-4 rounded-2xl border border-white/10 bg-slate-900/40 p-5">
                        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                        <div>
                          <p className="font-heading text-base text-hero-foreground">{item.title}</p>
                          <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{item.body}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="space-y-6">
                <CodeBlock label="Authenticating a request" language="bash" code={AUTH_SNIPPET} />

                <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
                  <div className="flex items-center gap-2 border-b border-white/10 px-5 py-4">
                    <ListChecks className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                    <p className="font-heading text-base text-hero-foreground">Available scopes</p>
                  </div>
                  <ul className="divide-y divide-white/10">
                    {SCOPES.map((row) => (
                      <li key={row.scope} className="px-5 py-3.5">
                        <code className="font-mono block break-words text-[13px] text-hero-foreground">{row.scope}</code>
                        <p className="font-body mt-1 text-base leading-relaxed text-hero-muted">{row.meaning}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* 3. Conventions — compact 4-up                               */}
        {/* ---------------------------------------------------------- */}
        <section className="relative border-t border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Conventions</p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Predictable shapes across every tool
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                The API is a hosted MCP server running on your own installation. Learn the rules once and they hold for
                agents, campaigns, calls and everything else.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              {CONVENTIONS.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                      <Icon className="h-[18px] w-[18px] text-brand-teal" aria-hidden="true" />
                    </span>
                    <h3 className="font-heading mt-4 text-lg text-hero-foreground">{item.title}</h3>
                    <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* 4. Tool groups                                              */}
        {/* ---------------------------------------------------------- */}
        <section className="relative border-t border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Tools</p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The tools you will reach for first
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                Each group notes the scopes a key needs to use it, and each tool declares its own input schema that your
                client reads at connect time. For the complete parameter-level listing, open{" "}
                <a
                  href="/api/docs"
                  className="font-medium text-blue-300 underline decoration-blue-400/40 underline-offset-4 transition-colors hover:text-blue-200"
                >
                  /api/docs
                </a>{" "}
                on your instance.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-2">
              {TOOL_GROUPS.map((group) => (
                <ToolCard key={group.title} group={group} />
              ))}
            </div>

            <p className="font-body mt-8 max-w-3xl text-base leading-relaxed text-hero-muted">
              Tool names, descriptions and schemas are published by the server itself, so an MCP client always sees the
              exact set your version exposes — including anything added after this page was written.
            </p>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* 5. Request / response walkthrough                           */}
        {/* ---------------------------------------------------------- */}
        <section className="relative border-t border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Anatomy of a session</p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                A request, and what comes back
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                Open a session with an{" "}
                <code className="font-mono rounded bg-slate-950/60 px-1.5 py-0.5 text-[13px] text-hero-foreground">initialize</code>{" "}
                message, keep the returned{" "}
                <code className="font-mono rounded bg-slate-950/60 px-1.5 py-0.5 text-[13px] text-hero-foreground">
                  mcp-session-id
                </code>
                , then call tools on it. Most clients handle all of this for you.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span className="font-mono rounded-md border border-emerald-400/30 bg-emerald-400/10 px-2 py-1 text-[11px] font-semibold tracking-wider text-emerald-200">
                    STEP 01
                  </span>
                  <span className="font-body text-base text-hero-muted">Open a session</span>
                </div>
                <CodeBlock label="initialize" language="http" code={INITIALIZE_SNIPPET} />
              </div>
              <div>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span className="font-mono rounded-md border border-sky-400/30 bg-sky-400/10 px-2 py-1 text-[11px] font-semibold tracking-wider text-sky-200">
                    STEP 02
                  </span>
                  <span className="font-body text-base text-hero-muted">Call a tool</span>
                </div>
                <CodeBlock label="tools/call" language="http" code={TOOL_CALL_SNIPPET} />
              </div>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:gap-14">
              <div>
                <h3 className="font-heading text-xl text-hero-foreground">Or skip the wire format entirely</h3>
                <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                  Any MCP-compatible client can connect with a config block and a header. Fields shown throughout this page
                  are illustrative and abbreviated — treat the live reference at{" "}
                  <a
                    href="/api/docs"
                    className="font-medium text-blue-300 underline decoration-blue-400/40 underline-offset-4 transition-colors hover:text-blue-200"
                  >
                    /api/docs
                  </a>{" "}
                  as the authoritative schema for the version you are running.
                </p>
              </div>
              <CodeBlock label="Client configuration" language="json" code={CLIENT_CONFIG_SNIPPET} />
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* 6. Errors & rate limits                                     */}
        {/* ---------------------------------------------------------- */}
        <section className="relative border-t border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Errors &amp; rate limits
              </p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Failures that tell you what went wrong
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                Failures land in one of two places. Transport problems — a bad key, an unknown session, too many requests —
                come back as an HTTP status with a readable{" "}
                <code className="font-mono rounded bg-slate-950/60 px-1.5 py-0.5 text-[13px] text-hero-foreground">error</code>{" "}
                string. Problems inside a tool come back as a normal tool result flagged{" "}
                <code className="font-mono rounded bg-slate-950/60 px-1.5 py-0.5 text-[13px] text-hero-foreground">isError</code>
                , with a category prefix, so the calling client can read and react to it.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-14">
              <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
                <ul className="divide-y divide-white/10">
                  {STATUS_CODES.map((row) => (
                    <li key={row.code} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start sm:gap-5 sm:px-6">
                      <div className="flex shrink-0 items-baseline gap-2 sm:w-[124px]">
                        <code className="font-mono text-base font-semibold text-hero-foreground">{row.code}</code>
                        <span className="font-body text-sm text-hero-muted">{row.label}</span>
                      </div>
                      <p className="font-body text-base leading-relaxed text-hero-muted">{row.body}</p>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-6">
                <CodeBlock label="An auth failure, at each layer" language="http" code={ERROR_SNIPPET} />

                <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <div className="flex items-center gap-3">
                    <Timer className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    <h3 className="font-heading text-lg text-hero-foreground">Rate limits</h3>
                  </div>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                    Rate limiting is per API key, not per account, so one noisy integration cannot starve the others. Each
                    key has its own request budget and window — new keys start at 100 requests per 60 seconds and the limit
                    is adjustable per key.
                  </p>
                  <ul className="mt-5 space-y-3">
                    {[
                      "Exceeding the budget returns 429 with the limit and window named in the error string.",
                      "The window is fixed, not sliding — counters reset on the boundary rather than rolling.",
                      "Back off and retry on 429 and 5xx; treat 4xx other than 429 as a bug to fix, not to retry.",
                    ].map((line) => (
                      <li key={line} className="flex gap-3">
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                        <span className="font-body text-base leading-relaxed text-hero-muted">{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex gap-3 rounded-2xl border border-amber-400/20 bg-amber-400/[0.05] p-5">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
                  <p className="font-body text-base leading-relaxed text-hero-muted">
                    Some tools do real-world things that cost money or ring a real phone — buying a number, executing a
                    campaign, placing a test call. Those are marked above. Guard them behind a key that only your backend
                    holds.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* 7. Getting started — numbered steps                         */}
        {/* ---------------------------------------------------------- */}
        <section className="relative border-t border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">First request</p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                From zero to a live call in four steps
              </h2>
            </div>

            <ol className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  icon: KeyRound,
                  title: "Mint a key",
                  body: "Create an API key in settings and give it only the scopes your integration actually needs.",
                },
                {
                  icon: Puzzle,
                  title: "Connect a client",
                  body: "Point any MCP-compatible client at /mcp on your domain with the key as a Bearer header.",
                },
                {
                  icon: Bot,
                  title: "Create an agent",
                  body: "Call create_agent with a prompt, voice and language — or reuse an agent you already built in the dashboard.",
                },
                {
                  icon: Webhook,
                  title: "Listen for events",
                  body: "Subscribe a webhook so completed calls, transcripts and outcomes land in your own systems.",
                },
              ].map((step, index) => {
                const Icon = step.icon;
                return (
                  <li key={step.title} className="relative rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                        <Icon className="h-[18px] w-[18px] text-brand-teal" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-sm text-hero-muted">0{index + 1}</span>
                    </div>
                    <h3 className="font-heading mt-4 text-lg text-hero-foreground">{step.title}</h3>
                    <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{step.body}</p>
                  </li>
                );
              })}
            </ol>

            <div className="mt-10 flex flex-col gap-4 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <FileText className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                <p className="font-body text-base leading-relaxed text-hero-muted">
                  Prefer prose to a schema dump? The written guides cover agents, flows, telephony, the knowledge base and
                  webhooks end to end.
                </p>
              </div>
              <Button asChild variant="hero-outline" size="lg" data-testid="link-api-reference-docs">
                <Link href="/docs">
                  Read the docs
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* 8. CTA                                                      */}
        {/* ---------------------------------------------------------- */}
        <section className="relative border-t border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-8 text-center sm:p-12">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-blue-500/10">
                <Code className="h-5 w-5 text-brand-teal" aria-hidden="true" />
              </span>
              <h2 className="font-heading mt-6 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Build against it today
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base leading-relaxed text-hero-muted">
                Create an account, mint a key, and make your first request in minutes. If you need help mapping the API
                onto an existing stack — or you want to talk through volume, SIP trunks or self-hosting — our team is happy
                to get on a call.
              </p>

              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="cta-api-reference-register">
                  <Link href="/register">
                    Get your API key
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="cta-api-reference-contact-sales">
                  <Link href="/contact-sales">Talk to sales</Link>
                </Button>
              </div>

              <p className="font-body mt-6 text-sm text-hero-muted">
                Already running Paicall?{" "}
                <a
                  href="/api/docs"
                  className="font-medium text-blue-300 underline decoration-blue-400/40 underline-offset-4 transition-colors hover:text-blue-200"
                  data-testid="link-api-docs-footer"
                >
                  Open the live API reference
                </a>{" "}
                on your own instance.
              </p>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
