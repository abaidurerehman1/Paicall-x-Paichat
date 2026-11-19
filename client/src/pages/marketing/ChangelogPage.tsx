import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bell,
  Bot,
  Check,
  Clock,
  Code,
  Database,
  FileText,
  Globe,
  Mail,
  MessageSquare,
  Phone,
  PlayCircle,
  Plus,
  RefreshCw,
  Rocket,
  Server,
  Sparkles,
  TrendingUp,
  Wrench,
} from "lucide-react";

type CapabilityGroup = {
  icon: typeof Phone;
  title: string;
  blurb: string;
  items: string[];
};

const CAPABILITY_GROUPS: CapabilityGroup[] = [
  {
    icon: Phone,
    title: "Voice and telephony",
    blurb: "Agents that answer and place real phone calls.",
    items: [
      "Two conversation engines: ElevenLabs Conversational AI and the OpenAI Realtime API",
      "Inbound agents bound to a phone number, answering as soon as it rings",
      "Outbound campaigns that dial through a contact list",
      "One number can serve both inbound and outbound",
      "Telephony through Twilio or Plivo, with SIP trunk connections available as an add-on depending on your plan",
      "Bring your own Twilio account and import numbers you already own",
      "30+ languages and accents",
    ],
  },
  {
    icon: Bot,
    title: "Designing and testing agents",
    blurb: "Everything between an idea and a live line.",
    items: [
      "Visual drag-and-drop conversation flow builder with guardrails",
      "Knowledge base you fill from uploaded documents or a URL, retrieved with RAG so answers stay grounded in your own material",
      "Real-time function and tool calling mid-call",
      "Book appointments, transfer to a human, update the CRM",
      "Email and WhatsApp template sends are part of the same tool calling, and need the messaging add-on plus a connected WhatsApp Business or email provider",
      "Voice Playground: talk to an agent live from your browser before it goes anywhere near a customer",
      "Embeddable website voice widget that connects a visitor's mic to a live agent",
    ],
  },
  {
    icon: MessageSquare,
    title: "Voice, plus messages the agent can send",
    blurb: "Where the conversation happens, and what an agent can send out of it.",
    items: [
      "Voice on the phone and voice in the browser widget",
      "Send a WhatsApp template from a step in a flow or as a tool call mid-call, with the messaging add-on and a connected WhatsApp Business provider",
      "Send an email from a step in a flow or as a tool call mid-call, with the messaging add-on and a connected email provider",
    ],
  },
  {
    icon: Code,
    title: "Operations and developers",
    blurb: "The parts that run after launch.",
    items: [
      "Built-in CRM for contacts and conversation history",
      "Call recordings and full transcripts",
      "Analytics across calls and campaigns",
      "REST API and webhooks",
      "Hosted MCP server for MCP-compatible clients",
      "Credit-based billing: 1 credit equals 60 seconds of call time, rounded up",
      "Free and Pro plans",
    ],
  },
];

const PUBLISHING_STEPS = [
  {
    icon: Rocket,
    title: "We ship the change",
    body: "Work lands in the product first. Nothing gets a changelog entry before it is actually running for accounts.",
  },
  {
    icon: FileText,
    title: "We write it up on this page",
    body: "Each entry will carry a date, the area it touches (agents, telephony, flows, billing, API) and a plain description of what is different.",
  },
  {
    icon: Bell,
    title: "We flag anything that changes behaviour",
    body: "Changes that could alter how a live agent responds, or that affect an API contract, will be called out separately rather than buried in a list.",
  },
  {
    icon: Mail,
    title: "You can ask us directly",
    body: "We have not built a mailing list yet, so there is no subscribe box on this page. If you would rather not check back, say so through the contact form and a person will follow up when something changes that touches what you run.",
  },
];

const ENTRY_TYPES = [
  {
    icon: Plus,
    label: "New",
    description: "A capability that did not exist before: a new voice engine, a new flow node, a new API resource.",
  },
  {
    icon: TrendingUp,
    label: "Improved",
    description: "Something you already use, made faster, clearer or more reliable. No action needed on your side.",
  },
  {
    icon: Wrench,
    label: "Fixed",
    description: "A defect that produced the wrong result, and what the correct behaviour now is.",
  },
  {
    icon: RefreshCw,
    label: "Changed",
    description: "Behaviour that is different from before, including anything deprecated, with the migration path spelled out.",
  },
];

const EXPLORE_LINKS = [
  {
    icon: Sparkles,
    href: "/product",
    title: "Product",
    body: "A walkthrough of what the platform does today: agents, flows, telephony, knowledge base and the widget.",
    testId: "link-changelog-product",
  },
  {
    icon: BarChart3,
    href: "/pricing",
    title: "Pricing",
    body: "How credits work, what is included on Free and Pro, and where the line sits between them.",
    testId: "link-changelog-pricing",
  },
  {
    icon: Globe,
    href: "/resources",
    title: "Resources",
    body: "Guides and reference material for setting agents up, connecting numbers and building on the API.",
    testId: "link-changelog-resources",
  },
];

