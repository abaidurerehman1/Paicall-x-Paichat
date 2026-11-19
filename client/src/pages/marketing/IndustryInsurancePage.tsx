import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarClock,
  Check,
  ClipboardList,
  Clock,
  FileText,
  Globe,
  Headphones,
  Lock,
  MessageSquare,
  Phone,
  PhoneForwarded,
  PhoneOutgoing,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Workflow,
} from "lucide-react";

const USE_CASES = [
  {
    icon: UserCheck,
    title: "Lead qualification",
    body:
      "Quote-request calls get answered on the first ring instead of rolling to voicemail. The agent captures coverage type, location, the vehicle or property details, current carrier and renewal date, checks them against your qualifying rules, and writes the lead into the built-in CRM or pushes it to yours over a webhook.",
  },
  {
    icon: PhoneOutgoing,
    title: "Quote follow-up",
    body:
      "Load your open quotes as a contact list and run an outbound campaign on the cadence you choose. The agent asks whether they have had a chance to look, answers coverage questions from your knowledge base, and books time with a licensed producer when the caller wants a person.",
  },
  {
    icon: CalendarClock,
    title: "Policy renewal reminders",
    body:
      "Call ahead of the renewal date, confirm nothing material has changed, and catch the ones that have — a new driver, a new roof, a new address. The agent can send the renewal documents over SMS, email or WhatsApp mid-call, then book a review if the policy needs one.",
  },
  {
    icon: ClipboardList,
    title: "First notice of loss",
    body:
      "Losses do not wait for business hours. An inbound FNOL agent takes the call at 2am, walks through date, time, location, parties, injuries and vehicle or property condition in a fixed order, and files a structured record — with the full recording and transcript attached to it.",
  },
  {
    icon: Search,
    title: "Claims status updates",
    body:
      "\"Where is my claim?\" is the call that eats an adjuster's morning. A tool call looks the claim up in your system mid-conversation, the agent reads back the current stage and what happens next, and offers a callback if the answer needs a human.",
  },
  {
    icon: PhoneForwarded,
    title: "Handoff for complex cases",
    body:
      "Coverage disputes, injuries, anything the guardrails say the agent should not touch — transferred to a licensed human on the same call, with the context already gathered. If nobody is free, the agent books the slot instead of leaving the caller to try again later.",
  },
];

const TRANSCRIPT = [
  { who: "caller" as const, text: "Hi — I was rear-ended about twenty minutes ago. I don't know if I'm supposed to call now or in the morning." },
  { who: "agent" as const, text: "Now is fine, we take claims around the clock. First — is anyone hurt, and are you somewhere safe?" },
  { who: "caller" as const, text: "Everyone's okay. We pulled into a parking lot off the highway." },
  { who: "agent" as const, text: "Good. I'll take the details and open a claim for you. Can you tell me roughly what time it happened and the cross streets?" },
  { who: "caller" as const, text: "About eight-forty, at the Oak Street exit. Do I get a rental car with my policy?" },
  { who: "agent" as const, text: "Let me check your coverage… your policy does include rental reimbursement, up to the daily limit shown in your documents. I'll note it on the claim so the adjuster can set it up." },
  { who: "caller" as const, text: "That helps. What happens next?" },
  { who: "agent" as const, text: "I've opened the claim and I'm texting you the number now. An adjuster will call you tomorrow between nine and eleven — I've booked that slot. If anything changes tonight, call this same number." },
];

const UNDER_THE_HOOD = [
  {
    step: "01",
    title: "Inbound call routed to the FNOL agent",
    body: "The claims line is bound to an after-hours agent, so the call is answered instead of queued. The same number can still run outbound renewal calls during the day.",
  },
  {
    step: "02",
    title: "Coverage question answered from the knowledge base",
    body: "The rental-car answer came out of your synced policy documents through RAG — not from the model's imagination. When your docs change, the answers change with them.",
  },
  {
    step: "03",
    title: "Structured claim written mid-call",
    body: "A function call files the loss record with the fields your intake process requires, in the order your flow defines them.",
  },
  {
    step: "04",
    title: "Adjuster callback booked and SMS sent",
    body: "Two more tool calls: one puts the appointment on the calendar, one texts the claim number. Both happen before the caller hangs up.",
  },
  {
    step: "05",
    title: "Recording, transcript and webhook",
    body: "The recording and transcript are stored against the call record, and a webhook pushes the whole thing into your claims system.",
  },
];

