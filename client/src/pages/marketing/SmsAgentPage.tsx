import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  ArrowRightLeft,
  BarChart3,
  Bot,
  Calendar,
  Check,
  Clock,
  Code,
  FileText,
  Languages,
  MessageCircle,
  MessageSquare,
  Phone,
  PhoneMissed,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Workflow,
} from "lucide-react";

const capabilities = [
  {
    icon: ArrowRightLeft,
    title: "Two-way conversations",
    body:
      "Texting is not broadcast. The agent sends, the customer replies, and the agent reads that reply and answers — confirming, rescheduling, or handing the thread to a human when it needs one.",
  },
  {
    icon: Workflow,
    title: "Triggered from a call or a flow",
    body:
      "Send a message as a tool call in the middle of a live conversation, or as a step in the drag-and-drop flow builder. The caller hangs up and the text is already on their phone.",
  },
  {
    icon: FileText,
    title: "Templates with merge fields",
    body:
      "Write the message once with placeholders for name, date, time, or any field on the contact. Every send is personalised from your contact list or CRM record.",
  },
  {
    icon: Users,
    title: "Runs over contact lists",
    body:
      "The same lists that power outbound calling campaigns can drive messaging — reminders for tomorrow's bookings, follow-ups for everyone the agent could not reach.",
  },
  {
    icon: Languages,
    title: "30+ languages",
    body:
      "Write templates in the language your customer speaks, matching the language your voice agent already uses on the phone.",
  },
  {
    icon: BarChart3,
    title: "Logged like everything else",
    body:
      "Messages and replies land in the CRM record next to the call recordings and transcripts, so one timeline shows the whole relationship.",
  },
];

const steps = [
  {
    number: "01",
    icon: Phone,
    title: "Something happens",
    body:
      "A call ends. A caller is missed. A booking is made. A flow reaches a branch. Any of these can be the trigger.",
  },
  {
    number: "02",
    icon: Sparkles,
    title: "The template fills in",
    body:
      "Merge fields pull the customer's name, the appointment time, the reference number — whatever the message needs from the contact record.",
  },
  {
    number: "03",
    icon: Send,
    title: "The message goes out",
    body:
      "Delivered through the messaging provider connected to your workspace. WhatsApp goes out over the WhatsApp Business API, so the templates available to you are the ones your account has had approved.",
  },
  {
    number: "04",
    icon: MessageSquare,
    title: "The reply is handled",
    body:
      "The agent reads what comes back, answers, updates the record, books or cancels, or transfers the thread to a person.",
  },
];

const automations = [
  {
    icon: Calendar,
    label: "Appointment reminder",
    when: "24 hours before a booking",
    template:
      "Hi {{first_name}}, reminder of your appointment on {{date}} at {{time}}. Reply C to confirm or R to reschedule.",
    outcome:
      "A reply of \"C\" marks the booking confirmed. \"R\" hands the customer to the agent, which offers the next open slots and rebooks.",
  },
  {
    icon: PhoneMissed,
    label: "Missed-call follow-up",
    when: "Immediately after an unanswered call",
    template:
      "Sorry we missed you — this is {{business_name}}. Reply here and we'll help, or call us back any time.",
    outcome:
      "The conversation keeps going in text instead of dying at voicemail. The customer's answer is logged against the original call.",
  },
  {
    icon: Check,
    label: "Confirmation and details",
    when: "The moment a call finishes",
    template:
      "You're booked for {{date}} at {{time}}. Address: {{location}}. Reply CHANGE if you need a different time.",
    outcome:
      "The details the agent said out loud are also in writing, so nobody has to remember an address from a phone call.",
  },
];

const stackRows = [
  {
    icon: Bot,
    title: "Voice agents",
    body:
      "The same agent that answers the phone can send the text, using the knowledge base it already answers from.",
  },
  {
    icon: Workflow,
    title: "Flow builder",
    body: "Drop a message step into any branch of a conversation flow, with the same guardrails as the rest of the flow.",
  },
  {
    icon: Clock,
    title: "Appointments and transfers",
    body:
      "Messaging sits alongside the other mid-call tools: book an appointment, transfer to a human, update the CRM, send an email.",
  },
  {
    icon: Code,
    title: "REST API and webhooks",
    body:
      "Trigger a flow from your own systems over the REST API, and get events back by webhook, so a message step can be driven by whatever already runs your business.",
  },
];

