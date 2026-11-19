import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  Bot,
  CalendarCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardList,
  Database,
  FilePlus,
  FileText,
  Globe,
  Headphones,
  Lock,
  MessageSquare,
  Moon,
  Phone,
  PhoneForwarded,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  Workflow,
} from "lucide-react";

const painPoints = [
  {
    icon: Phone,
    title: "The phone rings during appointments",
    body: "Front-desk staff are already with a patient in the room when the line lights up. Calls queue, callers hang up.",
  },
  {
    icon: Moon,
    title: "Evenings and weekends go to voicemail",
    body: "Anyone who calls after closing either leaves a message nobody hears until Monday, or calls the practice down the street.",
  },
  {
    icon: CalendarClock,
    title: "No-shows quietly drain the schedule",
    body: "Reminder calls are the first thing dropped on a busy day, and empty chairs are the cost.",
  },
  {
    icon: ClipboardList,
    title: "Routine questions eat clinical time",
    body: "Hours, directions, what to bring, is my refill ready — repetitive calls that never needed a clinician.",
  },
];

const useCases = [
  {
    icon: CalendarCheck,
    title: "Appointment scheduling & reminders",
    body: "An agent answers, finds a slot, books it mid-call through a function call to your scheduling system, then confirms by SMS or email.",
    points: ["Book, reschedule, cancel", "Outbound reminder campaigns", "Confirmation over SMS, WhatsApp or email"],
  },
  {
    icon: ClipboardList,
    title: "Patient intake & pre-visit prep",
    body: "Collect the details you actually need before the visit — reason for the appointment, referral source, what to bring — and write them straight into your CRM.",
    points: ["Structured questions with guardrails", "Fields written back via tool calls", "Full transcript attached to the record"],
  },
  {
    icon: FilePlus,
    title: "Prescription-refill triage",
    body: "Take refill requests over the phone, capture the details in a consistent format, and route anything that needs a human to the right person.",
    points: ["Consistent capture every time", "Escalation rules you define", "Warm transfer to staff on request"],
  },
  {
    icon: Moon,
    title: "After-hours and overflow coverage",
    body: "One number can serve inbound and outbound. Point it at an agent overnight, on weekends, or only when the line is already busy.",
    points: ["24/7 pickup, no voicemail backlog", "Transfer to on-call when it matters", "Callbacks queued for the morning"],
  },
  {
    icon: CalendarClock,
    title: "No-show reduction & recalls",
    body: "Run outbound campaigns over a contact list to confirm tomorrow's schedule, chase lapsed recalls, and offer freed-up slots to the waitlist.",
    points: ["Campaigns over contact lists", "Confirm, reschedule, or release the slot", "Every outcome logged and reportable"],
  },
  {
    icon: CheckCircle2,
    title: "Insurance-verification pre-screening",
    body: "Ask the coverage questions up front so staff aren't untangling eligibility at the front desk while a waiting room fills up.",
    points: ["Scripted pre-screen questions", "Answers pushed to your systems", "Flag incomplete cases for follow-up"],
  },
];

const transcript = [
  { who: "agent", text: "Good evening, thanks for calling. The clinic is closed right now, but I can help you book — what can I do for you?" },
  { who: "caller", text: "Hi, I need to move my cleaning from Thursday to sometime next week." },
  { who: "agent", text: "Of course. Can I take the name the appointment is under and your date of birth?" },
  { who: "caller", text: "Sure — it's under Sam, and my date of birth is March fourth." },
  { who: "agent", text: "Thanks. I see Thursday at 2:15. I have Tuesday at 9:00 or Wednesday at 4:30 next week — do either of those work?" },
  { who: "caller", text: "Wednesday at 4:30, please." },
  { who: "agent", text: "Booked for Wednesday at 4:30, and I've released Thursday. I'll text you a confirmation now. Anything else?" },
];

const behindTheScenes = [
  {
    step: "01",
    title: "Recognises the intent",
    body: "The conversation flow you built in the drag-and-drop builder routes this call down the reschedule branch, inside the guardrails you set.",
  },
  {
    step: "02",
    title: "Looks up the appointment",
    body: "A function call runs mid-conversation against your scheduling system and returns the existing booking and open slots.",
  },
  {
    step: "03",
    title: "Books and releases",
    body: "The agent writes the new appointment, frees the old slot, and sends the confirmation over SMS, WhatsApp, or email.",
  },
  {
    step: "04",
    title: "Leaves a paper trail",
    body: "Recording, transcript, and outcome land in the built-in CRM and fire a webhook so your own systems stay in sync.",
  },
];

