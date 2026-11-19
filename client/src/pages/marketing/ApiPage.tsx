import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  Bot,
  BookOpen,
  Calendar,
  Check,
  Code,
  Database,
  FileText,
  Globe,
  KeyRound,
  Lock,
  MessageSquare,
  Phone,
  PlayCircle,
  Radio,
  Rocket,
  Server,
  Shield,
  Sparkles,
  Webhook,
  Zap,
} from "lucide-react";

type CodeBlockProps = {
  label: string;
  language: string;
  code: string;
};

function CodeBlock({ label, language, code }: CodeBlockProps) {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-950/70">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <Code className="h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
          <span className="font-body truncate text-sm font-medium text-hero-foreground">{label}</span>
        </div>
        <span className="font-body shrink-0 rounded-full border border-white/10 px-2.5 py-1 text-[11px] uppercase tracking-wider text-hero-muted">
          {language}
        </span>
      </div>
      <div
        className="overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label={`${label} code sample`}
      >
        <pre className="px-4 py-4 text-[13px] leading-relaxed sm:text-sm">
          <code className="font-mono text-slate-300">{code}</code>
        </pre>
      </div>
    </div>
  );
}

const CREATE_AGENT = `curl -X POST https://<your-domain>/api/agents \\
  -H "Authorization: Bearer $ATLAS_AI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "incoming",
    "name": "Front Desk",
    "systemPrompt": "You answer calls for a dental clinic. Book
      appointments and answer questions about hours and pricing.",
    "elevenLabsVoiceId": "21m00Tcm4TlvDq8ikWAM",
    "language": "en",
    "transferEnabled": true,
    "transferPhoneNumber": "+15555550123"
  }'`;

const CREATE_AGENT_RESPONSE = `{
  "id": "agent_9f2c41",
  "name": "Front Desk",
  "type": "incoming",
  "telephonyProvider": "twilio",
  "createdAt": "2026-03-04T10:12:44.108Z"
}`;

const LAUNCH_CAMPAIGN = `# 1. Create an outbound campaign for an existing agent
curl -X POST https://<your-domain>/api/campaigns \\
  -H "Authorization: Bearer $ATLAS_AI_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "name": "March Follow-ups", "agentId": "agent_9f2c41" }'

# 2. Start dialling the contact list
curl -X POST https://<your-domain>/api/campaigns/camp_77ab30/execute \\
  -H "Authorization: Bearer $ATLAS_AI_API_KEY"`;

const FETCH_CALLS = `curl "https://<your-domain>/api/campaigns/camp_77ab30/calls?page=1&limit=20" \\
  -H "x-api-key: $ATLAS_AI_API_KEY"`;

const FETCH_CALLS_RESPONSE = `{
  "calls": [
    {
      "id": "call_5b71e0",
      "direction": "outbound",
      "status": "completed",
      "duration": 120,
      "fromNumber": "+15555551234",
      "toNumber": "+15555559876",
      "recordingUrl": "https://.../recording.mp3",
      "analysis": {
        "sentiment": "positive",
        "summary": "Caller asked about opening hours and
          booked a check-up.",
        "transcript": [
          { "role": "agent", "text": "Thanks for calling, how can I help?" },
          { "role": "user",  "text": "I'd like to book a check-up." }
        ]
      }
    }
  ]
}`;

const WEBHOOK_PAYLOAD = `POST https://your-app.example.com/hooks/atlas-ai
X-Webhook-Signature: sha256=1f8b3c...

{
  "event": "call.completed",
  "timestamp": "2026-03-04T10:14:52.201Z",
  "data": {
    "call": {
      "id": "call_5b71e0",
      "conversationId": "conv_2ad914",
      "direction": "outbound",
      "status": "completed",
      "duration": 120,
      "fromNumber": "+15555551234",
      "toNumber": "+15555559876",
      "recordingUrl": "https://.../recording.mp3"
    },
    "agent": { "id": "agent_9f2c41", "name": "Front Desk" },
    "analysis": {
      "sentiment": "positive",
      "summary": "Caller booked a check-up for Tuesday."
    }
  }
}`;

const MCP_CONFIG = `{
  "mcpServers": {
    "atlas-ai": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote",
        "https://<your-domain>/mcp",
        "--header",
        "Authorization: Bearer agl_a1b2c3d4_xxxxxxxxxxxxxxxx"
      ]
    }
  }
}`;

