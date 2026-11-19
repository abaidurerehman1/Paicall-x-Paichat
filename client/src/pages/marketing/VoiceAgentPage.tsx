import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  ArrowRightLeft,
  AudioLines,
  BookOpen,
  Building2,
  Calendar,
  Check,
  Clock,
  FileText,
  Globe,
  Headphones,
  Heart,
  Languages,
  Mic,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PlayCircle,
  Server,
  Sparkles,
  Wrench,
  Zap,
} from "lucide-react";

const capabilities = [
  {
    icon: Zap,
    title: "Sub-second turn-taking",
    body:
      "Audio streams in both directions for the whole call instead of being batched into request-and-response chunks. The agent starts forming its reply while you are still finishing your sentence, so the gap between speakers stays conversational.",
  },
  {
    icon: AudioLines,
    title: "Barge-in that actually stops",
    body:
      "Interrupt mid-sentence and the agent stops talking, discards the rest of the reply, and listens. No talking over the caller, no waiting for a scripted paragraph to finish before you can correct it.",
  },
  {
    icon: Languages,
    title: "30+ languages and accents",
    body:
      "Run the same agent in the languages your customers actually call in. Voice and language availability differs by engine, so the picker shows you what each one supports before you commit.",
  },
  {
    icon: Wrench,
    title: "Live tool calls mid-call",
    body:
      "The agent can book an appointment, look something up, update your CRM, or fire an email or WhatsApp message while the caller is still on the line — then speak the result back instead of promising a follow-up.",
  },
  {
    icon: ArrowRightLeft,
    title: "Warm transfer to a human",
    body:
      "When a call needs a person, the agent hands it off to a real number instead of dead-ending. Set the conditions in the flow builder and the transfer becomes just another step the agent can take.",
  },
  {
    icon: BookOpen,
    title: "Grounded in your knowledge base",
    body:
      "Answers come from a RAG knowledge base that can auto-sync from your website or docs, so when the pricing page changes the agent stops quoting last quarter's numbers.",
  },
];

const callSteps = [
  {
    step: "01",
    title: "The call connects",
    body:
      "An inbound call arrives on a number bound to your agent, or an outbound campaign dials a contact from your list. Telephony runs on Twilio or Plivo — including your own Twilio account and numbers you already own — or over a SIP trunk.",
  },
  {
    step: "02",
    title: "Audio starts streaming",
    body:
      "The caller's audio streams straight to the voice engine you picked, ElevenLabs Conversational AI or the OpenAI Realtime API. Nothing waits for the caller to stop speaking before processing begins.",
  },
  {
    step: "03",
    title: "The agent reasons and speaks",
    body:
      "Your system prompt, conversation flow, and knowledge base shape the reply. Guardrails in the flow builder keep the agent inside the topics you allowed instead of improvising its way into a promise you can't keep.",
  },
  {
    step: "04",
    title: "Tools fire in the middle of the sentence",
    body:
      "If the turn needs real data or a real action, the agent calls a function: check a calendar, write to the CRM, send a confirmation. The result comes back into the conversation and gets spoken aloud.",
  },
  {
    step: "05",
    title: "Escalate, or finish the job",
    body:
      "The agent either completes the task itself or transfers to a human on a real phone number. Either way the caller never sits in a loop waiting for an option that does not exist.",
  },
  {
    step: "06",
    title: "The call becomes a record",
    body:
      "The recording, transcript, and structured outcome land in your dashboard and CRM. Webhooks and the REST API push the same data anywhere else you keep it.",
  },
];