const platformRows = [
  {
    icon: Phone,
    label: "Your numbers, your carrier",
    body: "Connect your own Twilio account and import numbers you already own, or run on Twilio, Plivo, or a SIP trunk. One number can handle both inbound and outbound.",
  },
  {
    icon: Bot,
    label: "Two voice engines",
    body: "Build on ElevenLabs Conversational AI or the OpenAI Realtime API, and pick the voice that suits the practice.",
  },
  {
    icon: Workflow,
    label: "Visual flow builder",
    body: "Drag-and-drop conversation flows with guardrails, so the agent stays inside the script you approved.",
  },
  {
    icon: Database,
    label: "Knowledge base with RAG",
    body: "Add your website URL, documents, or plain text as sources, and the agent answers hours, services, and policy questions from them — update a source when the details change.",
  },
  {
    icon: PhoneForwarded,
    label: "Live tool calling",
    body: "Mid-call actions: book an appointment, transfer to a human, update the CRM, send an email or WhatsApp message.",
  },
  {
    icon: MessageSquare,
    label: "Omnichannel follow-up",
    body: "Voice, chat, SMS, email, and WhatsApp from the same agent, plus an embeddable website widget that talks through the browser mic.",
  },
  {
    icon: Activity,
    label: "Records and reporting",
    body: "Call recordings, transcripts, and analytics in one place, with webhooks, a REST API, and an MCP server when you want the data elsewhere.",
  },
  {
    icon: Globe,
    label: "30+ languages and accents",
    body: "Serve a multilingual patient list without staffing a separate line for each language.",
  },
];

const straightAnswers = [
  {
    q: "Is Atlas AI HIPAA certified?",
    a: "No. There is no such thing as a HIPAA certification, and we don't market ourselves as HIPAA compliant. HIPAA compliance is a property of how an organisation operates, not a badge a vendor hands you.",
  },
  {
    q: "So can a healthcare practice use it?",
    a: "That's a decision for you and your compliance advisors. You control what a flow collects, which teammates can open a record, and when records are deleted — and you decide whether that meets the obligations that apply to you.",
  },
  {
    q: "Who is responsible for the patient data?",
    a: "You are, as the covered entity or provider. Design your flows so agents collect only what you need, and talk to us before pointing anything that handles protected health information at production traffic.",
  },
];

const dataControls = [
  {
    icon: Trash2,
    title: "Delete what you no longer need",
    body: "Calls, recordings, transcripts, contacts, and knowledge-base sources can be removed from the dashboard or through the REST API.",
  },
  {
    icon: UserCheck,
    title: "Decide who can see it",
    body: "Team roles and per-section permissions decide which teammates can open recordings, transcripts, and contact records at all.",
  },
  {
    icon: FileText,
    title: "Collect only what the flow asks for",
    body: "The questions a flow asks and the fields it writes back are yours to design, so an agent never needs to request more than the task requires.",
  },
  {
    icon: Lock,
    title: "Your carrier account",
    body: "Bring your own Twilio account so the telephony leg runs under a provider relationship you already own.",
  },
];

