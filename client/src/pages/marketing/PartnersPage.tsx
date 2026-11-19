import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  Bot,
  Building2,
  Check,
  Code,
  CreditCard,
  Database,
  Globe,
  Headphones,
  MessageSquare,
  Palette,
  Phone,
  Puzzle,
  Send,
  Share2,
  Sparkles,
  Users,
  UsersRound,
  Webhook,
  Workflow,
  Zap,
} from "lucide-react";

const partnerTypes = [
  {
    icon: Building2,
    kicker: "Agencies & resellers",
    title: "Sell and deliver voice agents as part of what you already offer",
    body:
      "You already build marketing, CX or automation for clients. Instead of adding another logo to their stack, you put voice agents in front of them as part of your own offering, and you keep the relationship.",
    heading: "What it would involve",
    points: [
      "Setting up an account per client, with its own agents, numbers and call history",
      "Building the agents, flows and knowledge bases your clients need",
      "Branding the voice widget per client site — name, colours, icon and copy",
      "Owning first-line support for the clients you bring on",
    ],
    fit: "A good fit if you already deliver work for clients and want to operate the platform yourself.",
  },
  {
    icon: Puzzle,
    kicker: "Technology & integration partners",
    title: "Make your product something agents can act on mid-call",
    body:
      "Atlas AI agents call functions while the caller is still on the line — booking, transferring, updating a record, sending a message. If your product is somewhere those actions should land, there is an integration worth building.",
    heading: "What it would involve",
    points: [
      "Building against our REST API, webhooks and MCP server",
      "Exposing the actions an agent should be able to trigger live",
      "Agreeing how call data flows between the two systems",
      "Documenting the integration so mutual users can set it up",
    ],
    fit: "A good fit if you run a CRM, scheduler, helpdesk, telephony or workflow product our users already use.",
  },
  {
    icon: Share2,
    kicker: "Referral partners",
    title: "Make the introduction, let us take it from there",
    body:
      "Some of the best-placed people to spot a voice-agent problem have no interest in operating another platform. Consultants, integrators and advisors can simply point the opportunity our way.",
    heading: "What it would involve",
    points: [
      "Introducing teams whose phone workload fits voice agents",
      "Handing off to our team for the demo and the build",
      "No requirement to run workspaces or support end users",
      "Commercial terms agreed with you directly, in writing",
    ],
    fit: "A good fit if you advise businesses on operations, CX or telephony and want to stay out of delivery.",
  },
];

const partnerAdvantages = [
  {
    icon: Palette,
    title: "Widget branding per site — platform branding per deployment",
    body:
      "The embeddable voice widget carries its own brand name, colours, icon and copy for every site you put it on, so each client's widget can look like theirs. Two limits worth knowing before you price white-label work: the widget always shows a “Powered by” line naming the platform, and the platform name, logo and favicon are a single deployment-wide setting an administrator applies to the whole install — there is no per-partner or per-client version of it today. How far that can go for a reseller arrangement is one of the things to settle in the conversation.",
  },
  {
    icon: Users,
    title: "One account per client, kept separate",
    body:
      "Each client you bring on runs in its own account, with its own agents, numbers, knowledge bases and call history. How those accounts get grouped or billed under a partner is something we would work out with you — we are not going to claim a partner console already exists.",
  },
  {
    icon: Webhook,
    title: "REST API, webhooks and an MCP server",
    body:
      "Create agents, flows and campaigns from your own tooling, subscribe webhooks to call events so outcomes land in the systems you already run, and pull back call records, transcripts, summaries and recordings. Programmatic access ships as a plugin rather than being on in every install, so we would confirm it is switched on for you as part of the partner terms.",
  },
  {
    icon: Phone,
    title: "Bring your own Twilio — you keep telephony control",
    body:
      "Partners can connect their own Twilio account and import numbers they already own, so the carrier relationship and the telephony economics stay with you. Twilio and Plivo are supported, with SIP trunks available as a plan add-on.",
  },
  {
    icon: CreditCard,
    title: "Billing you can actually model",
    body:
      "Atlas AI is credit-based: one credit covers 60 seconds of call time, rounded up. It is simple enough to build your own pricing on top of without guessing at the cost line.",
  },
];