const engineRows = [
  {
    label: "What it is",
    elevenlabs: "ElevenLabs Conversational AI — a conversational stack built around ElevenLabs' speech synthesis.",
    openai: "OpenAI Realtime API — a speech-to-speech model that takes audio in and produces audio out directly.",
  },
  {
    label: "Voice selection",
    elevenlabs: "A large voice library to pick from, with the expressive, production-grade delivery ElevenLabs is known for.",
    openai: "A smaller set of built-in voices supplied by OpenAI, tuned for natural conversational delivery.",
  },
  {
    label: "Interruption handling",
    elevenlabs: "Supported — the agent stops on barge-in and listens.",
    openai: "Supported — the agent stops on barge-in and listens.",
  },
  {
    label: "Function / tool calling",
    elevenlabs: "Supported mid-call, wired to the same tools you configure in Atlas AI.",
    openai: "Supported mid-call, wired to the same tools you configure in Atlas AI.",
  },
  {
    label: "Language coverage",
    elevenlabs: "Broad multilingual coverage; the exact list is shown per voice in the app.",
    openai: "Broad multilingual coverage; the exact list is shown per voice in the app.",
  },
  {
    label: "Connection style",
    elevenlabs: "Runs over Twilio, Plivo, or an ElevenLabs SIP trunk.",
    openai: "Runs over Twilio, Plivo, or an OpenAI SIP connection.",
  },
  {
    label: "Reach for it when",
    elevenlabs: "Voice character matters most — brand-specific delivery, a wide catalogue of voices to audition.",
    openai: "You want one model handling audio and reasoning end to end, in a single speech-to-speech hop.",
  },
];

const useCases = [
  {
    icon: Heart,
    title: "Clinics and practices",
    body: "A dental clinic might let the agent take booking calls after hours, check the calendar live, and text a confirmation.",
  },
  {
    icon: Building2,
    title: "Restaurants and hospitality",
    body: "A restaurant might answer every line during service, take reservations, and read back today's actual specials from the knowledge base.",
  },
  {
    icon: PhoneOutgoing,
    title: "Outbound qualification",
    body: "A sales team might dial a contact list, qualify against a script, and pass only the interested callers to a rep.",
  },
  {
    icon: Headphones,
    title: "Front-line support",
    body: "A support desk might resolve the repeated questions from documentation and warm-transfer anything that needs judgement.",
  },
  {
    icon: Calendar,
    title: "Reminders and follow-ups",
    body: "A services business might run reminder campaigns that can actually reschedule on the call instead of leaving a voicemail.",
  },
  {
    icon: PhoneIncoming,
    title: "Overflow and after-hours",
    body: "Any team might point the overflow line at an agent so the calls that arrive at 9pm still get answered.",
  },
];

const afterCall = [
  "Full call recording, stored and playable from the dashboard",
  "Searchable transcript of both sides of the conversation",
  "Analytics across calls, campaigns, and agents",
  "Contacts and outcomes written into the built-in CRM",
  "Webhooks for anything you want to trigger downstream",
  "REST API and an MCP server for programmatic access",
];

