import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  Bot,
  Calendar,
  Check,
  Code,
  CreditCard,
  Database,
  Globe,
  KeyRound,
  MessageSquare,
  Mic,
  Phone,
  Puzzle,
  RefreshCw,
  Server,
  Users,
  Webhook,
  Workflow,
} from "lucide-react";

type Category = {
  icon: typeof Phone;
  name: string;
  summary: string;
  items: string[];
  note: string;
};

const CATEGORIES: Category[] = [
  {
    icon: Phone,
    name: "Telephony",
    summary:
      "Carry real inbound and outbound calls over the carrier you prefer — including one you already pay for.",
    items: ["Twilio", "Plivo", "SIP trunks", "Bring your own Twilio", "Import numbers you already own"],
    note: "A single number can serve both inbound and outbound agents.",
  },
  {
    icon: Bot,
    name: "Voice & AI engines",
    summary:
      "Pick the conversational engine that fits the agent. Swap engines per agent instead of rebuilding the whole thing.",
    items: ["ElevenLabs Conversational AI", "OpenAI Realtime API", "30+ languages and accents"],
    note: "Try any configuration live in the Voice Playground before it takes a real call.",
  },
  {
    icon: MessageSquare,
    name: "Messaging & channels",
    summary:
      "The same agent and the same knowledge base, reachable on more than the phone line.",
    items: ["WhatsApp (via Meta)", "Email over SMTP", "SMS", "Live chat", "Embeddable website voice widget"],
    note: "The website widget runs on the visitor's browser mic — no download, no dial-in.",
  },
  {
    icon: CreditCard,
    name: "Payments & billing",
    summary:
      "Buy call credits and manage your plan through a gateway that actually works in your region.",
    items: ["Stripe", "PayPal", "Razorpay", "Paystack", "MercadoPago"],
    note: "Billing is credit-based: 1 credit = 60 seconds of call time, rounded up.",
  },
  {
    icon: Webhook,
    name: "Automation & developer",
    summary:
      "Open interfaces first. Anything the dashboard can do, something else on your side can trigger or read.",
    items: ["Webhooks", "REST API", "MCP server", "Zapier-style automations (via webhooks)"],
    note: "Webhooks are the escape hatch for any tool we do not support natively.",
  },
  {
    icon: Database,
    name: "CRM & call data",
    summary:
      "Keep contacts, outcomes and recordings where your team already works — or use the CRM that ships with the platform.",
    items: ["Built-in CRM", "Webhook export to external CRMs", "Call recordings", "Transcripts", "Analytics"],
    note: "Agents can also write back to a CRM mid-call through function calling.",
  },
];

const CONNECTION_FACTS = [
  {
    icon: Puzzle,
    title: "Bring your own accounts",
    body: "Connect the Twilio account you already run and import the numbers you already own. Your carrier relationship stays yours.",
  },
  {
    icon: RefreshCw,
    title: "One number, both directions",
    body: "The same phone number can answer inbound calls and place outbound campaign calls — no second line to provision.",
  },
  {
    icon: Mic,
    title: "Test before you go live",
    body: "The Voice Playground runs a real conversation from your browser, so you hear the integration work before a customer does.",
  },
  {
    icon: Activity,
    title: "Everything leaves a trail",
    body: "Recordings, transcripts and analytics are recorded for each call, and can be pushed onward over webhooks.",
  },
];

const TOOL_STEPS = [
  {
    step: "01",
    title: "The caller asks for something real",
    body: "\"Can you move my appointment to Thursday morning?\" The agent hears it mid-sentence — there is no menu, no hold, no hand-off queue.",
  },
  {
    step: "02",
    title: "The agent picks a tool",
    body: "Function calling fires while the conversation is still open. Which tools an agent may reach, and when, is set in the drag-and-drop flow builder with guardrails.",
  },
  {
    step: "03",
    title: "Your system answers",
    body: "The call reaches your endpoint over a webhook or the REST API. Your calendar, CRM or internal service responds with whatever it knows.",
  },
  {
    step: "04",
    title: "The agent speaks the result",
    body: "The answer is read back in the caller's language, and the outcome lands on the call record with its transcript.",
  },
];