export default function SmsAgentPage() {
  return (
    <MarketingPageShell
      title="SMS Agent — Two-Way Texting for Reminders and Follow-Ups | Atlas AI"
      description="Send reminders, confirmations and follow-ups by SMS or WhatsApp, triggered automatically from a call or flow. Two-way replies handled by the same AI agent."
      keywords={[
        "SMS agent",
        "AI text message agent",
        "appointment reminder SMS",
        "missed call text back",
        "two-way SMS automation",
        "WhatsApp business automation",
        "voice agent SMS follow-up",
      ]}
    >
      <div data-testid="page-sms-agent">
        <MarketingPageHero
          eyebrow="SMS Agent"
          title="The follow-up text your team keeps meaning to send"
          subtitle="Two-way texting for reminders, confirmations and follow-ups at scale — fired automatically from a call or a flow, with replies handled by the same agent that answers your phone."
        />

        {/* ---------- CTA strip ---------- */}
        <section className="relative bg-transparent px-5 pt-12 sm:px-6" aria-label="Get started">
          <div className="mx-auto max-w-3xl">
            <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
              <Button asChild variant="hero" size="xl" data-testid="cta-hero-start-free">
                <Link href="/register">
                  Start free
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="cta-hero-talk-to-sales">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>

            <ul className="mt-8 flex flex-wrap justify-center gap-2">
              {["Two-way replies", "Fires from a live call", "SMS and WhatsApp", "30+ languages"].map((chip) => (
                <li
                  key={chip}
                  className="font-body rounded-full border border-white/10 bg-slate-900/40 px-4 py-2 text-base text-hero-muted"
                >
                  {chip}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ---------- Capabilities ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Capabilities
              </p>
              <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Messaging that behaves like an agent, not a mail merge
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                The SMS agent is part of the same omnichannel workspace as voice, chat, email and WhatsApp — so a text is
                one more thing an agent can do, not a separate tool your team has to remember to open.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {capabilities.map(({ icon: Icon, title, body }) => (
                <div
                  key={title}
                  className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                    <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{title}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- How a message gets sent (numbered steps) ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10">
              <div className="max-w-2xl">
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  How it fires
                </p>
                <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  From a moment in a call to a message on a phone
                </h2>
              </div>

              <ol className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-4">
                {steps.map(({ number, icon: Icon, title, body }) => (
                  <li key={number} className="relative border-t border-white/10 pt-6">
                    <div className="flex items-center gap-3">
                      <span className="font-heading text-sm tracking-[0.2em] text-brand-teal">{number}</span>
                      <Icon className="h-4 w-4 text-hero-muted" aria-hidden="true" />
                    </div>
                    <h3 className="font-heading mt-4 text-lg text-hero-foreground">{title}</h3>
                    <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{body}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* ---------- Common automations ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Common automations
              </p>
              <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Three messages most teams want on day one
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Generic starting points, not customer case studies — the wording, timing and reply keywords are yours to
                change. A dental clinic, a repair shop and a lettings agency would each write these differently.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
              {automations.map(({ icon: Icon, label, when, template, outcome }) => (
                <div
                  key={label}
                  className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                      <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </div>
                    <h3 className="font-heading text-lg text-hero-foreground">{label}</h3>
                  </div>

                  <p className="font-body mt-4 text-sm uppercase tracking-[0.12em] text-hero-muted">Trigger</p>
                  <p className="font-body mt-1 text-base text-hero-foreground">{when}</p>

                  <div className="mt-5 rounded-2xl rounded-bl-sm border border-blue-400/20 bg-blue-500/10 p-4">
                    <p className="font-body break-words text-base leading-relaxed text-hero-foreground">{template}</p>
                  </div>

                  <p className="font-body mt-5 text-base leading-relaxed text-hero-muted">{outcome}</p>
                </div>
              ))}
            </div>

            <p className="font-body mt-8 max-w-3xl text-base leading-relaxed text-hero-muted">
              Values in double braces are merge fields, filled per contact at send time from your list or CRM record.
            </p>
          </div>
        </section>

        {/* ---------- WhatsApp (two-column split) ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
              <div>
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  WhatsApp
                </p>
                <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  The same automations, on the app your customers already use
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  In many markets a reminder is far more likely to be read on WhatsApp than in an SMS inbox. Atlas AI
                  treats WhatsApp as another channel on the same agent — the trigger, the merge fields and the reply
                  handling all work the way they do for SMS.
                </p>

                <ul className="mt-8 space-y-4">
                  {[
                    "Business-initiated messages use pre-approved templates, so reminders and confirmations are written as templates with merge fields.",
                    "When the customer replies, the agent answers in the thread rather than starting a new one.",
                    "A mid-call tool can send a WhatsApp message the same way it sends an SMS or an email.",
                    "Threads are logged to the contact record next to calls, transcripts and recordings.",
                  ].map((point) => (
                    <li key={point} className="flex gap-3">
                      <Check className="mt-1 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3 border-b border-white/10 pb-5">
                  <MessageCircle className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <p className="font-heading text-base text-hero-foreground">Template, then conversation</p>
                </div>

                <div className="mt-6 space-y-4">
                  <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-white/10 bg-slate-900/60 p-4">
                    <p className="font-body text-base leading-relaxed text-hero-foreground">
                      Hi {"{{first_name}}"}, your service is booked for {"{{date}}"} at {"{{time}}"}. Reply here if
                      anything changes.
                    </p>
                    <p className="font-body mt-2 text-xs uppercase tracking-[0.12em] text-hero-muted">
                      Approved template · sent by the agent
                    </p>
                  </div>

                  <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm border border-blue-400/20 bg-blue-500/10 p-4">
                    <p className="font-body text-base leading-relaxed text-hero-foreground">
                      Can we make it later that day?
                    </p>
                    <p className="font-body mt-2 text-xs uppercase tracking-[0.12em] text-hero-muted">Customer reply</p>
                  </div>

                  <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-white/10 bg-slate-900/60 p-4">
                    <p className="font-body text-base leading-relaxed text-hero-foreground">
                      Yes — {"{{time_option_a}}"} or {"{{time_option_b}}"} are free. Which suits you?
                    </p>
                    <p className="font-body mt-2 text-xs uppercase tracking-[0.12em] text-hero-muted">
                      Free-form reply · agent checks the calendar tool
                    </p>
                  </div>
                </div>

                <p className="font-body mt-6 border-t border-white/10 pt-5 text-base leading-relaxed text-hero-muted">
                  Illustrative example. WhatsApp template approval is handled by Meta through your messaging provider,
                  so the templates you can send depend on what your account has approved.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Works with the rest of the platform (rows) ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              Part of the platform
            </p>
            <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
              Messaging is not a bolt-on
            </h2>

            <div className="mt-10 divide-y divide-white/10 border-y border-white/10">
              {stackRows.map(({ icon: Icon, title, body }) => (
                <div key={title} className="flex flex-col gap-4 py-6 sm:flex-row sm:items-start sm:gap-8">
                  <div className="flex shrink-0 items-center gap-3 sm:w-64">
                    <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    <h3 className="font-heading text-lg text-hero-foreground">{title}</h3>
                  </div>
                  <p className="font-body text-base leading-relaxed text-hero-muted">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Compliance note ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-3xl">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10">
              <div className="flex items-center gap-3">
                <ShieldCheck className="h-6 w-6 text-brand-teal" aria-hidden="true" />
                <h2 className="font-heading text-2xl text-hero-foreground sm:text-3xl">
                  Consent and opt-out are yours to own
                </h2>
              </div>

              <div className="mt-6 space-y-5">
                <p className="font-body text-base leading-relaxed text-hero-muted">
                  Atlas AI gives you the tools to send messages. It does not decide who you are allowed to message. Where
                  you operate, the rules on consent, opt-out handling, sender registration, message content and the hours
                  you may send in are set by regulators and carriers — and following them is your responsibility as the
                  sender.
                </p>

                <ul className="space-y-3">
                  {[
                    "Collect and keep a record of opt-in before you message a contact.",
                    "Honour opt-out replies such as STOP, and keep those contacts out of later sends.",
                    "Follow your local rules on sender registration and on when messages may be sent.",
                    "Say who you are in the message, and keep the content in line with what the contact agreed to receive.",
                  ].map((item) => (
                    <li key={item} className="flex gap-3">
                      <Check className="mt-1 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>

                <p className="font-body rounded-xl border border-white/10 bg-slate-900/60 p-5 text-base leading-relaxed text-hero-muted">
                  This is a factual summary of how the responsibility is divided, not legal advice. Requirements differ by
                  country, industry and message type, so check your own obligations — or ask a qualified adviser — before
                  you start sending.
                </p>
              </div>
            </div>

            <div className="mt-8 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <div className="flex items-center gap-3">
                <Smartphone className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <h3 className="font-heading text-lg text-hero-foreground">On throughput and per-message cost</h3>
              </div>
              <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                We are not going to print a single delivery rate or per-message price here, because neither is ours to
                promise — both depend on your messaging provider, your destination countries and your registration
                status. If you want real numbers for your own routes and volumes, we will walk through them with you.
              </p>
              <Button asChild variant="hero-outline" className="mt-6" data-testid="cta-compliance-talk-to-sales">
                <Link href="/contact-sales">
                  Get numbers for your setup
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        </section>

        {/* ---------- Final CTA ---------- */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-blue-600/20 via-slate-900/40 to-slate-900/40 p-8 text-center sm:p-14">
              <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Add texting to the agent already answering your phone
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Build an agent, wire a message step into the flow, and test the whole thing from the browser before a
                single customer sees it.
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
                <Button asChild variant="hero" size="xl" data-testid="cta-footer-start-free">
                  <Link href="/register">
                    Start free
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="cta-footer-talk-to-sales">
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