const BUILD_CARDS = [
  {
    icon: Bot,
    title: "Provision agents from your own app",
    body:
      "Create, update, version and delete voice agents over REST. Set the system prompt, voice, language, temperature, transfer target and attached knowledge base items at creation time.",
  },
  {
    icon: Phone,
    title: "Launch outbound campaigns",
    body:
      "Create a campaign against an agent, then execute, pause, resume, cancel or retry it programmatically. Poll batch progress as the contact list is dialled.",
  },
  {
    icon: FileText,
    title: "Pull calls, recordings and transcripts",
    body:
      "List calls with pagination and status filters, then fetch a single call for its full transcript, AI summary, sentiment classification and recording URL.",
  },
  {
    icon: Database,
    title: "Sync your knowledge base",
    body:
      "Push text or URL knowledge items so RAG answers track your own source of truth, and re-sync them on your schedule instead of ours.",
  },
  {
    icon: Calendar,
    title: "React to bookings and forms",
    body:
      "Appointment and form events fire as agents book, reschedule or collect structured data mid-call, so your CRM or calendar stays in step.",
  },
  {
    icon: Globe,
    title: "Manage numbers and routing",
    body:
      "List the numbers on your account, search live carrier inventory and buy a number, then bind it to the agent that should answer it.",
  },
];

const AUTH_STEPS = [
  {
    step: "01",
    title: "Create a key in Settings, Developer",
    body:
      "Name the key for the thing that will use it, so you can revoke one integration without breaking the rest.",
  },
  {
    step: "02",
    title: "Grant only the scopes it needs",
    body:
      "Scopes are granted per key. A reporting job that only reads transcripts never needs permission to spend credits or delete an agent.",
  },
  {
    step: "03",
    title: "Copy it once, then store it as a secret",
    body:
      "Keys look like agl_a1b2c3d4_… and are shown exactly once. If a key is lost or leaked, revoke it and issue a new one.",
  },
];

const SCOPES = [
  "agents:read",
  "agents:write",
  "campaigns:read",
  "campaigns:write",
  "calls:read",
  "contacts:read",
  "contacts:write",
  "phone-numbers:read",
  "phone-numbers:write",
  "knowledge:read",
  "knowledge:write",
  "credits:read",
  "flows:read",
  "flows:write",
  "appointments:read",
  "webhooks:read",
  "webhooks:write",
  "forms:read",
  "forms:write",
];

const EVENT_GROUPS = [
  {
    icon: Phone,
    group: "Outbound call lifecycle",
    events: [
      "call.started",
      "call.ringing",
      "call.answered",
      "call.completed",
      "call.failed",
      "call.transferred",
      "call.no_answer",
      "call.busy",
      "call.voicemail",
    ],
  },
  {
    icon: Radio,
    group: "Inbound calls",
    events: ["inbound_call.received", "inbound_call.answered", "inbound_call.completed", "inbound_call.missed"],
  },
  {
    icon: Activity,
    group: "Campaigns",
    events: [
      "campaign.started",
      "campaign.paused",
      "campaign.resumed",
      "campaign.completed",
      "campaign.failed",
      "campaign.cancelled",
    ],
  },
  {
    icon: Zap,
    group: "Flows",
    events: ["flow.started", "flow.completed", "flow.failed"],
  },
  {
    icon: Calendar,
    group: "Appointments",
    events: [
      "appointment.booked",
      "appointment.confirmed",
      "appointment.cancelled",
      "appointment.rescheduled",
      "appointment.completed",
      "appointment.no_show",
    ],
  },
  {
    icon: MessageSquare,
    group: "Forms",
    events: ["form.submitted", "form.lead_created"],
  },
];

const MCP_HIGHLIGHTS = [
  "39 tools covering agents, campaigns, flows, calls, numbers, knowledge base, CRM leads, appointments, webhooks and forms.",
  "Resources for direct read access by URI, plus ready-made prompt templates that run against your real account data.",
  "Destructive actions are annotated, so buying a number, placing a test call or deleting an agent prompts for confirmation first.",
  "Hosted alongside the API at /mcp over Streamable HTTP, authenticated with the same scoped API keys.",
];