const TOOL_EXAMPLES = [
  { icon: Calendar, label: "Book an appointment" },
  { icon: Users, label: "Transfer to a human" },
  { icon: Database, label: "Update the CRM" },
  { icon: MessageSquare, label: "Send an email or WhatsApp message" },
];

const TELEPHONY_PATHS = [
  {
    icon: Phone,
    name: "Managed numbers",
    tagline: "Fastest way to a working number",
    body: "Provision a number inside the platform and point an agent at it. Telephony runs over Twilio or Plivo underneath, so you get carrier-grade routing without a separate carrier setup.",
    points: ["No carrier account to configure", "Inbound and outbound on the same number", "Good for a first agent or a pilot"],
  },
  {
    icon: KeyRound,
    name: "Bring your own Twilio",
    tagline: "Keep the account you already run",
    body: "Connect your existing Twilio credentials and import the numbers already sitting in your account. Your telephony spend, compliance paperwork and number inventory stay where they are.",
    points: ["Import numbers you already own", "Keep your existing carrier billing", "Useful when numbers are already published on your site or ads"],
  },
  {
    icon: Server,
    name: "SIP trunk",
    tagline: "Fit into telecom you already have",
    body: "Point an existing SIP trunk at your agents when you already hold carrier contracts, run a PBX, or need calls to stay inside an established voice route.",
    points: ["Works alongside existing voice infrastructure", "Suits contact centres with carrier agreements", "Agents behave the same on top of it"],
  },
];

const OPEN_INTERFACES = [
  {
    icon: Webhook,
    name: "Webhooks",
    body: "Push call events, transcripts and outcomes to any endpoint that accepts an HTTP request — including the automation builders your team already uses.",
  },
  {
    icon: Code,
    name: "REST API",
    body: "Create agents, launch outbound campaigns over contact lists, and read calls, contacts and analytics programmatically.",
  },
  {
    icon: Workflow,
    name: "MCP server",
    body: "Expose the platform to AI assistants and agent frameworks over the Model Context Protocol, so another system can drive it directly.",
  },
];

