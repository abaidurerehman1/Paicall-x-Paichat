import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  CalendarClock,
  Check,
  ClipboardCheck,
  Clock,
  CreditCard,
  Database,
  FileText,
  Globe,
  Headphones,
  Languages,
  Lock,
  MessageSquare,
  Phone,
  PhoneForwarded,
  Receipt,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Webhook,
  Workflow,
} from "lucide-react";

const GLANCE = [
  { icon: Clock, label: "Answers out of hours", detail: "No queue, no voicemail, no morning callback list" },
  { icon: PhoneForwarded, label: "Licensed human in the loop", detail: "Warm transfer the moment advice is on the table" },
  { icon: Languages, label: "30+ languages", detail: "Language and accent chosen per agent" },
  { icon: FileText, label: "Recording and transcript", detail: "Stored against every call record" },
];

const USE_CASES = [
  {
    icon: UserCheck,
    title: "Lead qualification",
    body:
      "Inbound enquiries get answered on the first ring. The agent captures what the caller is looking for, their rough situation and timeline, checks it against the qualifying rules you write, and files the lead into the built-in CRM or pushes it to yours over a webhook. Nothing about suitability is decided on the call — the agent gathers, a person judges.",
  },
  {
    icon: CalendarClock,
    title: "Booking time with an advisor",
    body:
      "A tool call checks the advisor's calendar mid-conversation and books the slot before the caller hangs up, then confirms it over SMS, email or WhatsApp. Rescheduling and reminder calls run from the same agent, so the diary stops leaking to no-shows.",
  },
  {
    icon: Receipt,
    title: "Payment and arrears reminders",
    body:
      "Load the accounts you want called as a contact list and run an outbound campaign on the cadence you choose. The agent gives the reminder in the script you approved, answers process questions from your knowledge base, and transfers anyone in genuine difficulty to your team rather than pushing on.",
  },
  {
    icon: ClipboardCheck,
    title: "KYC document chase",
    body:
      "Onboarding stalls when a proof of address never arrives. An outbound agent calls the applicant, says exactly which document is outstanding and what a valid version looks like, re-sends the upload link over SMS or email mid-call, and logs the outcome so your ops queue reflects reality.",
  },
  {
    icon: MessageSquare,
    title: "Account-servicing FAQs",
    body:
      "The repetitive calls — how a transfer works, what a fee covers, where a form lives, what a statement line means. Answers come from a knowledge base that syncs from your site or docs through RAG, so when your published terms change the answers change with them.",
  },
  {
    icon: PhoneForwarded,
    title: "Handoff for regulated advice",
    body:
      "The moment a caller asks what they should do with their money, the agent stops answering and starts transferring. If nobody is free, it books the callback instead of leaving the caller to try again tomorrow. This is a configuration you set — see the section below.",
  },
];

const AGENT_HANDLES = [
  "Factual questions answered from your own published knowledge base",
  "Identity and intent captured against the fields your intake process needs",
  "Appointments booked, moved and confirmed against a real calendar",
  "Reminders delivered in the script you wrote and approved",
  "Outstanding documents named, explained and re-sent as a link",
  "Structured records written to your CRM through tool calls and webhooks",
];

const HUMAN_TAKES_OVER = [
  "Anything that amounts to a personal recommendation on a product",
  "Suitability, affordability or risk-tolerance judgements",
  "Questions about what a caller should do with their money",
  "Vulnerability, hardship or distress surfacing anywhere in the call",
  "Complaints, disputes and anything the caller frames as one",
  "Any turn your own compliance rules say a licensed person must own",
];

const TRANSCRIPT = [
  {
    who: "caller" as const,
    text: "I got the reminder about the missing document — but while I have you, should I be moving my savings into the fixed-rate one? It looks better.",
  },
  {
    who: "agent" as const,
    text: "I can tell you how the fixed-rate account works and what the terms say, but I'm not able to advise you on which one to choose — that has to come from one of our licensed advisers.",
  },
  { who: "caller" as const, text: "Fine. Can I speak to one of them?" },
  {
    who: "agent" as const,
    text: "I'll put you through now. If nobody's free I'll book you the first slot instead — either way you won't have to call back. First, so the adviser has it: the document we still need is a proof of address dated in the last three months.",
  },
];