const FORM_VS_VOICE = [
  {
    label: "After hours",
    form: "The submission sits in a queue until someone opens it in the morning.",
    voice: "The call is answered now and a structured record exists before the office opens.",
  },
  {
    label: "Half-finished intake",
    form: "A long form gets abandoned at field eleven and you never learn what was missing.",
    voice: "The agent asks the missing question in the moment and will not close the call without the required fields.",
  },
  {
    label: "Follow-up questions",
    form: "A form cannot ask \"was anyone hurt?\" and change everything that comes after it.",
    voice: "The flow branches on the answer — severity, injuries, third parties — and escalates when it should.",
  },
  {
    label: "Callers under stress",
    form: "Typing thirty fields on a phone at the roadside is the wrong ask at the wrong moment.",
    voice: "They talk. The agent does the structuring.",
  },
  {
    label: "Language",
    form: "One form, usually in one language, with a translation nobody maintains.",
    voice: "Over 30 languages and accents, chosen per agent.",
  },
  {
    label: "\"Just let me speak to someone\"",
    form: "There is no escape hatch on a form — the caller leaves and calls a competitor.",
    voice: "A warm transfer to a licensed human, with the context already collected.",
  },
];

const LAUNCH_STEPS = [
  {
    icon: Phone,
    step: "01",
    title: "Bring a number",
    body: "Buy one through Twilio or Plivo, connect a SIP trunk, or bring your own Twilio account and import numbers you already publish. One number can take inbound claims and run outbound renewal campaigns.",
  },
  {
    icon: BookOpen,
    step: "02",
    title: "Point the knowledge base at your documents",
    body: "The knowledge base syncs from a website or docs source, so coverage FAQs, endorsements and process changes stay current without anyone re-writing a prompt.",
  },
  {
    icon: Workflow,
    step: "03",
    title: "Draw the call flow",
    body: "Build intake and qualification in the drag-and-drop builder, set guardrails on what the agent may and may not say, and wire the tool calls it can make — CRM writes, calendar bookings, claim lookups, SMS and email.",
  },
  {
    icon: Headphones,
    step: "04",
    title: "Test it before anyone dials",
    body: "Open the Voice Playground and talk to the agent live from your browser. Run the awkward calls — the angry ones, the ambiguous ones — and tighten the flow until it holds.",
  },
  {
    icon: BarChart3,
    step: "05",
    title: "Go live and keep reviewing",
    body: "Every call leaves a recording, a transcript and analytics. Webhooks, a REST API and an MCP server move the data into whatever you already run on.",
  },
];

const CONTROLS = [
  {
    icon: ShieldCheck,
    title: "Guardrails on what gets said",
    body: "Constrain the agent in the flow builder — no quoting a premium, no confirming coverage on a disputed claim — and route those turns to a licensed human instead.",
  },
  {
    icon: MessageSquare,
    title: "Your script, your disclosure",
    body: "The opening line is yours to write, including any disclosure your market requires at the start of the call.",
  },
  {
    icon: FileText,
    title: "An audit trail per call",
    body: "Recordings and transcripts are stored against the call record, so what was said is reviewable rather than remembered.",
  },
  {
    icon: Lock,
    title: "Your systems stay the source of truth",
    body: "Tool calls, webhooks and the REST API move data into your CRM, policy admin or claims system. You decide what is written where.",
  },
];

