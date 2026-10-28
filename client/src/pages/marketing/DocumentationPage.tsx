import { Link } from "wouter";
import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  BookOpen,
  Code,
  Coins,
  CreditCard,
  Database,
  Globe,
  Headphones,
  HelpCircle,
  Key,
  Mail,
  Megaphone,
  MessageSquare,
  Phone,
  PhoneCall,
  PlayCircle,
  Radio,
  Rocket,
  Send,
  Server,
  Share2,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Webhook,
  Workflow,
  type LucideIcon,
} from "lucide-react";

type DocItem = {
  icon: LucideIcon;
  title: string;
  description: string;
  /** Only set when a real in-app or public route exists. Otherwise the card renders as plain text. */
  href?: string;
};

const CARD_BASE = "rounded-2xl border border-white/10 bg-slate-900/40 p-6";

function DocCard({ item }: { item: DocItem }) {
  const Icon = item.icon;

  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-brand-teal">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        {item.href ? (
          <ArrowUpRight
            className="h-4 w-4 shrink-0 text-hero-muted transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-teal"
            aria-hidden="true"
          />
        ) : null}
      </div>
      <h3 className="font-heading mt-5 text-base text-hero-foreground sm:text-lg">{item.title}</h3>
      <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.description}</p>
      {!item.href ? (
        <p className="font-body mt-4 text-xs uppercase tracking-[0.16em] text-hero-muted/70">Reference</p>
      ) : null}
    </>
  );

  if (item.href) {
    return (
      <Link
        href={item.href}
        className={`group block h-full ${CARD_BASE} transition-colors duration-200 hover:border-blue-400/40 hover:bg-slate-900/70`}
      >
        {body}
      </Link>
    );
  }

  return <div className={`h-full ${CARD_BASE}`}>{body}</div>;
}

function SectionHeading({
  eyebrow,
  title,
  blurb,
}: {
  eyebrow: string;
  title: string;
  blurb: string;
}) {
  return (
    <div className="max-w-3xl">
      <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">{eyebrow}</p>
      <h2 className="font-heading mt-3 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">{title}</h2>
      <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">{blurb}</p>
    </div>
  );
}

const QUICK_LINKS: { label: string; href: string }[] = [
  { label: "Getting started", href: "#getting-started" },
  { label: "Core concepts", href: "#core-concepts" },
  { label: "Telephony", href: "#telephony" },
  { label: "Channels", href: "#channels" },
  { label: "Developers", href: "#developers" },
  { label: "Billing", href: "#billing" },
];

const CORE_CONCEPTS: DocItem[] = [
  {
    icon: Bot,
    title: "Agents",
    description:
      "An agent is the voice, prompt, language and toolset that handles a conversation. Choose ElevenLabs Conversational AI or the OpenAI Realtime API as the engine behind it.",
    href: "/app/agents",
  },
  {
    icon: Workflow,
    title: "Flows & guardrails",
    description:
      "Build the conversation visually with drag-and-drop nodes. Branch on what the caller says, gate sensitive steps, and keep the agent inside the boundaries you set.",
    href: "/app/flows",
  },
  {
    icon: Database,
    title: "Knowledge base & RAG",
    description:
      "Add a page URL, upload a document or paste text. Content is indexed for retrieval, so the agent answers from your source of truth instead of improvising.",
    href: "/app/knowledge-base",
  },
  {
    icon: Megaphone,
    title: "Campaigns & contacts",
    description:
      "Load a contact list and run outbound calls against it. Inbound agents attach to a phone number, and a single number can serve both directions.",
    href: "/app/campaigns",
  },
  {
    icon: Sparkles,
    title: "Voices & languages",
    description:
      "Pick a voice per agent and run conversations across 30+ languages and accents, so the same workflow can serve callers in the language they prefer.",
    href: "/app/voices",
  },
  {
    icon: Coins,
    title: "Credits",
    description:
      "Usage is metered in credits. One credit covers 60 seconds of call time, rounded up, so a short call still consumes a full credit.",
    href: "/app/billing",
  },
];