export default function IntegrationsPage() {
  return (
    <MarketingPageShell
      title="Integrations — Telephony, Voice AI, Messaging & Automation | Atlas AI"
      description="Connect Atlas AI to Twilio, Plivo and SIP trunks, ElevenLabs and OpenAI Realtime, WhatsApp and email, Stripe and more — plus webhooks, a REST API and an MCP server."
      keywords={[
        "voice AI integrations",
        "Twilio voice agent",
        "Plivo integration",
        "SIP trunk AI agent",
        "ElevenLabs conversational AI",
        "OpenAI Realtime API",
        "WhatsApp voice agent",
        "webhooks REST API MCP",
      ]}
    >
      <div data-testid="page-integrations">
        <MarketingPageHero
          eyebrow="Integrations"
          title="Plug your voice agents into the stack you already run"
          subtitle="Atlas AI connects to the carriers, voice engines, channels and payment providers most teams already have — and leaves webhooks, a REST API and an MCP server open for everything else."
        />

        {/* How it fits together — two-column split with a facts panel */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto grid max-w-[1320px] grid-cols-1 items-start gap-10 lg:grid-cols-2 lg:gap-16">
            <div>
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                How it fits together
              </p>
              <h2 className="font-heading mt-4 text-balance text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Your accounts, your numbers, your data
              </h2>
              <p className="font-body mt-5 text-base leading-relaxed text-hero-muted">
                An AI voice agent is only as useful as the things it can reach. Atlas AI is built so the agent sits
                in the middle of your existing setup rather than replacing it: calls ride your carrier, answers come
                from your knowledge base, and every outcome can be pushed back to the systems your team already opens
                each morning.
              </p>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                Most connections are a matter of pasting credentials for an account you control. Where there is no
                native connector, the same events and actions are available over webhooks and the REST API, so nothing
                is locked behind a list we happen to have finished.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button variant="hero" className="rounded-full" asChild>
                  <Link href="/register" data-testid="button-integrations-hero-start">
                    Start free
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Link>
                </Button>
                <Button variant="hero-outline" className="rounded-full" asChild>
                  <Link href="/contact-sales" data-testid="button-integrations-hero-sales">
                    Ask about your stack
                  </Link>
                </Button>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-2 sm:p-3">
              <ul className="divide-y divide-white/10">
                {CONNECTION_FACTS.map((fact) => {
                  const Icon = fact.icon;
                  return (
                    <li key={fact.title} className="flex gap-4 p-4 sm:p-5">
                      <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                        <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="font-heading text-base text-hero-foreground">{fact.title}</p>
                        <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{fact.body}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </section>

        {/* Category grid */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                What connects today
              </p>
              <h2 className="font-heading mt-4 text-balance text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Six categories, one agent
              </h2>
              <p className="font-body mt-5 text-base leading-relaxed text-hero-muted">
                Everything below is supported in the product today. Nothing here requires you to move a system you
                already depend on.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {CATEGORIES.map((category) => {
                const Icon = category.icon;
                return (
                  <div
                    key={category.name}
                    className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                  >
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                      <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </span>
                    <h3 className="font-heading mt-5 text-lg text-hero-foreground">{category.name}</h3>
                    <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{category.summary}</p>

                    <ul className="mt-5 flex flex-wrap gap-2">
                      {category.items.map((item) => (
                        <li
                          key={item}
                          className="font-body rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-base text-hero-foreground"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>

                    <p className="font-body mt-auto pt-5 text-base leading-relaxed text-hero-muted">
                      <span className="mr-2 inline-flex align-middle">
                        <Check className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                      </span>
                      {category.note}
                    </p>
                  </div>
                );
              })}
            </div>

            <p className="font-body mt-8 max-w-3xl text-base leading-relaxed text-hero-muted">
              Product and service names above belong to their respective owners. They are listed to describe what
              Atlas AI connects to — not to claim a partnership, endorsement or affiliation.
            </p>
          </div>
        </section>

        {/* Numbered steps — mid-call tool calling */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Integrations at call time
              </p>
              <h2 className="font-heading mt-4 text-balance text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                An integration that only runs after the call is a report, not an answer
              </h2>
              <p className="font-body mt-5 text-base leading-relaxed text-hero-muted">
                Atlas AI agents call your tools in real time, while the caller is still on the line. That is the
                difference between "someone will get back to you" and a booked slot before hanging up.
              </p>
            </div>

            <ol className="mt-12 grid grid-cols-1 gap-x-8 gap-y-10 md:grid-cols-2 lg:grid-cols-4">
              {TOOL_STEPS.map((item) => (
                <li key={item.step} className="relative border-t border-white/10 pt-6">
                  <span className="font-heading text-3xl text-brand-teal">{item.step}</span>
                  <h3 className="font-heading mt-3 text-lg leading-snug text-hero-foreground">{item.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </li>
              ))}
            </ol>

            <div className="mt-14 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <p className="font-heading text-base text-hero-foreground">Things an agent can do mid-call</p>
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {TOOL_EXAMPLES.map((example) => {
                  const Icon = example.icon;
                  return (
                    <div
                      key={example.label}
                      className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3"
                    >
                      <Icon className="h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base text-hero-foreground">{example.label}</span>
                    </div>
                  );
                })}
              </div>
              <p className="font-body mt-5 text-base leading-relaxed text-hero-muted">
                A dental clinic, for example, might let an agent check the calendar, hold a slot, text the confirmation
                over WhatsApp, and transfer anything unusual to a receptionist — all inside the same call.
              </p>
            </div>
          </div>
        </section>

        {/* Comparison rows — telephony paths */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Telephony paths
              </p>
              <h2 className="font-heading mt-4 text-balance text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Three ways to get a phone line onto an agent
              </h2>
              <p className="font-body mt-5 text-base leading-relaxed text-hero-muted">
                The agent, the flow builder and the knowledge base behave identically whichever route you pick. Choose
                on the basis of what your telecom setup already looks like.
              </p>
            </div>

            <div className="mt-12 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <div className="divide-y divide-white/10">
                {TELEPHONY_PATHS.map((path) => {
                  const Icon = path.icon;
                  return (
                    <div key={path.name} className="grid grid-cols-1 gap-6 p-6 sm:p-8 lg:grid-cols-12 lg:gap-10">
                      <div className="lg:col-span-4">
                        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                          <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                        </span>
                        <h3 className="font-heading mt-4 text-lg text-hero-foreground">{path.name}</h3>
                        <p className="font-body mt-1.5 text-base text-brand-teal">{path.tagline}</p>
                      </div>
                      <div className="lg:col-span-8">
                        <p className="font-body text-base leading-relaxed text-hero-muted">{path.body}</p>
                        <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {path.points.map((point) => (
                            <li key={point} className="flex items-start gap-2.5">
                              <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                              <span className="font-body text-base leading-relaxed text-hero-muted">{point}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Open interfaces + honest empty state */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-16">
              <div className="lg:col-span-5">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Need something else?
                </p>
                <h2 className="font-heading mt-4 text-balance text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                  If it speaks HTTP, it connects
                </h2>
                <p className="font-body mt-5 text-base leading-relaxed text-hero-muted">
                  No connector list is ever complete, so the platform does not depend on one. Every call event, contact
                  record and agent action is reachable through interfaces you can point anywhere — an internal service,
                  a scheduling tool, a warehouse, or an automation builder sitting between them.
                </p>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  In practice that means a missing integration is a configuration task, not a blocker on our roadmap.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Button variant="hero-outline" className="rounded-full" asChild>
                    <Link href="/contact-sales" data-testid="button-integrations-open-sales">
                      Talk through a custom setup
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
                  {OPEN_INTERFACES.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div key={item.name} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                          <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                        </span>
                        <h3 className="font-heading mt-5 text-lg text-hero-foreground">{item.name}</h3>
                        <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-6 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                  <div className="flex flex-wrap items-start gap-4">
                    <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                      <Globe className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-heading text-lg text-hero-foreground">
                        We haven't published a connector marketplace yet
                      </h3>
                      <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                        There is no directory of one-click app installs here, because we would rather list what genuinely
                        exists than pad a page. The categories above are what ships today; everything else runs through
                        webhooks, the REST API or the MCP server. If your stack needs something native, tell us what it is —
                        integration requests are what decide the order we build them in.
                      </p>
                      <div className="mt-6">
                        <Button variant="hero-outline" className="rounded-full" asChild>
                          <Link href="/contact-sales" data-testid="button-integrations-request">
                            Request an integration
                          </Link>
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-4xl">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 px-6 py-12 text-center sm:px-10 sm:py-16">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Get started
              </p>
              <h2 className="font-heading mt-4 text-balance text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Connect a number, wire up a tool, hear it work
              </h2>
              <p className="font-body mx-auto mt-5 max-w-2xl text-base leading-relaxed text-hero-muted">
                Build an agent on the free plan, test it live in the Voice Playground, and connect your own Twilio
                account whenever you are ready to take real calls.
              </p>
              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button variant="hero" size="xl" className="w-full sm:w-auto sm:min-w-[200px]" asChild>
                  <Link href="/register" data-testid="button-integrations-register">
                    Start free
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Link>
                </Button>
                <Button
                  variant="hero-outline"
                  size="xl"
                  className="w-full sm:w-auto sm:min-w-[200px]"
                  asChild
                >
                  <Link href="/contact-sales" data-testid="button-integrations-contact-sales">
                    Talk to sales
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