export default function ApiPage() {
  return (
    <MarketingPageShell
      title="Developer API for voice agents | REST, webhooks and MCP | Atlas AI"
      description="Build on Atlas AI with a REST API, signed webhooks for the full call lifecycle, and a hosted MCP server. Create agents, launch campaigns and pull transcripts in code."
      keywords={[
        "voice agent API",
        "AI phone call API",
        "REST API voice AI",
        "call transcript API",
        "voice agent webhooks",
        "MCP server",
        "outbound campaign API",
        "developer API",
      ]}
    >
      <div data-testid="api-page">
        <MarketingPageHero
          eyebrow="Developer API"
          title="Every part of the platform, available in code"
          subtitle="A REST API for agents, campaigns and transcripts. Signed webhooks for the whole call lifecycle. And a hosted MCP server, so an AI assistant can operate your account directly."
        />

        {/* Intro CTA + at-a-glance strip */}
        <section className="relative bg-transparent px-5 pt-12 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
              <Button asChild variant="hero" size="xl" data-testid="button-api-hero-register">
                <Link href="/register">
                  Get an API key
                  <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="button-api-hero-reference">
                <Link href="/api-reference">Read the API reference</Link>
              </Button>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { icon: Code, label: "REST + JSON", detail: "Predictable resources over plain HTTP" },
                { icon: KeyRound, label: "Scoped API keys", detail: "Bearer token or x-api-key header" },
                { icon: Webhook, label: "Signed webhooks", detail: "Call, campaign, flow and booking events" },
                { icon: Server, label: "Hosted MCP server", detail: "39 tools for MCP-compatible clients" },
              ].map((item) => (
                <div key={item.label} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <p className="font-heading mt-4 text-base text-hero-foreground">{item.label}</p>
                  <p className="font-body mt-1 text-sm text-hero-muted">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* What you can build */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                What you can build
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                Anything the dashboard does, your code can do too
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                The API is the same surface the product is built on. If you can configure it on screen, you can drive it
                from a script, a backend job, or your own customer-facing UI.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {BUILD_CARDS.map((card) => (
                <div
                  key={card.title}
                  className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                    <card.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{card.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{card.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Code examples */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Code examples
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                From zero to a live agent in three requests
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Illustrative examples with placeholder ids and numbers. Swap in your own domain and key, and check the
                reference for the full field list on each endpoint.
              </p>
            </div>

            <div className="mt-14 space-y-12">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8">
                <div>
                  <div className="mb-4 flex items-center gap-3">
                    <span className="font-mono text-sm text-brand-teal">01</span>
                    <h3 className="font-heading text-lg text-hero-foreground">Create an agent</h3>
                  </div>
                  <CodeBlock label="POST /api/agents" language="curl" code={CREATE_AGENT} />
                </div>
                <div className="lg:pt-11">
                  <CodeBlock label="Response" language="json" code={CREATE_AGENT_RESPONSE} />
                  <p className="font-body mt-4 text-sm text-hero-muted">
                    Creating an agent provisions real infrastructure on the chosen engine and counts against your plan
                    limits, so treat it as a write, not a dry run.
                  </p>
                </div>
              </div>

              <div className="border-t border-white/10 pt-12">
                <div className="mb-4 flex items-center gap-3">
                  <span className="font-mono text-sm text-brand-teal">02</span>
                  <h3 className="font-heading text-lg text-hero-foreground">Launch an outbound campaign</h3>
                </div>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-8">
                  <CodeBlock label="Create, then execute" language="curl" code={LAUNCH_CAMPAIGN} />
                  <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                    <h4 className="font-heading text-base text-hero-foreground">Control it while it runs</h4>
                    <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                      The same campaign accepts pause, resume, cancel and retry calls, and exposes batch progress and
                      per-campaign call history. Wire it to your own scheduler so dialling only happens inside the hours
                      you allow.
                    </p>
                  </div>
                </div>
              </div>

              <div className="border-t border-white/10 pt-12">
                <div className="mb-4 flex items-center gap-3">
                  <span className="font-mono text-sm text-brand-teal">03</span>
                  <h3 className="font-heading text-lg text-hero-foreground">Fetch calls and transcripts</h3>
                </div>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
                  <CodeBlock label="GET campaign calls" language="curl" code={FETCH_CALLS} />
                  <CodeBlock label="Response shape" language="json" code={FETCH_CALLS_RESPONSE} />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Auth */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] lg:gap-16">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Authentication
                </p>
                <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                  Scoped API keys, revocable one at a time
                </h2>
                <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                  Send your key as an <span className="font-mono text-hero-foreground">Authorization: Bearer</span>{" "}
                  header, or as <span className="font-mono text-hero-foreground">x-api-key</span> if that suits your
                  client better. Both work on every authenticated endpoint.
                </p>

                <div className="mt-10 space-y-8">
                  {AUTH_STEPS.map((item) => (
                    <div key={item.step} className="flex gap-5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-slate-900/60">
                        <span className="font-mono text-sm text-brand-teal">{item.step}</span>
                      </div>
                      <div>
                        <h3 className="font-heading text-base text-hero-foreground">{item.title}</h3>
                        <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <Lock className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading text-lg text-hero-foreground">Available scopes</h3>
                </div>
                <p className="font-body mt-3 text-base text-hero-muted">
                  Grant the narrowest set that does the job. Read and write are separate everywhere they matter.
                </p>
                <div className="mt-6 flex flex-wrap gap-2">
                  {SCOPES.map((scope) => (
                    <span
                      key={scope}
                      className="rounded-full border border-white/10 bg-slate-950/60 px-3 py-1.5 font-mono text-xs text-slate-300"
                    >
                      {scope}
                    </span>
                  ))}
                </div>
                <div className="mt-8 flex items-start gap-3 border-t border-white/10 pt-6">
                  <Shield className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                  <p className="font-body text-sm leading-relaxed text-hero-muted">
                    Only the key prefix is stored in readable form. The secret half is hashed, which is why a key can be
                    revoked and replaced but never shown to you a second time.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Webhooks */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Webhooks</p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                Get told what happened, instead of polling for it
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Subscribe an endpoint to the events you care about, optionally scoped to specific campaigns. Every
                delivery is signed with an <span className="font-mono text-hero-foreground">X-Webhook-Signature</span>{" "}
                header derived from a secret generated when you create the subscription.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="space-y-4">
                {EVENT_GROUPS.map((group) => (
                  <div key={group.group} className="rounded-2xl border border-white/10 bg-slate-900/40 p-5">
                    <div className="flex items-center gap-3">
                      <group.icon className="h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <h3 className="font-heading text-base text-hero-foreground">{group.group}</h3>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {group.events.map((event) => (
                        <span
                          key={event}
                          className="rounded-md border border-white/10 bg-slate-950/60 px-2.5 py-1 font-mono text-xs text-slate-300"
                        >
                          {event}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="lg:sticky lg:top-24 lg:self-start">
                <CodeBlock label="Example delivery" language="json" code={WEBHOOK_PAYLOAD} />
                <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-5">
                    <Check className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                    <p className="font-body mt-3 text-sm leading-relaxed text-hero-muted">
                      Verify the signature against your secret before trusting a payload.
                    </p>
                  </div>
                  <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-5">
                    <PlayCircle className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                    <p className="font-body mt-3 text-sm leading-relaxed text-hero-muted">
                      Fire a test delivery from the dashboard to check your handler before going live.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* MCP */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10 lg:p-14">
              <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
                <div>
                  <div className="flex items-center gap-3">
                    <Sparkles className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                      MCP server
                    </p>
                  </div>
                  <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                    Let an AI assistant run your account
                  </h2>
                  <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                    Atlas AI ships a hosted Model Context Protocol server, so MCP-compatible clients can create agents,
                    generate flows, start campaigns and read transcripts in plain English. There is no separate service
                    to deploy, and it authenticates with the same scoped keys as the REST API.
                  </p>

                  <ul className="mt-8 space-y-4">
                    {MCP_HIGHLIGHTS.map((point) => (
                      <li key={point} className="flex gap-3">
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                        <span className="font-body text-base leading-relaxed text-hero-muted">{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <CodeBlock label="Client configuration" language="json" code={MCP_CONFIG} />
                  <p className="font-body mt-4 text-sm leading-relaxed text-hero-muted">
                    Clients that speak Streamable HTTP natively can point straight at the endpoint with a bearer header,
                    no bridge process required.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Docs */}
        <section className="relative bg-transparent px-5 pb-20 sm:px-6 lg:pb-28">
          <div className="mx-auto max-w-[1320px]">
            <h2 className="sr-only">Documentation and API reference</h2>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <Link
                href="/api-reference"
                className="group rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20 sm:p-8"
                data-testid="link-api-reference"
              >
                <Code className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <h3 className="font-heading mt-5 flex items-center gap-2 text-lg text-hero-foreground">
                  API reference
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </h3>
                <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                  Endpoint-by-endpoint detail: parameters, request bodies, response shapes and error codes.
                </p>
              </Link>

              <Link
                href="/docs"
                className="group rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20 sm:p-8"
                data-testid="link-api-docs"
              >
                <BookOpen className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <h3 className="font-heading mt-5 flex items-center gap-2 text-lg text-hero-foreground">
                  Documentation
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </h3>
                <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                  Guides for agents, flows, telephony setup, the knowledge base, webhooks and connecting an MCP client.
                </p>
              </Link>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="relative bg-transparent px-5 pb-20 sm:px-6 lg:pb-28">
          <div className="mx-auto max-w-4xl">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 px-6 py-14 text-center sm:px-10 lg:px-14">
              <Rocket className="mx-auto h-6 w-6 text-brand-teal" aria-hidden="true" />
              <h2 className="font-heading mt-6 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                Start with a key and a curl command
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Create an account, generate a scoped key, and make your first call from the terminal. If you are
                planning something larger, or need to talk through volume, SIP or data handling, our team is happy to go
                deep with your engineers.
              </p>
              <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-api-cta-register">
                  <Link href="/register">
                    Create a free account
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-api-cta-contact-sales">
                  <Link href="/contact-sales">Talk to sales</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