const TELEPHONY_ROWS: {
  icon: LucideIcon;
  name: string;
  how: string;
  bestFor: string;
  href?: string;
}[] = [
  {
    icon: Phone,
    name: "Twilio",
    how: "Provision numbers and route inbound and outbound voice through Twilio from inside the platform.",
    bestFor: "The fastest path to a working number when you have no carrier setup yet.",
    href: "/app/phone-numbers",
  },
  {
    icon: ShieldCheck,
    name: "Bring your own Twilio",
    how: "Connect your own Twilio account with your credentials and import the numbers you already own.",
    bestFor: "Teams already on Twilio who want to keep their numbers, contracts and carrier pricing.",
    href: "/app/phone-numbers",
  },
  {
    icon: Radio,
    name: "Plivo",
    how: "Use Plivo as the telephony provider for calls in and out, as an alternative carrier path.",
    bestFor: "Accounts standardised on Plivo or looking for a second carrier option.",
    href: "/app/phone-numbers",
  },
  {
    icon: Share2,
    name: "SIP trunks",
    how: "Terminate calls over a SIP trunk so agents sit alongside the phone system you already run.",
    bestFor: "Existing PBX or contact-centre estates that cannot move numbers to a new carrier.",
    href: "/app/incoming-connections",
  },
];

const CHANNEL_SIDE: DocItem[] = [
  {
    icon: Globe,
    title: "Website voice widget",
    description:
      "Drop an embeddable widget on your site so a visitor can talk to the agent from the browser microphone, with no phone call involved.",
    href: "/app/tools/widgets",
  },
  {
    icon: MessageSquare,
    title: "SMS",
    description: "Handle text conversations through the same agent configuration that powers voice.",
    href: "/app/conversations",
  },
  {
    icon: Send,
    title: "WhatsApp",
    description: "Continue a conversation on WhatsApp, including messages sent by an agent mid-call as a tool call.",
    href: "/app/conversations",
  },
  {
    icon: Mail,
    title: "Email",
    description: "Send follow-ups and confirmations by email, triggered from a flow or from a live conversation.",
    href: "/app/conversations",
  },
];

const DEVELOPER_ITEMS: DocItem[] = [
  {
    icon: Code,
    title: "REST API",
    description:
      "Create and manage agents, calls, contacts and campaigns programmatically. Full endpoint reference lives on the API page.",
    href: "/api-reference",
  },
  {
    icon: Webhook,
    title: "Webhooks",
    description:
      "Receive call events, transcripts and results at your own endpoint so your systems react as conversations finish.",
    href: "/app/flows/webhooks",
  },
  {
    icon: Server,
    title: "MCP server",
    description:
      "Expose the platform to MCP-compatible AI clients and let them work with your agents and data through the Model Context Protocol.",
    href: "/app/developers",
  },
  {
    icon: Key,
    title: "API keys & developer settings",
    description: "Issue and rotate credentials, then wire them into your own services from the developers area.",
    href: "/app/developers",
  },
];

