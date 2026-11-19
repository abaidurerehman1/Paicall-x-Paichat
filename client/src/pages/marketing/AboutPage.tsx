import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  Clock,
  Headphones,
  KeyRound,
  ListChecks,
  Mail,
  MessageSquare,
  Mic,
  Phone,
  PhoneMissed,
  PlayCircle,
  Radio,
  Workflow,
} from "lucide-react";

const missedCallCosts = [
  {
    icon: PhoneMissed,
    title: "The line rings out",
    body: "Everyone who could answer is already on another call, with a customer in front of them, or off shift.",
  },
  {
    icon: Mail,
    title: "Voicemail collects it",
    body: "A message gets left, sits in a queue, and gets returned hours later — often after the caller has moved on.",
  },
  {
    icon: Phone,
    title: "The menu tree absorbs it",
    body: "Press 1, press 4, hold. The caller works through options that were never built for the thing they actually need.",
  },
  {
    icon: Clock,
    title: "It happens again at 9pm",
    body: "Demand does not stop at closing time, but the phone does. The next morning nobody knows what was missed.",
  },
];

const beliefs = [
  {
    icon: Headphones,
    title: "It should sound like a person, not a phone tree",
    body:
      "A caller should be able to say what they want, in their own words, and be understood the first time. That means real conversation — interruptions handled, no rigid script to escape from, and support for 30+ languages and accents so people are not forced into a second language to book an appointment.",
  },
  {
    icon: ListChecks,
    title: "Answering is not the job. Finishing is",
    body:
      "An agent that takes a message has only moved the work. Ours call real functions in the middle of a sentence: check a calendar and book the slot, transfer to a person on a real number, write to the CRM, send the confirmation by email or WhatsApp. The call ends with the thing done.",
  },
  {
    icon: KeyRound,
    title: "Your stack should stay yours",
    body:
      "Connect your own Twilio account and keep the numbers you already own. Run on Twilio, Plivo, or your SIP trunk. Choose ElevenLabs Conversational AI or the OpenAI Realtime API per agent. Pull your recordings, transcripts, and CRM records back out over webhooks, the REST API, or our MCP server.",
  },
  {
    icon: PlayCircle,
    title: "You should hear it before your customers do",
    body:
      "Nobody should discover how their agent sounds from an angry caller. Build it, then talk to it live in the browser in the Voice Playground, set guardrails in the flow builder, and only point a phone number at it once it sounds right.",
  },
];

const whatWeBuild = [
  {
    icon: Radio,
    title: "Agents that pick up and dial out",
    body:
      "Inbound agents bound to phone numbers, and outbound campaigns that work through your contact lists. A single number can serve both directions.",
  },
  {
    icon: Workflow,
    title: "A flow builder with guardrails",
    body:
      "Drag and drop the shape of the conversation, then constrain it. Guardrails keep the agent inside the topics you allowed instead of improvising a promise you cannot keep.",
  },
  {
    icon: BookOpen,
    title: "A knowledge base that keeps itself current",
    body:
      "Retrieval-backed answers from a knowledge base that can auto-sync from your website or docs, so the agent stops quoting a page you have already changed.",
  },
  {
    icon: MessageSquare,
    title: "Every channel the caller reaches for",
    body:
      "Voice, chat, SMS, email, and WhatsApp from the same agent — plus an embeddable website widget that turns a browser microphone into a live conversation.",
  },
  {
    icon: BarChart3,
    title: "The record left behind",
    body:
      "Call recordings, transcripts, a built-in CRM, and analytics. Webhooks, a REST API, and an MCP server push the same data anywhere else you keep it.",
  },
];

const decisions = [
  {
    step: "01",
    label: "Telephony",
    choice: "Bring your own Twilio account, or run on Plivo or a SIP trunk.",
    why: "Your carrier relationship and the numbers you already advertise should not become ours the moment you try a new tool.",
  },
  {
    step: "02",
    label: "Voice engine",
    choice: "ElevenLabs Conversational AI or the OpenAI Realtime API, chosen per agent.",
    why: "No single engine is right for every voice, every language, or every budget. Picking one for you would just move the compromise.",
  },
  {
    step: "03",
    label: "Your data",
    choice: "Recordings, transcripts, and CRM records reachable over webhooks, the REST API, and an MCP server.",
    why: "A platform that makes your call history hard to leave with is a liability dressed up as a feature.",
  },
  {
    step: "04",
    label: "Testing",
    choice: "The Voice Playground — talk to the agent live in the browser before a number points at it.",
    why: "Shipping a voice you have never heard is how a brand ends up apologising for a robot.",
  },
  {
    step: "05",
    label: "Billing",
    choice: "Credits, where one credit is 60 seconds of call time, rounded up. A free plan and a Pro plan.",
    why: "You should be able to reconcile an invoice against a call log without a spreadsheet or a sales call.",
  },
];