export default function IndustryHealthcarePage() {
  return (
    <MarketingPageShell
      title="AI Voice Agents for Clinics & Healthcare Practices | Atlas AI"
      description="AI voice agents that answer the clinic phone: appointment scheduling and reminders, patient intake, refill triage, after-hours cover, and insurance pre-screening."
      keywords={[
        "AI voice agent healthcare",
        "medical appointment scheduling AI",
        "clinic answering service",
        "patient intake automation",
        "after hours medical answering",
        "no-show reduction calls",
        "healthcare voice AI",
      ]}
    >
      <div data-testid="page-industry-healthcare">
        <MarketingPageHero
          eyebrow="For healthcare"
          title="The clinic phone, answered every time"
          subtitle="Atlas AI voice agents pick up on the first ring — day, night, and weekend — to book appointments, take intake details, triage refill requests, and hand the calls that need a person straight to your team."
        />

        {/* Hero CTA + framing strip */}
        <section className="relative bg-transparent px-5 pt-10 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
              <Button asChild variant="hero" size="xl" data-testid="button-healthcare-hero-register">
                <Link href="/register">
                  Start free
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="button-healthcare-hero-sales">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>

            <div className="mx-auto mt-10 grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                { icon: Headphones, label: "Answers inbound and places outbound calls" },
                { icon: Sparkles, label: "Test it live in the Voice Playground first" },
                { icon: ShieldCheck, label: "Delete records on demand from the dashboard or API" },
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

        {/* Problem framing — two-column split */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-2 lg:gap-16">
              <div>
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  The bottleneck
                </p>
                <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  Every practice runs on one queue: the front desk
                </h2>
                <p className="font-body mt-5 text-base text-hero-muted sm:text-lg">
                  Scheduling, reminders, intake, refills, insurance questions and walk-ins all funnel through the same
                  two or three people. When the queue backs up, patients don&rsquo;t wait — they hang up and call
                  somewhere else.
                </p>
                <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                  A voice agent takes the repetitive half of that queue. It handles the calls that follow a script,
                  writes the results into your systems while it&rsquo;s still on the line, and transfers anything
                  clinical or unusual to a human — with the full transcript already captured.
                </p>
                <div className="mt-8">
                  <Button asChild variant="hero-outline" className="rounded-full" data-testid="button-healthcare-problem-sales">
                    <Link href="/contact-sales">
                      Map it to your practice
                      <ArrowRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>

              <div className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
                {painPoints.map((point) => (
                  <div key={point.title} className="flex items-start gap-4 p-6">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                      <point.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="font-heading text-base text-hero-foreground">{point.title}</h3>
                      <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{point.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Use cases grid */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Use cases
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Six jobs a clinic agent can take off the desk
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Start with one, then add the next. Each is a flow you build and approve — the agent does not improvise
                outside it.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {useCases.map((useCase) => (
                <div
                  key={useCase.title}
                  className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                    <useCase.icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{useCase.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{useCase.body}</p>
                  <ul className="mt-5 space-y-2 border-t border-white/10 pt-5">
                    {useCase.points.map((point) => (
                      <li key={point} className="flex items-start gap-2.5">
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                        <span className="font-body text-base text-hero-muted">{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Example call scenario */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Example call
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                What a 9pm reschedule sounds like
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                An illustrative call — the kind of thing a dental or GP practice might set up. It is a written example,
                not a recording of a real patient.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12">
              <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
                <div className="flex items-center gap-3 border-b border-white/10 px-6 py-4">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full border border-blue-400/20 bg-blue-500/10">
                    <Phone className="h-4 w-4 text-blue-300" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="font-heading text-sm text-hero-foreground">Inbound call &middot; after hours</p>
                    <p className="font-body text-xs text-hero-muted">Illustrative example &middot; not a real patient</p>
                  </div>
                </div>

                <div className="space-y-4 p-6">
                  {transcript.map((line, index) => (
                    <div
                      key={index}
                      className={line.who === "agent" ? "flex justify-start" : "flex justify-end"}
                    >
                      <div
                        className={
                          line.who === "agent"
                            ? "max-w-[85%] rounded-2xl rounded-tl-sm border border-blue-400/20 bg-blue-500/10 px-4 py-3"
                            : "max-w-[85%] rounded-2xl rounded-tr-sm border border-white/10 bg-slate-950/60 px-4 py-3"
                        }
                      >
                        <p className="font-body mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand-teal">
                          {line.who === "agent" ? "Agent" : "Caller"}
                        </p>
                        <p className="font-body text-base leading-relaxed text-hero-muted">{line.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="font-heading text-xl text-hero-foreground">What ran underneath</h3>
                <p className="font-body mt-3 text-base text-hero-muted">
                  Nothing in that call was improvised. Four things happened while the caller was still on the line.
                </p>

                <ol className="mt-8 space-y-4">
                  {behindTheScenes.map((item) => (
                    <li
                      key={item.step}
                      className="flex items-start gap-5 rounded-2xl border border-white/10 bg-slate-900/40 p-6"
                    >
                      <span className="font-heading text-2xl leading-none text-blue-300/70">{item.step}</span>
                      <div>
                        <h4 className="font-heading text-base text-hero-foreground">{item.title}</h4>
                        <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>

                <div className="mt-8 flex items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/40 p-5">
                  <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                  <p className="font-body text-base text-hero-muted">
                    Anything clinical, urgent, or off-script hits your escalation rule instead — a live transfer to the
                    on-call number, or a callback queued for the morning with the transcript attached.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Platform rows */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
              <div className="lg:sticky lg:top-24 lg:self-start">
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Under the hood
                </p>
                <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  Built on the phone system you already have
                </h2>
                <p className="font-body mt-5 text-base text-hero-muted sm:text-lg">
                  You don&rsquo;t need to port your main line to try this. Bring your own Twilio account, point one
                  number at an agent, and keep everything else exactly where it is.
                </p>
              </div>

              <div className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
                {platformRows.map((row) => (
                  <div key={row.label} className="grid grid-cols-1 gap-3 p-6 md:grid-cols-[240px_1fr] md:gap-6">
                    <div className="flex items-center gap-3">
                      <row.icon className="h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                      <h3 className="font-heading text-base text-hero-foreground">{row.label}</h3>
                    </div>
                    <p className="font-body text-base leading-relaxed text-hero-muted">{row.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Compliance & data handling */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Compliance &amp; data handling
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Straight talk about healthcare data
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Healthcare buyers get told a lot of comfortable things about compliance. Here is what is actually true
                of this platform.
              </p>
            </div>

            <div className="mt-12 rounded-2xl border border-blue-400/20 bg-slate-900/40 p-6 sm:p-8">
              <div className="flex items-start gap-4">
                <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-blue-300" aria-hidden="true" />
                <div>
                  <h3 className="font-heading text-lg text-hero-foreground">
                    We do not claim to be &ldquo;HIPAA certified&rdquo; or &ldquo;HIPAA compliant&rdquo;
                  </h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                    We also do not ship a self-serve retention policy engine or automated PII redaction, so we are not
                    going to claim one. What you have today is deletion you perform on the records you choose, from the
                    dashboard or the REST API, role-based access to those records, and control over what each flow
                    collects in the first place. Meeting HIPAA — or GDPR, or any other regime that applies where you
                    practise — remains your responsibility as the provider. Review the controls with your own compliance
                    advisors, and speak to us before running protected health information through a production agent.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2">
              {dataControls.map((control) => (
                <div key={control.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <control.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading mt-4 text-base text-hero-foreground">{control.title}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{control.body}</p>
                </div>
              ))}
            </div>

            <div className="mt-12 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {straightAnswers.map((item) => (
                <div key={item.q} className="p-6 sm:p-8">
                  <h3 className="font-heading text-base text-hero-foreground">{item.q}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.a}</p>
                </div>
              ))}
            </div>

            <p className="font-body mt-8 text-center text-sm text-hero-muted">
              This page describes product capabilities. It is not legal advice.
            </p>
          </div>
        </section>

        {/* Honest empty state + closing CTA */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl rounded-2xl border border-white/10 bg-slate-900/40 p-6 text-center sm:p-8">
              <Users className="mx-auto h-6 w-6 text-brand-teal" aria-hidden="true" />
              <h2 className="font-heading mt-4 text-xl text-hero-foreground">
                No healthcare case studies here yet
              </h2>
              <p className="font-body mx-auto mt-3 max-w-xl text-base leading-relaxed text-hero-muted">
                We would rather show you an empty section than invent a clinic that doesn&rsquo;t exist. We&rsquo;re
                writing our first healthcare stories with practices running Atlas AI now — if you&rsquo;d like yours to
                be one of them, tell us what you&rsquo;re building.
              </p>
              <Button asChild variant="hero-outline" className="mt-6 rounded-full" data-testid="button-healthcare-case-study-sales">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>

            <div className="mx-auto mt-16 max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-slate-900/70 to-slate-900/30 p-8 text-center sm:p-12">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Get started
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Try it on one number before you change anything
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Build a scheduling agent, test it live in the Voice Playground from your browser, then point an
                after-hours number at it. Billing is credit-based — one credit covers 60 seconds of call time, rounded
                up — and there&rsquo;s a free plan to start on.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-healthcare-cta-register">
                  <Link href="/register">
                    Start free
                    <ArrowRight className="ml-1 h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-healthcare-cta-sales">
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