const HANDOFF_STEPS = [
  {
    step: "01",
    title: "The guardrail catches the turn",
    body:
      "Advice-shaped requests are fenced off in the flow builder. The agent does not improvise a hedge — it follows the branch you drew for exactly this moment.",
  },
  {
    step: "02",
    title: "The factual half still gets answered",
    body:
      "Product mechanics and published terms come out of the knowledge base through RAG. What is documented gets answered; what requires judgement does not.",
  },
  {
    step: "03",
    title: "A transfer tool call fires mid-conversation",
    body:
      "The live call is handed to a licensed human on your team. The caller stays on the line rather than being sent back to the start of a phone tree.",
  },
  {
    step: "04",
    title: "No one free? The calendar is the fallback",
    body:
      "A second tool call books the earliest slot and confirms it over SMS or email before the call ends, so the intent is not lost between attempts.",
  },
  {
    step: "05",
    title: "Context travels with the caller",
    body:
      "What was gathered before the boundary — the outstanding document, the reason for the call — is on the record the human picks up, so the caller is not asked to repeat it.",
  },
];

const BEFORE_AFTER = [
  {
    label: "Missing KYC document",
    manual: "It sits in an ops queue until someone has an afternoon free to work the list.",
    agent: "An outbound campaign calls the whole list, names the exact document and re-sends the upload link mid-call.",
  },
  {
    label: "Payment reminder",
    manual: "An email nobody opens, then a letter, then a difficult call weeks later.",
    agent: "A call in your approved script, early, with a transfer to your team the moment hardship comes up.",
  },
  {
    label: "Advisor no-shows",
    manual: "A calendar invite sent at booking and nothing after it.",
    agent: "A reminder call that can move the slot on the spot instead of losing it.",
  },
  {
    label: "Out-of-hours enquiry",
    manual: "Voicemail, a callback queue, and a caller who has already phoned someone else.",
    agent: "The call is answered, qualified and written into the CRM before the office opens.",
  },
  {
    label: "Callers who need another language",
    manual: "A transfer to whoever in the building happens to speak it.",
    agent: "Over 30 languages and accents, configured per agent.",
  },
  {
    label: "What was actually said",
    manual: "A note typed from memory after the call, if it gets typed at all.",
    agent: "A recording and a full transcript attached to the call record.",
  },
];

const PLATFORM = [
  { icon: Phone, label: "Twilio, Plivo or SIP", detail: "Buy a number or connect a trunk" },
  { icon: Building2, label: "Bring your own Twilio", detail: "Import numbers you already publish" },
  { icon: Workflow, label: "Flow builder", detail: "Drag-and-drop paths with guardrails" },
  { icon: BookOpen, label: "Knowledge base", detail: "RAG that auto-syncs from your site or docs" },
  { icon: Headphones, label: "Voice Playground", detail: "Talk to the agent from your browser first" },
  { icon: Sparkles, label: "Two voice engines", detail: "ElevenLabs or OpenAI Realtime" },
  { icon: Globe, label: "Website voice widget", detail: "Browser mic straight to a live agent" },
  { icon: MessageSquare, label: "Omnichannel", detail: "Voice, chat, SMS, email, WhatsApp" },
  { icon: Webhook, label: "Webhooks and REST API", detail: "Push calls into your own systems" },
  { icon: Server, label: "MCP server", detail: "Wire the platform into your own tooling" },
  { icon: BarChart3, label: "Analytics", detail: "Recordings, transcripts and call reporting" },
  { icon: CreditCard, label: "Credit billing", detail: "1 credit = 60 seconds, rounded up" },
];

const CONTROLS = [
  {
    icon: ShieldCheck,
    title: "Guardrails you author, not defaults you inherit",
    body:
      "Every boundary on this page is something you configure in the flow builder. Decide what the agent may say, what it must refuse, and which turns route to a licensed human — then test it before anyone dials.",
  },
  {
    icon: FileText,
    title: "An audit trail per call",
    body:
      "Recordings and transcripts are stored against the call record, so what was said is reviewable rather than reconstructed from a note.",
  },
  {
    icon: Database,
    title: "Your systems stay the source of truth",
    body:
      "Tool calls, webhooks, the REST API and the MCP server move data into your CRM, core banking or case system. You decide what is written where.",
  },
  {
    icon: Lock,
    title: "Your telephony can stay yours",
    body:
      "Connect your own Twilio account and import the numbers you already own, or terminate over your existing SIP trunks, rather than moving your voice estate to us.",
  },
];