export default function DocumentationPage() {
  return (
    <MarketingPageShell
      title="Documentation — Paicall AI Voice Agent Platform"
      description="The Paicall docs hub: get started, learn the core concepts, connect Twilio, Plivo or SIP, ship voice, SMS, WhatsApp and email channels, and build on the REST API."
      keywords={[
        "Paicall documentation",
        "AI voice agent docs",
        "voice agent API",
        "Twilio voice agent setup",
        "conversational AI docs",
        "MCP server voice agent",
      ]}
    >
      <div data-testid="page-documentation">
        <MarketingPageHero
          eyebrow="Documentation"
          title="Everything you need to ship a voice agent"
          subtitle="Start with a five-minute setup, then go deeper into flows, telephony, channels and the API. Pick a section below — no search box required."
        />

        {/* ── Quick jump ─────────────────────────────────────────────── */}
        <section className="relative bg-transparent px-5 pt-10 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <nav aria-label="Documentation sections" className="flex flex-wrap justify-center gap-2 sm:gap-3">
              {QUICK_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="font-body rounded-full border border-white/10 bg-slate-900/40 px-4 py-2 text-base text-hero-muted transition-colors duration-200 hover:border-blue-400/40 hover:text-hero-foreground"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <p className="font-body mx-auto mt-6 max-w-2xl text-center text-base text-hero-muted">
              Each card opens the screen in the product where that feature lives, so you can read the explanation and
              then go straight to the setting it describes. Longer deep-dive articles are still being written.
            </p>
          </div>
        </section>

        {/* ── Getting started ────────────────────────────────────────── */}
        <section id="getting-started" className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-5">
              <SectionHeading
                eyebrow="Getting started"
                title="From empty account to a live call"
                blurb="Four steps. You can complete all of them in the browser, and you can hear the agent before a single real caller does."
              />
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-docs-start-building">
                  <Link href="/register">
                    Create a free account
                    <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-docs-view-pricing">
                  <Link href="/pricing">See plans</Link>
                </Button>
              </div>
            </div>

            <div className="lg:col-span-7">
              <ol className="relative flex flex-col gap-6 border-l border-white/10 pl-6 sm:pl-8">
                {[
                  {
                    icon: UserPlus,
                    title: "Create your account",
                    body: "Sign up on the free plan. You get credits to experiment with before you commit to anything.",
                    href: "/register",
                    cta: "Sign up",
                  },
                  {
                    icon: Bot,
                    title: "Build your first agent",
                    body: "Give it a prompt, a voice and a language, and choose the engine: ElevenLabs Conversational AI or the OpenAI Realtime API.",
                    href: "/app/agents",
                    cta: "Open agents",
                  },
                  {
                    icon: PhoneCall,
                    title: "Connect a phone number",
                    body: "Provision a number through Twilio or Plivo, import numbers from your own Twilio account, or point a SIP trunk at the agent.",
                    href: "/app/phone-numbers",
                    cta: "Open phone numbers",
                  },
                  {
                    icon: PlayCircle,
                    title: "Test in Voice Playground",
                    body: "Talk to the agent live from your browser and hear exactly how it handles the conversation. Open any agent, then launch its Voice Playground.",
                  },
                ].map((step, index) => {
                  const StepIcon = step.icon;
                  return (
                    <li key={step.title} className="relative">
                      <span
                        className="absolute -left-[calc(1.5rem+1px)] top-1 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full border border-white/10 bg-slate-950 text-[11px] font-semibold text-brand-teal sm:-left-[calc(2rem+1px)]"
                        aria-hidden="true"
                      >
                        {index + 1}
                      </span>
                      <div className={CARD_BASE}>
                        <div className="flex items-center gap-3">
                          <StepIcon className="h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                          <h3 className="font-heading text-base text-hero-foreground sm:text-lg">{step.title}</h3>
                        </div>
                        <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{step.body}</p>
                        {step.href ? (
                          <Link
                            href={step.href}
                            className="font-body mt-4 inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                          >
                            {step.cta}
                            <ArrowRight className="h-4 w-4" aria-hidden="true" />
                          </Link>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </section>

        {/* ── Core concepts ──────────────────────────────────────────── */}
        <section id="core-concepts" className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <SectionHeading
              eyebrow="Core concepts"
              title="The six ideas the rest of the product is built on"
              blurb="Learn these and everything else — campaigns, analytics, the widget, the API — is a variation on them."
            />
            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {CORE_CONCEPTS.map((item) => (
                <DocCard key={item.title} item={item} />
              ))}
            </div>
          </div>
        </section>

        {/* ── Telephony ──────────────────────────────────────────────── */}
        <section id="telephony" className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <SectionHeading
              eyebrow="Telephony"
              title="Four ways to put an agent on a real phone line"
              blurb="Numbers can serve inbound, outbound or both. Choose the path that matches the carrier setup you already have."
            />

            <div className="mt-12 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <div className="hidden grid-cols-12 gap-6 border-b border-white/10 px-6 py-4 lg:grid">
                <p className="font-body col-span-3 text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                  Option
                </p>
                <p className="font-body col-span-5 text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                  How it works
                </p>
                <p className="font-body col-span-4 text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                  Best for
                </p>
              </div>

              {TELEPHONY_ROWS.map((row, index) => {
                const RowIcon = row.icon;
                return (
                  <div
                    key={row.name}
                    className={`grid grid-cols-1 gap-4 px-6 py-6 lg:grid-cols-12 lg:gap-6 ${
                      index > 0 ? "border-t border-white/10" : ""
                    }`}
                  >
                    <div className="flex items-center gap-3 lg:col-span-3">
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-brand-teal">
                        <RowIcon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <h3 className="font-heading text-base text-hero-foreground">{row.name}</h3>
                    </div>
                    <p className="font-body text-base leading-relaxed text-hero-muted lg:col-span-5">{row.how}</p>
                    <div className="lg:col-span-4">
                      <p className="font-body text-base leading-relaxed text-hero-muted">{row.bestFor}</p>
                      {row.href ? (
                        <Link
                          href={row.href}
                          className="font-body mt-3 inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                        >
                          Set it up
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── Channels ───────────────────────────────────────────────── */}
        <section id="channels" className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <SectionHeading
              eyebrow="Channels"
              title="One agent, every way your customers reach you"
              blurb="Voice is the centre of gravity. The same agent, knowledge base and tools carry over to the other channels."
            />

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8 lg:col-span-5">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-brand-teal">
                  <Headphones className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="font-heading mt-5 text-xl text-hero-foreground sm:text-2xl">Voice</h3>
                <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                  Agents answer inbound calls and place outbound ones on real phone lines. Mid-call they can call
                  functions in real time — book an appointment, transfer to a human, update the CRM, or send a follow-up
                  message — instead of just reading a script.
                </p>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  Every call can be recorded and transcribed, and the results land in analytics and your CRM.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Link
                    href="/app/calls"
                    className="font-body inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                  >
                    Calls &amp; transcripts
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    href="/app/tools"
                    className="font-body inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                  >
                    Tools &amp; functions
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:col-span-7">
                {CHANNEL_SIDE.map((item) => (
                  <DocCard key={item.title} item={item} />
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ── Developers ─────────────────────────────────────────────── */}
        <section id="developers" className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
              <div className="lg:col-span-5">
                <SectionHeading
                  eyebrow="Developers"
                  title="Drive the platform from your own stack"
                  blurb="Everything you can do in the dashboard has a programmatic path: a REST API for control, webhooks for events, and an MCP server so AI clients can work with your agents directly."
                />
                <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                  <Button asChild variant="hero" size="xl" data-testid="button-docs-api-reference">
                    <Link href="/api-reference">
                      Open the API reference
                      <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:col-span-7">
                {DEVELOPER_ITEMS.map((item) => (
                  <DocCard key={item.title} item={item} />
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ── Billing ────────────────────────────────────────────────── */}
        <section id="billing" className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <SectionHeading
              eyebrow="Billing"
              title="How credits work"
              blurb="Billing is credit-based, and the arithmetic is deliberately simple enough to do in your head."
            />

            <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-3">
              <div className={CARD_BASE}>
                <Coins className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <p className="font-heading mt-4 text-lg text-hero-foreground">1 credit = 60 seconds</p>
                <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                  Call time is metered per minute and rounded up, so a 20-second call still spends one credit.
                </p>
              </div>
              <div className={CARD_BASE}>
                <CreditCard className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <p className="font-heading mt-4 text-lg text-hero-foreground">Free and Pro plans</p>
                <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                  Start free to build and test. Move to Pro when you need more capacity. Current allowances are listed on
                  the pricing page.
                </p>
              </div>
              <div className={CARD_BASE}>
                <BookOpen className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <p className="font-heading mt-4 text-lg text-hero-foreground">Your usage history</p>
                <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                  Balance, plan and past transactions all live in the billing area of your account.
                </p>
              </div>
            </div>

            <div className="mt-8 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
              <p className="font-body text-base leading-relaxed text-hero-muted">
                Testing in Voice Playground and calls placed by campaigns draw on the same credit balance, so a dry run
                is billed the same way a customer call is. If you bring your own Twilio account, carrier charges are
                settled with Twilio directly and are separate from your credits here.
              </p>
              <div className="mt-5 flex flex-wrap gap-x-6 gap-y-3">
                <Link
                  href="/pricing"
                  className="font-body inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                >
                  Plans &amp; pricing
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/app/billing"
                  className="font-body inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                >
                  Billing in your account
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/app/transaction-history"
                  className="font-body inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                >
                  Transaction history
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── Can't find it ──────────────────────────────────────────── */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="lg:col-span-1">
                <SectionHeading
                  eyebrow="Support"
                  title="Can't find what you need?"
                  blurb="These docs are being expanded as the product grows. If a topic isn't covered yet, ask us — the answer usually exists, it just hasn't been written up."
                />
              </div>
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:col-span-2">
                <div className={CARD_BASE}>
                  <HelpCircle className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading mt-4 text-base text-hero-foreground sm:text-lg">Ask a human</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                    Send us the question and we'll answer it directly — and, if it's a gap worth filling, add it to this
                    hub.
                  </p>
                  <Button asChild variant="hero-outline" className="mt-5 rounded-full" data-testid="button-docs-ask-support">
                    <Link href="/contact-sales">Contact us</Link>
                  </Button>
                </div>
                <div className={CARD_BASE}>
                  <Rocket className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading mt-4 text-base text-hero-foreground sm:text-lg">Learn by building</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                    The fastest way through the docs is a live agent in front of you. Create one, then read the section
                    you're stuck on.
                  </p>
                  <Button asChild variant="hero-outline" className="mt-5 rounded-full" data-testid="button-docs-explore-product">
                    <Link href="/product">Explore the product</Link>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Final CTA ──────────────────────────────────────────────── */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 px-6 py-12 text-center sm:px-10 sm:py-16">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Start here</p>
              <h2 className="font-heading mx-auto mt-3 max-w-2xl text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Reading about it is slower than trying it
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base leading-relaxed text-hero-muted sm:text-lg">
                Create a free account, build an agent, and hear it answer in the Voice Playground before you connect a
                single phone number.
              </p>
              <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-docs-cta-register">
                  <Link href="/register">
                    Get started free
                    <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-docs-cta-contact-sales">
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