export default function VoiceAgentPage() {
  return (
    <MarketingPageShell
      title="AI Voice Agent — Human-Sounding Phone Calls | Atlas AI"
      description="Atlas AI voice agents answer and place real phone calls with sub-second turn-taking, barge-in, 30+ languages, live tool calls, and warm transfer to a human."
      keywords={[
        "ai voice agent",
        "ai phone agent",
        "conversational ai voice",
        "elevenlabs conversational ai",
        "openai realtime api",
        "inbound call automation",
        "outbound calling ai",
        "ai receptionist",
      ]}
    >
      <section className="relative bg-transparent" data-testid="voice-agent-page">
        <MarketingPageHero
          eyebrow="Voice Agent"
          title="Phone agents people actually finish a conversation with"
          subtitle="Real calls, in and out, on your own numbers. Sub-second turn-taking, interruptions that land, live tool calls mid-conversation, and a clean handoff to a human when the call needs one."
        />
      </section>

      {/* Hero CTA + signal strip */}
      <section className="relative bg-transparent px-5 pb-20 pt-2 sm:px-6 lg:pb-24">
        <div className="mx-auto max-w-[1320px]">
          <div className="flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
            <Button variant="hero" size="xl" className="w-full gap-2 sm:w-auto sm:min-w-[200px]" asChild>
              <Link href="/register" data-testid="button-voice-agent-hero-register">
                Build a voice agent free <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button variant="hero-outline" size="xl" className="w-full sm:w-auto sm:min-w-[200px]" asChild>
              <Link href="/contact-sales" data-testid="button-voice-agent-hero-sales">
                Talk to sales
              </Link>
            </Button>
          </div>

          <div className="mt-14 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { icon: Sparkles, label: "Voice engines", value: "ElevenLabs + OpenAI Realtime" },
              { icon: Phone, label: "Telephony", value: "Twilio, Plivo, or your own SIP trunk" },
              { icon: Globe, label: "Languages", value: "30+ languages and accents" },
              { icon: Clock, label: "Billing", value: "1 credit = 60 seconds, rounded up" },
            ].map((item) => (
              <div key={item.label} className="bg-slate-900/60 p-6">
                <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <p className="font-body mt-4 text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                  {item.label}
                </p>
                <p className="font-heading mt-2 text-base text-hero-foreground">{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capabilities grid */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="max-w-3xl">
            <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              What the agent can do
            </p>
            <h2 className="font-heading text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
              Built for the parts of a phone call that usually give the bot away
            </h2>
            <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
              Most automated calls fail in the same handful of moments: the pause before the reply, the inability to be
              interrupted, the promise to &ldquo;have someone call you back.&rdquo; These are the parts we built for.
            </p>
          </div>

          <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {capabilities.map((item) => (
              <div key={item.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                  <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </div>
                <h3 className="font-heading mt-5 text-lg text-hero-foreground">{item.title}</h3>
                <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How a call flows — sticky heading + numbered steps */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
            <div className="lg:sticky lg:top-28 lg:self-start">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Anatomy of a call
              </p>
              <h2 className="font-heading text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                What happens between the ring and the transcript
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                Every call follows the same path, whether it came in to your main line or went out from a campaign. One
                number can serve both directions.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <span className="font-body inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-900/60 px-4 py-2 text-sm text-hero-muted">
                  <PhoneIncoming className="h-4 w-4 text-brand-teal" aria-hidden="true" /> Inbound
                </span>
                <span className="font-body inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-900/60 px-4 py-2 text-sm text-hero-muted">
                  <PhoneOutgoing className="h-4 w-4 text-brand-teal" aria-hidden="true" /> Outbound campaigns
                </span>
                <span className="font-body inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-900/60 px-4 py-2 text-sm text-hero-muted">
                  <Server className="h-4 w-4 text-brand-teal" aria-hidden="true" /> SIP trunks
                </span>
              </div>
            </div>

            <ol className="relative space-y-0 border-l border-white/10 pl-8 sm:pl-10">
              {callSteps.map((item) => (
                <li key={item.step} className="relative pb-10 last:pb-0">
                  <span
                    className="font-body absolute -left-[41px] flex h-[34px] w-[34px] items-center justify-center rounded-full border border-white/10 bg-slate-900 text-xs font-semibold text-brand-teal sm:-left-[51px]"
                    aria-hidden="true"
                  >
                    {item.step}
                  </span>
                  <h3 className="font-heading text-lg text-hero-foreground">{item.title}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* Turn-taking split with illustrative transcript */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <div>
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Turn-taking
              </p>
              <h2 className="font-heading text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                A conversation, not a walkie-talkie
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                Older phone bots take turns like radios: you speak, you stop, it thinks, it recites. Real callers do not
                wait their turn. They cut in, change their mind halfway through a sentence, and add a detail after they
                have already finished asking.
              </p>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                Because audio streams continuously in both directions, the agent can be interrupted at any point, drop
                the rest of what it was going to say, and pick up from what it just heard. Below is an illustrative
                exchange — not a recording of a real customer.
              </p>
              <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3">
                {["Streaming audio both ways", "Interrupt at any point", "No fixed script recitation"].map((point) => (
                  <span key={point} className="font-body inline-flex items-center gap-2 text-sm text-hero-muted">
                    <Check className="h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    {point}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <div className="flex items-center gap-3 border-b border-white/10 pb-4">
                <Activity className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                <span className="font-body text-sm text-hero-muted">Illustrative exchange</span>
              </div>
              <div className="mt-6 space-y-5">
                <div className="flex gap-3">
                  <Mic className="mt-1 h-4 w-4 shrink-0 text-hero-muted" aria-hidden="true" />
                  <div>
                    <p className="font-body text-xs uppercase tracking-[0.16em] text-hero-muted">Caller</p>
                    <p className="font-body mt-1 text-base text-hero-foreground">
                      Hi, I wanted to book something for Thursday — actually no, make it Friday morning.
                    </p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <AudioLines className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                  <div>
                    <p className="font-body text-xs uppercase tracking-[0.16em] text-brand-teal">Agent</p>
                    <p className="font-body mt-1 text-base text-hero-foreground">
                      Friday morning it is. I have 9:30 or 11:15 open&mdash;
                    </p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <Mic className="mt-1 h-4 w-4 shrink-0 text-hero-muted" aria-hidden="true" />
                  <div>
                    <p className="font-body text-xs uppercase tracking-[0.16em] text-hero-muted">Caller</p>
                    <p className="font-body mt-1 text-base text-hero-foreground">
                      Eleven fifteen, that works.
                    </p>
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-blue-500/5 p-4">
                  <p className="font-body flex items-center gap-2 text-xs uppercase tracking-[0.16em] text-brand-teal">
                    <Wrench className="h-3.5 w-3.5" aria-hidden="true" /> Tool call
                  </p>
                  <p className="font-body mt-2 text-sm text-hero-muted">
                    book_appointment — runs while the caller is still on the line
                  </p>
                </div>
                <div className="flex gap-3">
                  <AudioLines className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                  <div>
                    <p className="font-body text-xs uppercase tracking-[0.16em] text-brand-teal">Agent</p>
                    <p className="font-body mt-1 text-base text-hero-foreground">
                      Booked for Friday at 11:15. I&rsquo;ve sent the confirmation to your phone.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Engine comparison */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="max-w-3xl">
            <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              Two engines
            </p>
            <h2 className="font-heading text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
              ElevenLabs or OpenAI Realtime — the engine is a setting on the agent
            </h2>
            <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
              Both are supported first-class. Neither is a downgrade. Pick per agent based on the trade-offs below, and
              use the Voice Playground to hear the difference before a real caller does.
            </p>
          </div>

          <div className="mt-14 overflow-hidden rounded-2xl border border-white/10">
            <div className="hidden grid-cols-[minmax(0,0.7fr)_minmax(0,1.15fr)_minmax(0,1.15fr)] border-b border-white/10 bg-slate-900/60 md:grid">
              <div className="p-5" />
              <div className="border-l border-white/10 p-5">
                <p className="font-heading text-base text-hero-foreground">ElevenLabs Conversational AI</p>
              </div>
              <div className="border-l border-white/10 p-5">
                <p className="font-heading text-base text-hero-foreground">OpenAI Realtime API</p>
              </div>
            </div>

            {engineRows.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-1 border-b border-white/10 last:border-b-0 md:grid-cols-[minmax(0,0.7fr)_minmax(0,1.15fr)_minmax(0,1.15fr)]"
              >
                <div className="bg-slate-900/60 p-5">
                  <p className="font-body text-sm font-semibold uppercase tracking-[0.14em] text-hero-muted">
                    {row.label}
                  </p>
                </div>
                <div className="border-t border-white/10 bg-slate-900/30 p-5 md:border-l md:border-t-0">
                  <p className="font-body text-xs uppercase tracking-[0.16em] text-brand-teal md:hidden">ElevenLabs</p>
                  <p className="font-body mt-1 text-base leading-relaxed text-hero-muted md:mt-0">{row.elevenlabs}</p>
                </div>
                <div className="border-t border-white/10 bg-slate-900/30 p-5 md:border-l md:border-t-0">
                  <p className="font-body text-xs uppercase tracking-[0.16em] text-brand-teal md:hidden">
                    OpenAI Realtime
                  </p>
                  <p className="font-body mt-1 text-base leading-relaxed text-hero-muted md:mt-0">{row.openai}</p>
                </div>
              </div>
            ))}
          </div>

          <p className="font-body mt-6 text-sm text-hero-muted">
            Voice and language availability differs between the two engines and changes as each provider ships updates.
            The current list for your account is always shown in the voice picker in-app.
          </p>
        </div>
      </section>

      {/* After the call — prose + checklist split */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10 lg:p-14">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
              <div>
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  After the call
                </p>
                <h2 className="font-heading text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                  A call you can review is a call you can improve
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  Voice agents get better by listening to what went wrong. Every call leaves behind a recording and a
                  transcript you can read, so when an agent misroutes a question you can find the exact turn, fix the
                  prompt or the knowledge base, and test the change in the Voice Playground before it goes back on the
                  line.
                </p>
                <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                  <Button variant="hero-outline" size="lg" className="rounded-full" asChild>
                    <Link href="/register" data-testid="button-voice-agent-playground">
                      <PlayCircle className="mr-2 h-4 w-4" aria-hidden="true" />
                      Try the Voice Playground
                    </Link>
                  </Button>
                </div>
              </div>

              <ul className="grid grid-cols-1 gap-4 self-center sm:grid-cols-2 lg:grid-cols-1">
                {afterCall.map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/10 bg-blue-500/10">
                      <Check className="h-3.5 w-3.5 text-brand-teal" aria-hidden="true" />
                    </span>
                    <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Use-case strip */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="max-w-3xl">
            <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              Where it fits
            </p>
            <h2 className="font-heading text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
              Shapes of work a voice agent takes on
            </h2>
            <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
              These are generic illustrations of how teams tend to deploy phone agents, not case studies. We are
              publishing our first real customer stories soon — if you want yours to be one of them, talk to sales.
            </p>
          </div>

          <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {useCases.map((item) => (
              <div
                key={item.title}
                className="flex items-start gap-4 rounded-2xl border border-white/10 bg-slate-900/40 p-6"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                  <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="font-heading text-base text-hero-foreground">{item.title}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-col items-start gap-4 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <FileText className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
              <p className="font-body text-base text-hero-muted">
                We publish results only once we have real, permissioned customer numbers to publish. Nothing on this
                page is a stand-in for one.
              </p>
            </div>
            <Button variant="hero-outline" className="shrink-0 rounded-full" asChild>
              <Link href="/contact-sales" data-testid="button-voice-agent-case-study">
                Be a case study
              </Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="relative overflow-hidden bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div
          className="pointer-events-none absolute left-1/2 top-1/3 h-[320px] w-[320px] -translate-x-1/2 rounded-full bg-blue-500/[0.06] blur-[110px]"
          aria-hidden="true"
        />
        <div className="relative z-10 mx-auto max-w-3xl text-center">
          <h2 className="font-heading text-balance text-3xl leading-[1.1] text-hero-foreground sm:text-4xl md:text-5xl">
            Hear it before you point a phone number at it
          </h2>
          <p className="font-body mx-auto mt-5 max-w-xl text-base text-hero-muted sm:text-lg">
            Build an agent, talk to it live in the browser, then connect a number when it sounds right. Calls are billed
            in credits — one credit per 60 seconds, rounded up — and the free plan is enough to hear the difference.
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
            <Button variant="hero" size="xl" className="w-full gap-2 sm:w-auto sm:min-w-[200px]" asChild>
              <Link href="/register" data-testid="button-voice-agent-cta-register">
                Start free <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button variant="hero-outline" size="xl" className="w-full sm:w-auto sm:min-w-[200px]" asChild>
              <Link href="/contact-sales" data-testid="button-voice-agent-cta-sales">
                Contact sales
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