const platformCapabilities = [
  { icon: Bot, label: "Two voice engines: ElevenLabs Conversational AI and the OpenAI Realtime API" },
  { icon: Workflow, label: "Drag-and-drop conversation flow builder with guardrails" },
  { icon: Database, label: "Knowledge base with RAG, built from uploaded documents or a URL" },
  { icon: Zap, label: "Live function calling: book, transfer, update a CRM, send email or WhatsApp" },
  { icon: Phone, label: "Inbound agents on numbers plus outbound campaigns over contact lists" },
  { icon: Headphones, label: "Embeddable website voice widget, browser mic straight to a live agent" },
  { icon: Sparkles, label: "Voice Playground to test an agent live before it takes a real call" },
  { icon: MessageSquare, label: "Voice on the phone and in the browser, plus WhatsApp and email sent from a flow step" },
  { icon: Activity, label: "Call recordings, transcripts, analytics and a built-in CRM" },
  { icon: Globe, label: "30+ languages and accents from the same platform" },
];

const applicationSteps = [
  {
    step: "01",
    icon: Send,
    title: "Tell us what you have in mind",
    body:
      "Send us a note through the sales form. Say which of the three tracks fits, who you work with, and what you would want to build or resell. Detail helps more than polish.",
  },
  {
    step: "02",
    icon: MessageSquare,
    title: "We talk it through properly",
    body:
      "A conversation about the fit in both directions: your clients, the workload you would put on agents, what you need from us technically, and what commercial terms would look like for your model.",
  },
  {
    step: "03",
    icon: Code,
    title: "Build it, test it, then go live",
    body:
      "Get into the product, wire up an agent, and test it live in the Voice Playground from your browser before a single real call is routed. Then bring on your first client account.",
  },
];

const straightAnswers = [
  {
    q: "How many partners do you already have?",
    a: "We are not going to give you a number or fill this page with logos we have not earned. This is an open invitation to build the program, not a report on an established one.",
  },
  {
    q: "Is there a published rate card, margin or tier structure?",
    a: "No — and we would rather say so than publish numbers we have not committed to. Commercial terms are agreed with each partner in writing, and they depend on which track you are in and how much of the delivery you own.",
  },
  {
    q: "Do I need to be a certain size to apply?",
    a: "There is no published volume threshold to clear. A two-person consultancy with the right clients is as interesting to us as a larger agency with a thinner fit.",
  },
  {
    q: "Can I try the product before I commit to anything?",
    a: "Yes. There is a free plan — sign up, build an agent, and test it in the Voice Playground. Nothing about applying requires you to talk to sales first.",
  },
];