const howWeTalk = [
  "No metrics we cannot source",
  "No logos we have not earned",
  "Capabilities described plainly",
];

export default function AboutPage() {
  return (
    <MarketingPageShell
      title="About Atlas AI — Voice AI That Finishes the Call"
      description="Atlas AI builds AI voice agents that answer and place real phone calls and complete the task on the call. Read our mission, our principles, and how we build."
      keywords={[
        "about Atlas AI",
        "AI voice agent company",
        "voice AI mission",
        "conversational AI platform",
        "AI phone agents",
      ]}
    >
      <MarketingPageHero
        eyebrow="About Atlas AI"
        title="A phone call should end with the thing actually done"
        subtitle="We build AI voice agents that answer and place real calls — and finish the task on the call, instead of routing a customer through a menu and hoping somebody calls them back."
      />

      {/* Mission */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28" data-testid="about-page">
        <div className="mx-auto max-w-[1320px]">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
            <div>
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Our mission</p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                No business should lose a customer because nobody could pick up the phone
              </h2>
              <div className="mt-6 space-y-5">
                <p className="font-body text-base leading-relaxed text-hero-muted sm:text-lg">
                  A missed call is rarely just a missed call. It is a booking that never happened, a quote that went to
                  whoever answered next, a renewal that quietly lapsed. Small teams feel it hardest: the same people who
                  answer the phone are the people doing the work, and the phone always rings at the worst moment.
                </p>
                <p className="font-body text-base leading-relaxed text-hero-muted sm:text-lg">
                  The usual fixes trade one problem for another. Voicemail defers the conversation. A menu tree turns a
                  question into a maze. An answering service takes a message but cannot look at your calendar. So the
                  caller waits, and waiting is where customers get lost.
                </p>
                <p className="font-body text-base leading-relaxed text-hero-muted sm:text-lg">
                  We are building the version where the call simply gets handled — answered in the caller's language, on
                  the first ring, at 9pm, by something that can read your calendar, book the slot, and hand off to a
                  person when a person is genuinely needed.
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <h3 className="font-heading text-lg text-hero-foreground">Where the customer is actually lost</h3>
              <p className="font-body mt-2 text-base text-hero-muted">
                Four ordinary moments, none of them anyone's fault, all of them expensive.
              </p>
              <div className="mt-8 space-y-6">
                {missedCallCosts.map((item) => (
                  <div key={item.title} className="flex items-start gap-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                      <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-heading text-base text-hero-foreground">{item.title}</p>
                      <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{item.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* What we believe */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="max-w-3xl">
            <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">What we believe</p>
            <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
              Four opinions that decide what we build
            </h2>
            <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
              These are not values on a wall. Each one has cost us a shortcut, and each one shows up in the product as
              something you can point at.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
            {beliefs.map((belief) => (
              <div key={belief.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                  <belief.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </div>
                <h3 className="font-heading mt-5 text-lg leading-snug text-hero-foreground">{belief.title}</h3>
                <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{belief.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* What we build */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-16">
            <div className="lg:sticky lg:top-24 lg:self-start">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">What we build</p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                One platform, aimed squarely at the phone
              </h2>
              <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
                Atlas AI is a voice-agent platform. You describe how the conversation should go, connect a number, and the
                agent handles calls in both directions — with the tools, knowledge, and records a real business needs
                around it.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button variant="hero" className="gap-2 rounded-full" asChild>
                  <Link href="/register" data-testid="button-about-build-register">
                    Start free <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </div>

            <div className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {whatWeBuild.map((item) => (
                <div key={item.title} className="flex items-start gap-4 p-6 sm:gap-5 sm:p-8">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                    <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="font-heading text-base text-hero-foreground sm:text-lg">{item.title}</h3>
                    <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Decisions */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-[1320px]">
          <div className="max-w-3xl">
            <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              Decisions we made on purpose
            </p>
            <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
              Control, by design rather than by request
            </h2>
            <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
              Every platform makes choices on your behalf. Here are ours, and the reasoning behind each — so you can
              disagree with the reasoning rather than discover the choice later.
            </p>
          </div>

          <div className="mt-12 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
            {decisions.map((row) => (
              <div key={row.step} className="grid grid-cols-1 gap-4 p-6 sm:p-8 md:grid-cols-12 md:gap-8">
                <div className="md:col-span-3">
                  <div className="flex items-center gap-3">
                    <span className="font-heading text-sm text-brand-teal">{row.step}</span>
                    <span className="h-px w-6 bg-white/10" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-2 text-lg text-hero-foreground">{row.label}</h3>
                </div>
                <div className="md:col-span-5">
                  <p className="font-body text-base leading-relaxed text-hero-foreground">{row.choice}</p>
                </div>
                <div className="md:col-span-4">
                  <p className="font-body text-base leading-relaxed text-hero-muted">{row.why}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Small team, building in the open */}
      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
        <div className="mx-auto max-w-3xl">
          <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
            Building in the open
          </p>
          <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
            We are a small team, and we would rather say so
          </h2>
          <div className="mt-6 space-y-5">
            <p className="font-body text-base leading-relaxed text-hero-muted sm:text-lg">
              We are not going to pad this page with a headcount, a funding round, or a wall of offices. What is true is
              that a small team builds differently: we go narrow and deep instead of wide and shallow, the people who
              answer your support message are the people who wrote the code, and there is no layer of process sitting
              between a report that calls are not connecting and the person who can fix it.
            </p>
            <p className="font-body text-base leading-relaxed text-hero-muted sm:text-lg">
              It also means the roadmap stays close to what the product actually has to do on a call. There are two voice
              engines because no single one suits every voice, every language, and every budget. You can connect your own
              Twilio account because a business that already advertises a number should not have to give it up to try a
              platform. The Voice Playground exists so a live customer is never the first person to hear a new agent.
            </p>
            <p className="font-body text-base leading-relaxed text-hero-muted sm:text-lg">
              The flip side of building in the open is that we hold ourselves to what we can show you. If a claim is not
              something you can verify inside the product, it does not belong in our marketing.
            </p>
          </div>

          <div className="mt-10 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
            <h3 className="font-heading text-lg text-hero-foreground">How we talk about the product</h3>
            <ul className="mt-5 space-y-3">
              {howWeTalk.map((line) => (
                <li key={line} className="flex items-start gap-3">
                  <Check className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                  <span className="font-body text-base leading-relaxed text-hero-muted">{line}</span>
                </li>
              ))}
            </ul>
            <div className="mt-8 border-t border-white/10 pt-6">
              <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <Mic className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
                  <p className="font-body text-base leading-relaxed text-hero-muted">
                    You will not find customer logos, testimonials, or headline numbers here yet. We will publish results
                    when we have real, permissioned customer data to publish — until then an empty space is more honest
                    than a placeholder. If you are building something with Atlas AI and want to be the first story we
                    tell, we would like to hear from you.
                  </p>
                </div>
                <Button variant="hero-outline" className="shrink-0 rounded-full" asChild>
                  <Link href="/contact-sales" data-testid="button-about-case-study">
                    Be the first story
                  </Link>
                </Button>
              </div>
            </div>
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
            Judge us on a call, not on a page about us
          </h2>
          <p className="font-body mx-auto mt-5 max-w-xl text-base text-hero-muted sm:text-lg">
            Build an agent, talk to it live in the browser, and connect a number when it sounds right. Calls are billed
            in credits — one credit per 60 seconds, rounded up — and the free plan is enough to hear what we mean.
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
            <Button variant="hero" size="xl" className="w-full gap-2 sm:w-auto sm:min-w-[200px]" asChild>
              <Link href="/register" data-testid="button-about-cta-register">
                Start free <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button variant="hero-outline" size="xl" className="w-full sm:w-auto sm:min-w-[200px]" asChild>
              <Link href="/contact-sales" data-testid="button-about-cta-sales">
                Contact sales
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