export default function IndustryFinancialServicesPage() {
  return (
    <MarketingPageShell
      title="AI Voice Agents for Financial Services | Atlas AI"
      description="Atlas AI voice agents qualify leads, book advisor appointments, run payment reminders, chase KYC documents and answer account-servicing FAQs — handing regulated advice to a licensed human."
      keywords={[
        "financial services voice agent",
        "AI voice agent for banking",
        "KYC document chase automation",
        "payment reminder calls",
        "advisor appointment booking",
        "account servicing call automation",
        "compliant AI voice agent handoff",
      ]}
    >
      <div data-testid="industry-financial-services-page">
        <MarketingPageHero
          eyebrow="For financial services"
          title="Answer the routine calls. Hand the regulated ones to a person."
          subtitle="Atlas AI voice agents qualify enquiries, book time with advisors, run payment and KYC follow-ups, and answer account-servicing questions from your own documents — then transfer to a licensed human the moment a caller asks for advice."
        />

        {/* Hero CTAs + at-a-glance strip */}
        <section className="relative bg-transparent px-5 pt-12 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
              <Button asChild variant="hero" size="xl" data-testid="button-financial-hero-start">
                <Link href="/register">
                  Start free
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="button-financial-hero-contact">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {GLANCE.map((item) => (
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
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Where the phone time goes
              </p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Six financial-services conversations that are process, not advice
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                These are the calls that fill a day without needing a licensed person to make a judgement. Each can be its own
                agent, or one agent with a flow that branches — start with whichever queue is longest today.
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

        {/* Guardrails: where the line sits */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Guardrails and handoff
              </p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                A voice agent should never give regulated financial advice
              </h2>
              <p className="font-body mt-6 text-base leading-relaxed text-hero-muted sm:text-lg">
                We want to be direct about this, because it is the whole design constraint of the page. Configure your agents to
                handle process and information, and to hand off to a licensed human the moment a call turns into a personal
                recommendation. Atlas AI gives you the guardrails, the transfer and the audit trail to do that deliberately — the
                regulatory obligations, and the decision about where exactly your line sits, stay with you and your compliance
                function.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                    <ClipboardCheck className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading text-lg text-hero-foreground">Sensible for an agent</h3>
                </div>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  Information and process, sourced from material you have already published and approved.
                </p>
                <ul className="mt-6 space-y-4">
                  {AGENT_HANDLES.map((item) => (
                    <li key={item} className="flex gap-3">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-2xl border border-blue-400/25 bg-blue-500/[0.07] p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/25 bg-blue-500/10">
                    <ShieldAlert className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading text-lg text-hero-foreground">Route to a licensed human</h3>
                </div>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  Anything requiring judgement, discretion or a licence. Fence these off in the flow builder before you go live.
                </p>
                <ul className="mt-6 space-y-4">
                  {HUMAN_TAKES_OVER.map((item) => (
                    <li key={item} className="flex gap-3">
                      <PhoneForwarded className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-foreground">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <p className="font-body mx-auto mt-8 max-w-3xl text-center text-base leading-relaxed text-hero-muted">
              Neither list is a rule we enforce for you and neither is exhaustive. They are the shape of a configuration you
              build, review with your compliance team, and test in the Voice Playground before a customer ever hears it.
            </p>
          </div>
        </section>

        {/* Handoff in practice — dialogue + numbered mechanics */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10 lg:p-14">
              <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
                <div>
                  <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                    Illustrative example
                  </p>
                  <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                    A document chase that turns into an advice question
                  </h2>
                  <p className="font-body mt-4 text-base text-hero-muted">
                    A made-up exchange, written to show the shape of the boundary. Not a transcript of a real customer, and not
                    a script we supply — you write yours.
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
                  <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                    What the platform did
                  </p>
                  <h3 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground">
                    How a handoff actually executes
                  </h3>

                  <ol className="mt-8 space-y-8">
                    {HANDOFF_STEPS.map((item) => (
                      <li key={item.step} className="flex gap-5">
                        <span className="font-heading shrink-0 text-sm tabular-nums text-brand-teal">{item.step}</span>
                        <div className="border-l border-white/10 pl-5">
                          <p className="font-heading text-base text-hero-foreground">{item.title}</p>
                          <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                        </div>
                      </li>
                    ))}
                  </ol>

                  <div className="mt-10 flex flex-wrap items-center gap-3">
                    <Button asChild variant="hero-outline" data-testid="button-financial-handoff-contact">
                      <Link href="/contact-sales">Walk through your rules with us</Link>
                    </Button>
                    <span className="font-body text-base text-hero-muted">Before you configure anything.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Comparison rows */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">What changes</p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The follow-up that never gets made is the expensive one
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Most of these calls are not hard. They are just numerous, repetitive and easy to postpone until the account has
                gone quiet or the applicant has given up.
              </p>
            </div>

            <div className="mt-14 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <div className="hidden grid-cols-[1fr_1.2fr_1.2fr] gap-6 border-b border-white/10 px-6 py-4 md:grid">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">Situation</p>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                  Worked by hand, eventually
                </p>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-brand-teal">
                  With a voice agent on it
                </p>
              </div>

              {BEFORE_AFTER.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-1 gap-4 border-b border-white/10 px-6 py-6 last:border-b-0 md:grid-cols-[1fr_1.2fr_1.2fr] md:gap-6"
                >
                  <p className="font-heading text-base text-hero-foreground">{row.label}</p>
                  <div>
                    <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted md:hidden">
                      Worked by hand, eventually
                    </p>
                    <p className="font-body mt-1 text-base leading-relaxed text-hero-muted md:mt-0">{row.manual}</p>
                  </div>
                  <div>
                    <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-brand-teal md:hidden">
                      With a voice agent on it
                    </p>
                    <div className="mt-1 flex gap-3 md:mt-0">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <p className="font-body text-base leading-relaxed text-hero-foreground">{row.agent}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* What it runs on — dense tile band */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,360px)_1fr] lg:gap-16">
              <div className="lg:sticky lg:top-28 lg:self-start">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Underneath it</p>
                <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  You keep your numbers, your CRM and your documents
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  Nothing here asks you to migrate your telephony or rebuild your systems of record. Bring a number, point the
                  knowledge base at what you have already published, draw the flow, and test it live in the browser before you
                  route a single real call to it.
                </p>
                <Button asChild variant="hero" size="xl" className="mt-8" data-testid="button-financial-platform-start">
                  <Link href="/register">
                    Build your first agent
                    <ArrowRight className="ml-1 h-4 w-4" />
                  </Link>
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {PLATFORM.map((item) => (
                  <div key={item.label} className="rounded-2xl border border-white/10 bg-slate-900/40 p-5">
                    <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    <p className="font-heading mt-4 text-base text-hero-foreground">{item.label}</p>
                    <p className="font-body mt-1 text-base leading-relaxed text-hero-muted">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Security, data and honesty */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Security and data
              </p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The controls are yours. So are the obligations.
              </h2>
              <p className="font-body mt-6 text-base leading-relaxed text-hero-muted sm:text-lg">
                Financial services is regulated differently in every market, product line and channel, and a product page is not
                going to settle that for you. What Atlas AI provides is machinery you operate deliberately: you write the script
                and the opening disclosure, you set the guardrails, you decide which turns a licensed human must own, and every
                call leaves a recording and a transcript you can go back to.
              </p>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                Licensing, consent, call-recording notice, data residency and retention for the calls you place stay with you and
                your counsel. We would rather have that conversation before you deploy than after. We also do not advertise
                certifications we have not completed — our{" "}
                <Link
                  href="/security"
                  className="font-medium text-blue-300 underline decoration-blue-400/40 underline-offset-4 transition-colors hover:text-blue-200"
                  data-testid="link-financial-security"
                >
                  security page
                </Link>{" "}
                says plainly what we do and do not hold, and we will walk your team through it before you commit to anything.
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
              <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
                <div className="flex gap-4">
                  <Activity className="mt-1 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                  <p className="font-body max-w-2xl text-base leading-relaxed text-hero-muted">
                    <span className="text-hero-foreground">A note on proof:</span> we are not filling this page with invented
                    logos, borrowed metrics or testimonials nobody gave. There are no financial-services case studies here yet —
                    the first ones go up only when a customer agrees to go on the record. If you would like to be one of them, or
                    you want your security and compliance questions answered before you commit to anything, start with a
                    conversation.
                  </p>
                </div>
                <Button
                  asChild
                  variant="hero-outline"
                  className="shrink-0"
                  data-testid="button-financial-case-studies-contact"
                >
                  <Link href="/contact-sales">Talk to sales</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-4xl">
            <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-blue-600/20 via-slate-900/40 to-slate-900/40 p-8 text-center sm:p-14">
              <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Start with one queue — the document chase, or the reminder list
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Build the flow, draw the line where advice begins, and test the whole thing live in the Voice Playground before a
                customer hears it. Bring your own Twilio numbers if you already have them.
              </p>
              <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
                <Button asChild variant="hero" size="xl" data-testid="button-financial-cta-register">
                  <Link href="/register">
                    Get started free
                    <ArrowRight className="ml-1 h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-financial-cta-contact-sales">
                  <Link href="/contact-sales">Contact sales</Link>
                </Button>
              </div>
              <p className="font-body mt-6 text-base text-hero-muted">
                Credit-based billing — one credit covers 60 seconds of call time, rounded up. Free and Pro plans, laid out on the{" "}
                <Link
                  href="/pricing"
                  className="font-medium text-blue-300 underline decoration-blue-400/40 underline-offset-4 transition-colors hover:text-blue-200"
                  data-testid="link-financial-pricing"
                >
                  pricing page
                </Link>
                .
              </p>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