export default function PartnersPage() {
  return (
    <MarketingPageShell
      title="Partner Program | Atlas AI Voice Agents"
      description="Atlas AI is opening its partner program to agencies and resellers, technology and integration partners, and referral partners. See what each track involves and apply."
      keywords={[
        "AI voice agent partner program",
        "white label voice AI",
        "voice AI reseller",
        "AI agency partner",
        "voice agent integration partner",
        "referral partner AI",
        "Atlas AI partners",
      ]}
    >
      <div data-testid="page-partners">
        <MarketingPageHero
          eyebrow="Partner program"
          title="Build a voice-agent practice on Atlas AI"
          subtitle="We are opening our partner program to agencies and resellers, technology partners, and people who simply want to make the introduction. This page is the invitation — there is no roster to join yet, and we would rather tell you that than pretend otherwise."
        />

        {/* Hero CTA + honest framing strip */}
        <section className="relative bg-transparent px-5 pt-10 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
              <Button asChild variant="hero" size="xl" data-testid="button-partners-hero-sales">
                <Link href="/contact-sales">
                  Apply to partner
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="button-partners-hero-register">
                <Link href="/register">Try the product free</Link>
              </Button>
            </div>

            <div className="mx-auto mt-10 grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                { icon: Palette, label: "Per-site widget branding — name, colours, icon, copy" },
                { icon: Users, label: "A separate account per client" },
                { icon: Phone, label: "Bring your own Twilio account" },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/40 p-4"
                >
                  <item.icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                  <span className="font-body text-base text-hero-muted">{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Where we actually are — two-column split */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-2 lg:gap-16">
              <div>
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Where we are
                </p>
                <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  An open invitation, not a club with a waiting list
                </h2>
                <p className="font-body mt-5 text-base text-hero-muted sm:text-lg">
                  Most partner pages open with a wall of logos. We are not going to do that, because it would not be
                  true. What we have is a platform with the pieces you need to run it on behalf of other people
                  &mdash; per-site widget branding, a separate account per client, a REST API and an MCP server, and
                  telephony you can bring yourself &mdash; and a genuine interest in working with the people who would
                  use it that way.
                </p>
                <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                  So the honest version is this: if the shape of what you do fits one of the three tracks below, get in
                  touch and we will work out the terms together. Early partners get a real say in how the program ends
                  up working.
                </p>
                <div className="mt-8">
                  <Button asChild variant="hero-outline" className="rounded-full" data-testid="button-partners-intro-sales">
                    <Link href="/contact-sales">
                      Start the conversation
                      <ArrowRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <h3 className="font-heading text-lg text-hero-foreground">What we can commit to today</h3>
                <ul className="mt-6 space-y-4">
                  {[
                    "Product capabilities that exist right now, not a roadmap you have to bet on",
                    "Terms agreed directly with you and put in writing before anything starts",
                    "Technical access: REST API, webhooks and an MCP server, documented — they ship as a plugin, so we confirm it is switched on for you as part of the partner terms",
                    "Freedom to run your clients' telephony on your own Twilio account",
                    "A free plan you can build and test on before you commit to anything",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-3">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
                <p className="font-body mt-6 border-t border-white/10 pt-6 text-base leading-relaxed text-hero-muted">
                  What we cannot give you yet is a published rate card, a tier chart, or the name of a partner already
                  doing this. Ask us in the conversation and you will get a straight answer.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Three partner tracks */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Three tracks
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The kinds of partner we are open to
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                These are descriptions of what each relationship would involve, so you can tell before you write to us
                whether there is something here worth a conversation.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-3">
              {partnerTypes.map((type) => (
                <div
                  key={type.kicker}
                  className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20 sm:p-7"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                    <type.icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  </div>
                  <p className="font-body mt-5 text-xs font-semibold uppercase tracking-[0.16em] text-brand-teal">
                    {type.kicker}
                  </p>
                  <h3 className="font-heading mt-3 text-lg leading-snug text-hero-foreground">{type.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{type.body}</p>

                  <p className="font-body mt-6 text-sm font-semibold uppercase tracking-[0.14em] text-hero-foreground">
                    {type.heading}
                  </p>
                  <ul className="mt-4 space-y-2.5">
                    {type.points.map((point) => (
                      <li key={point} className="flex items-start gap-2.5">
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                        <span className="font-body text-base leading-relaxed text-hero-muted">{point}</span>
                      </li>
                    ))}
                  </ul>

                  <p className="font-body mt-auto border-t border-white/10 pt-5 text-base leading-relaxed text-hero-muted">
                    <span className="text-hero-foreground">{type.fit}</span>
                  </p>
                </div>
              ))}
            </div>

            <p className="font-body mx-auto mt-10 max-w-2xl text-center text-base text-hero-muted">
              Not sure which one you are? Say so in your message &mdash; plenty of businesses sit between two of these,
              and that is a fine place to start from.
            </p>
          </div>
        </section>

        {/* Why partner with us — stacked rows */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Why Atlas AI
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Built to be run on someone else&rsquo;s behalf
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Every item below describes the platform as it stands today, including where the limits are. None of it
                is a partner-program promise waiting on engineering.
              </p>
            </div>

            <div className="mt-14 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {partnerAdvantages.map((advantage) => (
                <div key={advantage.title} className="grid grid-cols-1 gap-4 p-6 sm:grid-cols-[auto_1fr] sm:gap-6 sm:p-8">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                    <advantage.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="font-heading text-lg text-hero-foreground">{advantage.title}</h3>
                    <p className="font-body mt-2 max-w-3xl text-base leading-relaxed text-hero-muted">
                      {advantage.body}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* What your clients get — compact capability grid */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
              <div>
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  The product you would be selling
                </p>
                <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  What lands in your client&rsquo;s account
                </h2>
                <p className="font-body mt-5 text-base text-hero-muted sm:text-lg">
                  A partner track is only worth anything if the product underneath it holds up. This is what a client
                  workspace gives you to work with, whether you are reselling it, integrating with it, or pointing
                  someone at it.
                </p>
                <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                  One number can serve inbound and outbound at the same time, so a single phone line can answer callers
                  during the day and run a campaign in the afternoon.
                </p>
                <div className="mt-8">
                  <Button asChild variant="hero-outline" className="rounded-full" data-testid="button-partners-product-register">
                    <Link href="/register">
                      See it for yourself
                      <ArrowRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {platformCapabilities.map((capability) => (
                  <div
                    key={capability.label}
                    className="flex items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/40 p-4"
                  >
                    <capability.icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                    <span className="font-body text-base leading-relaxed text-hero-muted">{capability.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* How to apply — numbered steps */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                How to apply
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Three steps, no application portal
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                There is no form with forty fields and no approval committee. It starts as a conversation, because at
                this stage that is genuinely what it is.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-3">
              {applicationSteps.map((step) => (
                <div
                  key={step.step}
                  className="relative flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-7"
                >
                  <div className="flex items-center gap-4">
                    <span className="font-heading text-3xl leading-none text-white/15">{step.step}</span>
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                      <step.icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                    </span>
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{step.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{step.body}</p>
                </div>
              ))}
            </div>

            <div className="mx-auto mt-10 max-w-3xl rounded-2xl border border-white/10 bg-slate-900/40 p-6 text-center sm:p-8">
              <p className="font-body text-base leading-relaxed text-hero-muted">
                Useful things to include in that first message: who your clients are, roughly how many accounts you
                would expect to run, whether you want to own support, and any system you would need agents to act on
                mid-call.
              </p>
              <Button asChild variant="hero" className="mt-6 rounded-full" data-testid="button-partners-apply-sales">
                <Link href="/contact-sales">
                  Apply to partner
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        </section>

        {/* Straight answers + honest empty state */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Straight answers
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The questions we would ask in your position
              </h2>
            </div>

            <div className="mt-12 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {straightAnswers.map((item) => (
                <div key={item.q} className="p-6 sm:p-8">
                  <h3 className="font-heading text-base text-hero-foreground">{item.q}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.a}</p>
                </div>
              ))}
            </div>

            <div className="mt-12 rounded-2xl border border-white/10 bg-slate-900/40 p-6 text-center sm:p-8">
              <UsersRound className="mx-auto h-6 w-6 text-brand-teal" aria-hidden="true" />
              <h3 className="font-heading mt-4 text-xl text-hero-foreground">There is no partner directory here yet</h3>
              <p className="font-body mx-auto mt-3 max-w-xl text-base leading-relaxed text-hero-muted">
                When we have partners whose work we can point at &mdash; with their permission and their words &mdash;
                this is where they will be listed. Until then the space stays empty rather than filled with names we
                made up. If you would like to be among the first here, that starts with a message.
              </p>
              <Button asChild variant="hero-outline" className="mt-6 rounded-full" data-testid="button-partners-directory-sales">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="relative bg-transparent px-5 pb-20 sm:px-6 lg:pb-28">
          <div className="mx-auto max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-slate-900/70 to-slate-900/30 p-8 text-center sm:p-12">
            <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              Get started
            </p>
            <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
              Try the platform first, then talk terms
            </h2>
            <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
              The fastest way to judge whether there is a partnership here is to build an agent and hear it work. Start
              on the free plan, test it live in the Voice Playground, then tell us what you would want to do with it at
              scale.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Button asChild variant="hero" size="xl" data-testid="button-partners-cta-register">
                <Link href="/register">
                  Start free
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="button-partners-cta-sales">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