export default function IndustryInsurancePage() {
  return (
    <MarketingPageShell
      title="AI Voice Agents for Insurance | Atlas AI"
      description="Atlas AI voice agents handle insurance calls end to end: lead qualification, quote follow-up, renewal reminders, first notice of loss intake, claims status and handoff to a licensed human."
      keywords={[
        "insurance voice agent",
        "AI voice agent for insurance",
        "first notice of loss automation",
        "insurance lead qualification calls",
        "policy renewal reminder calls",
        "claims status phone automation",
        "insurance call center AI",
      ]}
    >
      <div data-testid="industry-insurance-page">
        <MarketingPageHero
          eyebrow="For insurance"
          title="Every quote, renewal and claim call answered — on the first ring"
          subtitle="Atlas AI voice agents qualify inbound leads, chase open quotes, remind policyholders before a lapse, take first notice of loss at 2am, and hand the complicated calls to a licensed human with the context already gathered."
        />

        {/* Hero CTAs + at-a-glance strip */}
        <section className="relative bg-transparent px-5 pt-12 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
              <Button asChild variant="hero" size="xl" data-testid="button-insurance-hero-start">
                <Link href="/register">
                  Start free
                  <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="button-insurance-hero-contact">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { icon: Clock, label: "Answers day and night", detail: "No queue, no voicemail, no callback backlog" },
                { icon: Globe, label: "30+ languages", detail: "Pick the language and accent per agent" },
                { icon: PhoneForwarded, label: "Human in the loop", detail: "Warm transfer to a licensed producer or adjuster" },
                { icon: Sparkles, label: "Two voice engines", detail: "ElevenLabs Conversational AI or OpenAI Realtime" },
              ].map((item) => (
                <div key={item.label} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <p className="font-heading mt-4 text-base text-hero-foreground">{item.label}</p>
                  <p className="font-body mt-1 text-base text-hero-muted">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Use cases */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Where the calls pile up</p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Six insurance conversations that do not need a person on the first pass
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Each one is a separate agent, or one agent with a flow that branches. Both work — start with whichever call is
                costing you the most right now.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {USE_CASES.map((useCase) => (
                <div
                  key={useCase.title}
                  className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                    <useCase.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{useCase.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{useCase.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Example call scenario — two-column split */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10 lg:p-14">
              <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
                <div>
                  <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                    Illustrative example
                  </p>
                  <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                    An after-hours auto claim, start to finish
                  </h2>
                  <p className="font-body mt-4 text-base text-hero-muted">
                    A made-up call, written to show the shape of the conversation. Not a transcript of a real policyholder.
                  </p>

                  <div className="mt-8 space-y-3">
                    {TRANSCRIPT.map((line, index) => (
                      <div
                        key={index}
                        className={
                          line.who === "agent"
                            ? "rounded-2xl rounded-tl-sm border border-blue-400/20 bg-blue-500/10 p-4"
                            : "rounded-2xl rounded-tr-sm border border-white/10 bg-slate-950/40 p-4"
                        }
                      >
                        <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-brand-teal">
                          {line.who === "agent" ? "Agent" : "Caller"}
                        </p>
                        <p className="font-body mt-2 text-base leading-relaxed text-hero-foreground">{line.text}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:border-l lg:border-white/10 lg:pl-16">
                  <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Under the hood</p>
                  <h3 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground">
                    What the platform did while they were talking
                  </h3>

                  <ol className="mt-8 space-y-8">
                    {UNDER_THE_HOOD.map((item) => (
                      <li key={item.step} className="flex gap-5">
                        <span className="font-heading shrink-0 text-sm tabular-nums text-brand-teal">{item.step}</span>
                        <div className="border-l border-white/10 pl-5">
                          <p className="font-heading text-base text-hero-foreground">{item.title}</p>
                          <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                        </div>
                      </li>
                    ))}
                  </ol>

                  <p className="font-body mt-10 text-base text-hero-muted">
                    Calls are billed in credits — one credit covers 60 seconds of call time, rounded up. A call like this one
                    costs a handful of credits, whether it lands at nine in the morning or two in the morning.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Why voice beats forms — comparison rows */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Why voice, here</p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Insurance intake is the worst possible fit for a web form
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Forms are fine when the customer is calm, has the documents open and knows the vocabulary. Most insurance calls
                are none of those things.
              </p>
            </div>

            <div className="mt-14 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <div className="hidden grid-cols-[1fr_1.2fr_1.2fr] gap-6 border-b border-white/10 px-6 py-4 md:grid">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">Moment</p>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                  Form or callback queue
                </p>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-brand-teal">
                  Voice agent on the phone
                </p>
              </div>

              {FORM_VS_VOICE.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-1 gap-4 border-b border-white/10 px-6 py-6 last:border-b-0 md:grid-cols-[1fr_1.2fr_1.2fr] md:gap-6"
                >
                  <p className="font-heading text-base text-hero-foreground">{row.label}</p>
                  <p className="font-body text-base leading-relaxed text-hero-muted">{row.form}</p>
                  <div className="flex gap-3">
                    <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <p className="font-body text-base leading-relaxed text-hero-foreground">{row.voice}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Launch steps */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,380px)_1fr] lg:gap-20">
              <div className="lg:sticky lg:top-28 lg:self-start">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Getting there</p>
                <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  From your existing number to a live agent
                </h2>
                <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                  You do not have to move your telephony or rebuild your CRM. Most of the work is deciding what the agent is
                  allowed to say.
                </p>
                <Button asChild variant="hero" size="xl" className="mt-8" data-testid="button-insurance-steps-start">
                  <Link href="/register">
                    Build your first agent
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </div>

              <ol className="space-y-6">
                {LAUNCH_STEPS.map((item) => (
                  <li key={item.step} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                    <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-6">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                        <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                      </div>
                      <div>
                        <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                          Step {item.step}
                        </p>
                        <h3 className="font-heading mt-2 text-lg text-hero-foreground">{item.title}</h3>
                        <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* Compliance & data note — prose + control cards */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Compliance and data
              </p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The controls are yours. So are the obligations.
              </h2>
              <p className="font-body mt-6 text-base leading-relaxed text-hero-muted sm:text-lg">
                Insurance is regulated differently in every market and every line of business, and we are not going to pretend a
                product page can settle that for you. What Atlas AI gives you is the machinery to run these calls deliberately:
                you write the script, you set the guardrails, you choose which questions a licensed human has to answer, and
                every call leaves a recording and a transcript you can go back to.
              </p>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                Licensing, disclosure, consent and recording requirements for the calls you place stay with you and your
                counsel. If you want to walk through a specific requirement with us before you deploy anything, ask — we would
                rather have that conversation early.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 sm:grid-cols-2">
              {CONTROLS.map((control) => (
                <div key={control.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <div className="flex gap-4">
                    <control.icon className="mt-1 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                    <div>
                      <h3 className="font-heading text-base text-hero-foreground">{control.title}</h3>
                      <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{control.body}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <p className="font-body text-base leading-relaxed text-hero-muted">
                <span className="text-hero-foreground">A note on proof:</span> we are not going to fill this page with
                invented logos or made-up numbers. We are publishing our first insurance case studies as customers agree to go
                on the record — if you would like to be one of them, or you want to speak with us before you commit to
                anything, start with a conversation.
              </p>
              <Button asChild variant="hero-outline" className="mt-6" data-testid="button-insurance-case-studies-contact">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-4xl">
            <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-blue-600/20 via-slate-900/40 to-slate-900/40 p-8 text-center sm:p-14">
              <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Put an agent on your claims line this week
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Start free, build the flow, and test it live in the Voice Playground before a single policyholder hears it. Bring
                your own Twilio numbers if you already have them.
              </p>
              <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
                <Button asChild variant="hero" size="xl" data-testid="button-insurance-cta-register">
                  <Link href="/register">
                    Get started free
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-insurance-cta-contact-sales">
                  <Link href="/contact-sales">Contact sales</Link>
                </Button>
              </div>
              <p className="font-body mt-6 text-base text-hero-muted">
                Credit-based billing — one credit covers 60 seconds of call time, rounded up.
              </p>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