const FAQS = [
  {
    question: "Why is there no list of past releases here?",
    answer:
      "Because we have not kept one publicly, and we are not going to reconstruct a plausible-looking history after the fact. A changelog is only useful if every line in it is true. This page starts from today and grows forward.",
  },
  {
    question: "Is there an RSS feed or a webhook for changelog entries?",
    answer:
      "Not yet. The webhooks the platform does offer are product webhooks: call, campaign and flow events fired into your own systems. Changelog delivery today is this page. There is no mailing list either, so if you want to be told directly, ask through the contact form and a person will follow up.",
  },
  {
    question: "How do I find out whether a change affects my agents?",
    answer:
      "Ask us. If you tell our team which agents, numbers and integrations you run, we can tell you directly whether a given change touches them, and warn you before the ones that would.",
  },
  {
    question: "Can I see what a new capability does before committing to it?",
    answer:
      "Yes, and that is not a changelog feature, it is how the product works. Voice Playground lets you talk to an agent live from your browser, so you can hear a configuration change before a single customer does.",
  },
];

export default function ChangelogPage() {
  return (
    <MarketingPageShell
      title="Changelog | Product updates and what is live today | Atlas AI"
      description="Release notes for Atlas AI are published here. See exactly what is in the platform today across voice agents, flows, telephony and the API, with no version guesswork."
      keywords={[
        "Atlas AI changelog",
        "voice agent release notes",
        "AI voice platform updates",
        "product updates",
        "what is new",
        "voice AI roadmap",
        "platform capabilities",
      ]}
    >
      <div data-testid="changelog-page">
        <MarketingPageHero
          eyebrow="Changelog"
          title="What we ship, published here"
          subtitle="This is where release notes live. We have not written a back catalogue of dated entries, and we are not going to invent one, so below you will find the honest version: everything that is in the platform right now."
        />

        {/* Honest state + how to get updates */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-12">
              <div className="lg:col-span-7">
                <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-900/40 px-3 py-1.5">
                  <Activity className="h-3.5 w-3.5 text-brand-teal" aria-hidden="true" />
                  <span className="font-body text-xs font-semibold uppercase tracking-[0.18em] text-brand-teal">
                    Current state
                  </span>
                </div>
                <h2 className="font-heading mt-6 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                  No dated entries yet, and no fake ones either
                </h2>
                <div className="font-body mt-6 space-y-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  <p>
                    Plenty of changelog pages open with a wall of version numbers that nobody can verify. We would
                    rather this page be worth reading. So until we have real, dated release notes to publish, it says
                    what is true: here is the platform as it stands, described capability by capability, with nothing
                    listed that you cannot go and use.
                  </p>
                  <p>
                    When entries do start appearing, they will be dated, attributed to an area of the product, and
                    specific enough to act on. Anything that changes how a live agent behaves will be marked as such,
                    because a voice agent that answers differently on Tuesday than it did on Monday is your problem
                    before it is ours.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                  <Bell className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading mt-5 text-xl text-hero-foreground">How to hear about a change</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                    There is no mailing list yet, so there is nothing to subscribe to here. Tell us through the contact
                    form what you are running and a person will follow up about the changes that touch it, rather than
                    every change we make. These are the things worth asking about:
                  </p>
                  <ul className="mt-6 space-y-3">
                    {[
                      "Which new capabilities are live and what they change",
                      "Whether anything coming would alter how your agents behave",
                      "API and webhook changes your engineers need to know about",
                    ].map((item) => (
                      <li key={item} className="flex items-start gap-3">
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                        <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                      </li>
                    ))}
                  </ul>
                  <Button
                    asChild
                    variant="hero"
                    size="xl"
                    className="mt-8 w-full"
                    data-testid="button-changelog-subscribe-contact-sales"
                  >
                    <Link href="/contact-sales">
                      Ask us to keep you posted
                      <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* What is in the platform today */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="border-t border-white/10 pt-14">
              <div className="max-w-3xl">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  What is in the platform today
                </p>
                <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                  The whole surface, unversioned
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  No version numbers and no release dates. This is what the platform does today, and where something
                  depends on your plan or on an add-on, the line says so rather than hiding it in a footnote. Treat it
                  as the baseline that future entries on this page will be measured against.
                </p>
              </div>

              <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-2">
                {CAPABILITY_GROUPS.map((group) => (
                  <div key={group.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                    <div className="flex items-start gap-4">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                        <group.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="font-heading text-lg text-hero-foreground">{group.title}</h3>
                        <p className="font-body mt-1 text-sm text-hero-muted">{group.blurb}</p>
                      </div>
                    </div>
                    <ul className="mt-6 space-y-3 border-t border-white/10 pt-6">
                      {group.items.map((item) => (
                        <li key={item} className="flex items-start gap-3">
                          <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                          <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              <p className="font-body mt-8 max-w-3xl text-sm leading-relaxed text-hero-muted">
                Worth being blunt about the gaps: voice is the channel. There is no chat widget, no SMS, and no
                cross-channel threading that follows one person between channels. If something you need is not on this
                list, it is not hiding behind a feature flag. Ask sales what is possible today and what would need
                building.
              </p>
            </div>
          </div>
        </section>

        {/* How release notes will work */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                How this page will work
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                From shipped to written down
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                The order matters. Product first, page second, and never the other way around.
              </p>
            </div>

            <ol className="mt-12 space-y-0">
              {PUBLISHING_STEPS.map((step, index) => (
                <li key={step.title} className="relative flex gap-5 pb-10 last:pb-0 sm:gap-8">
                  {index < PUBLISHING_STEPS.length - 1 ? (
                    <span
                      className="absolute left-[19px] top-11 bottom-0 w-px bg-white/10 sm:left-[23px]"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-slate-900/80 sm:h-12 sm:w-12">
                    <step.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 pt-1 sm:pt-2">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="font-body text-xs font-semibold uppercase tracking-[0.18em] text-hero-muted">
                        Step {index + 1}
                      </span>
                      <h3 className="font-heading text-lg text-hero-foreground sm:text-xl">{step.title}</h3>
                    </div>
                    <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Entry types legend */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10">
              <div className="max-w-2xl">
                <h2 className="font-heading text-2xl text-hero-foreground sm:text-3xl">How entries will be labelled</h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  Four labels, so you can scan a release and know immediately whether it needs your attention.
                </p>
              </div>

              <div className="mt-10 divide-y divide-white/10 border-t border-white/10">
                {ENTRY_TYPES.map((type) => (
                  <div
                    key={type.label}
                    className="grid grid-cols-1 gap-3 py-6 sm:grid-cols-12 sm:items-start sm:gap-6"
                  >
                    <div className="flex items-center gap-3 sm:col-span-4">
                      <type.icon className="h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-heading text-base text-hero-foreground sm:text-lg">{type.label}</span>
                    </div>
                    <p className="font-body text-base leading-relaxed text-hero-muted sm:col-span-8">
                      {type.description}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-8 flex items-start gap-3 rounded-2xl border border-white/10 bg-slate-950/40 p-5">
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                <p className="font-body text-base leading-relaxed text-hero-muted">
                  Every entry will be dated on the day it is published. If you ever see an undated claim on this page,
                  it is a description of the platform as it stands, like the capability list above, and not a release.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Where to look right now */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                In the meantime
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                Better than reading about it
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                The fastest way to know what the platform does is to point an agent at a phone number and listen to it
                work. A free account gets you there today.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
              {EXPLORE_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20 sm:p-8"
                  data-testid={item.testId}
                >
                  <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading mt-5 flex items-center gap-2 text-lg text-hero-foreground">
                    {item.title}
                    <ArrowRight
                      className="h-4 w-4 transition-transform group-hover:translate-x-1"
                      aria-hidden="true"
                    />
                  </h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </Link>
              ))}
            </div>

            <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div className="flex items-start gap-4 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <PlayCircle className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="font-heading text-base text-hero-foreground">Hear it yourself</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                    Voice Playground runs an agent live in your browser, so you can test a prompt, a voice or a flow
                    change without dialling anything.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-4 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <Server className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="font-heading text-base text-hero-foreground">Read it in code</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                    The REST API, webhooks and MCP server expose the same objects the dashboard uses, so the API is a
                    fair map of what exists.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-3xl">
            <div className="border-t border-white/10 pt-14">
              <h2 className="font-heading text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                Questions about updates
              </h2>
              <dl className="mt-10 space-y-8">
                {FAQS.map((faq) => (
                  <div key={faq.question} className="border-b border-white/10 pb-8 last:border-b-0 last:pb-0">
                    <dt className="font-heading text-lg text-hero-foreground">{faq.question}</dt>
                    <dd className="font-body mt-3 text-base leading-relaxed text-hero-muted">{faq.answer}</dd>
                  </div>
                ))}
              </dl>

              <div className="mt-10 flex items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <Database className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                <p className="font-body text-base leading-relaxed text-hero-muted">
                  Something else you want tracked here? Tell us what you would want a changelog to answer, and we will
                  build the page around that instead of guessing.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="relative bg-transparent px-5 pb-20 sm:px-6 lg:pb-28">
          <div className="mx-auto max-w-4xl">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 px-6 py-14 text-center sm:px-10 lg:px-14">
              <Rocket className="mx-auto h-6 w-6 text-brand-teal" aria-hidden="true" />
              <h2 className="font-heading mt-6 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                The current release is the one you can use today
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Create a free account and put an agent on a call, or ask our team to tell you when something changes
                that affects what you are running. There is no list to join yet, so that is a person following up, not
                an automated send.
              </p>
              <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-changelog-cta-register">
                  <Link href="/register">
                    Create a free account
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-changelog-cta-contact-sales">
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
