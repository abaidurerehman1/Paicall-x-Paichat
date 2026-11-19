import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  Code,
  Database,
  Globe,
  Layers,
  MessageSquare,
  Palette,
  PhoneForwarded,
  Shield,
  Sparkles,
  Zap,
} from "lucide-react";

type CodeLine = {
  text: string;
  tone?: "comment" | "tag" | "accent" | "muted";
};

const EMBED_LINES: CodeLine[] = [
  { text: "<!-- Atlas AI voice widget -->", tone: "comment" },
  { text: "<script>", tone: "tag" },
  { text: "  (function(w,d,s,o,f,js){" },
  { text: "    w[o]=w[o]||function(){(w[o].q=w[o].q||[]).push(arguments)};" },
  { text: "    js=d.createElement(s);js.id=o;js.src=f;js.async=1;" },
  { text: "    (d.head||d.body).appendChild(js);" },
  { text: "  }(window,document,'script','vw','https://app.example.com/widget/embed.js'));" },
  { text: "  vw('init', 'YOUR_WIDGET_TOKEN');", tone: "accent" },
  { text: "</script>", tone: "tag" },
];

const CODE_TONE: Record<NonNullable<CodeLine["tone"]>, string> = {
  comment: "text-slate-500",
  tag: "text-sky-300",
  accent: "text-brand-teal",
  muted: "text-slate-500",
};

const CAPABILITIES = [
  {
    icon: PhoneForwarded,
    title: "The same agent that answers your phone",
    body:
      "The widget is powered by an agent you already built — the same prompt, voice, knowledge base and guardrails you point your phone number at. Change the agent once and the widget changes with it.",
  },
  {
    icon: BookOpen,
    title: "Answers from your knowledge base",
    body:
      "Attach a knowledge base to the agent and the widget looks up against it during the conversation, so visitors get the answer you wrote rather than one the model guessed at.",
  },
  {
    icon: Calendar,
    title: "Books the appointment in the conversation",
    body:
      "Turn on appointment booking and the agent can take a name, phone, date and time and write the appointment to your calendar before the visitor leaves the page — with conflict checks so the same slot is not handed out twice.",
  },
  {
    icon: Palette,
    title: "Styled like the rest of your site",
    body:
      "Brand name, launcher text, button label, custom icon, and primary, accent, background and text colors are all yours to set. The widget renders in your palette, not ours.",
  },
  {
    icon: Globe,
    title: "Speaks the visitor's language",
    body:
      "The widget shows a language picker built from what your chosen engine actually supports, so a visitor can pick their language before the conversation starts instead of hoping for the best.",
  },
  {
    icon: Shield,
    title: "Locked to the domains you own",
    body:
      "Whitelist the domains the widget may load on, cap how long a session runs and how many run at once, and require terms acceptance before a conversation begins.",
  },
];

const STEPS = [
  {
    number: "01",
    icon: Sparkles,
    title: "Build the agent",
    body:
      "Start from a prompt or the flow builder, pick your engine — ElevenLabs Conversational AI or the OpenAI Realtime API — and attach the knowledge base it should be able to draw on.",
    bullets: ["Prompt or visual flow", "Knowledge base lookup", "Appointment booking"],
  },
  {
    number: "02",
    icon: Palette,
    title: "Style and test it",
    body:
      "Set the brand name, launcher text, welcome message, icon and colors, then talk to the agent yourself in the Voice Playground before a single visitor sees it.",
    bullets: ["Live preview", "Voice Playground test", "Business hours and limits"],
  },
  {
    number: "03",
    icon: Code,
    title: "Paste one snippet",
    body:
      "Copy the generated script tag from your dashboard, drop it before the closing body tag of any page, and lock the widget to the domains you own. No framework, no build step, no npm install.",
    bullets: ["Works on any stack", "Async, non-blocking", "Domain whitelist"],
  },
];

const JOURNEY = [
  {
    icon: MessageSquare,
    channel: "The visitor starts it",
    body:
      "Someone on your pricing page clicks the launcher, accepts your terms if you require them, and starts talking to the agent in the browser.",
  },
  {
    icon: BookOpen,
    channel: "Knowledge lookup",
    body: "The agent queries the knowledge base you attached instead of improvising an answer.",
  },
  {
    icon: Calendar,
    channel: "Appointment",
    body: "If they want a slot, the agent takes the details and writes the appointment to your calendar.",
  },
  {
    icon: Database,
    channel: "On the record",
    body: "The session, its duration and the credits it used land in your dashboard alongside your phone calls.",
  },
];

const CONTROLS = [
  {
    label: "Brand and identity",
    detail: "Display name, launcher text, button label, custom icon and welcome message.",
  },
  {
    label: "Color system",
    detail:
      "Primary, accent, background and text colors, set independently so the widget matches your site rather than approximating it.",
  },
  {
    label: "Allowed domains",
    detail: "Whitelist the domains your widget may load on. Leave it empty to allow all, or lock it to the sites you actually own.",
  },
  {
    label: "Business hours",
    detail: "Set the days, hours and timezone the agent is available, with your own offline message outside them.",
  },
  {
    label: "Session limits",
    detail: "Cap concurrent sessions and maximum session length, and add a per-visitor cooldown between sessions.",
  },
  {
    label: "Consent",
    detail: "Optionally require visitors to accept your terms and conditions before a conversation starts.",
  },
];

export default function ChatAgentPage() {
  return (
    <MarketingPageShell
      title="Website Widget — Embed Your Agent on Any Page | Atlas AI"
      description="Drop one script tag on your site and let visitors talk to the same agent that answers your phone — in your colors, answering from your knowledge base, and booking appointments before they leave the page."
      keywords={[
        "website voice widget",
        "embeddable AI widget",
        "AI agent widget",
        "website AI assistant",
        "knowledge base agent",
        "appointment booking widget",
        "embed AI agent",
      ]}
    >
      <MarketingPageHero
        eyebrow="Website Widget"
        title="One agent. Your website, your colors, one script tag."
        subtitle="The Atlas AI website widget puts the same agent that answers your phone number on your own site. Visitors click the launcher and talk to it in the browser, and it answers from your knowledge base and books appointments while they are still on the page."
      />

      <div data-testid="chat-agent-page">
        {/* ---------- Embed snippet split ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-2 lg:gap-16">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Drop-in embed
                </p>
                <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                  Live on your site as soon as you paste it
                </h2>
                <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
                  Your dashboard generates a snippet with your workspace URL and widget token in it. Paste it once,
                  before the closing body tag. It loads asynchronously, so it never blocks your page, and it works the
                  same on a hand-written HTML page, a WordPress theme, Shopify, Webflow, or a React app.
                </p>

                <ul className="mt-8 space-y-4">
                  {[
                    "No package to install and no framework to match",
                    "Update the agent, colors or copy from the dashboard — the live widget follows",
                    "Restrict the embed to the domains you own",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-6 w-6 flex-none items-center justify-center rounded-full border border-white/10 bg-slate-900/60">
                        <Check className="h-3.5 w-3.5 text-brand-teal" />
                      </span>
                      <span className="font-body text-base text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Button variant="hero" size="xl" className="w-full gap-2 sm:w-auto" asChild>
                    <Link href="/register" data-testid="button-chat-agent-embed-start">
                      Get your snippet <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  <Button variant="hero-outline" size="xl" className="w-full sm:w-auto" asChild>
                    <Link href="/contact-sales" data-testid="button-chat-agent-embed-sales">
                      Talk to sales
                    </Link>
                  </Button>
                </div>
              </div>

              {/* Code card */}
              <div className="rounded-2xl border border-white/10 bg-slate-950/70 shadow-[0_20px_60px_rgba(0,0,0,0.35)]">
                <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
                  <span className="flex gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                    <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                    <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                  </span>
                  <span className="font-mono text-xs text-slate-400">index.html</span>
                  <Code className="ml-auto h-4 w-4 text-slate-500" />
                </div>
                <div className="overflow-x-auto px-4 py-5 sm:px-5">
                  <pre className="font-mono text-sm leading-relaxed text-slate-300">
                    <code>
                      {EMBED_LINES.map((line, index) => (
                        <div
                          key={index}
                          className={`whitespace-pre ${line.tone ? CODE_TONE[line.tone] : "text-slate-300"}`}
                        >
                          {line.text}
                        </div>
                      ))}
                    </code>
                  </pre>
                </div>
                <div className="border-t border-white/10 px-4 py-3 sm:px-5">
                  <p className="font-body text-sm text-slate-400">
                    Your real snippet is generated in the dashboard with your own widget token.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Capabilities ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                What it does
              </p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                An agent on your page, not a decision tree
              </h2>
              <p className="font-body mx-auto mt-5 max-w-2xl text-base text-hero-muted sm:text-lg">
                The widget is not a second product with its own script to maintain. It is the agent you already
                configured, reading the same knowledge and running under the same limits.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((item) => (
                <div
                  key={item.title}
                  className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors duration-300 hover:border-white/20"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                    <item.icon className="h-5 w-5 text-brand-teal" />
                  </span>
                  <h3 className="font-heading mt-5 text-xl text-hero-foreground">{item.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- How to embed: 3 steps ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">How to embed</p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                Three steps from account to widget
              </h2>
            </div>

            <div className="relative mt-14">
              <div className="pointer-events-none absolute inset-x-0 top-[38px] hidden h-px bg-gradient-to-r from-transparent via-white/10 to-transparent lg:block" />
              <div className="grid grid-cols-1 gap-8 md:grid-cols-3 lg:gap-10">
                {STEPS.map((step) => (
                  <div key={step.number} className="relative">
                    <div className="flex items-center gap-4">
                      <span className="flex h-[76px] w-[76px] flex-none items-center justify-center rounded-2xl border border-white/10 bg-slate-900/70">
                        <step.icon className="h-6 w-6 text-brand-teal" />
                      </span>
                      <span className="font-heading text-4xl text-white/10">{step.number}</span>
                    </div>
                    <h3 className="font-heading mt-6 text-xl text-hero-foreground">{step.title}</h3>
                    <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{step.body}</p>
                    <ul className="mt-5 flex flex-wrap gap-2">
                      {step.bullets.map((bullet) => (
                        <li
                          key={bullet}
                          className="font-body rounded-full border border-white/10 bg-slate-900/40 px-3 py-1.5 text-sm text-hero-muted"
                        >
                          {bullet}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ---------- One agent, two surfaces ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
              <div className="lg:sticky lg:top-24 lg:self-start">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  One configuration
                </p>
                <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                  The surface changes. The agent doesn't.
                </h2>
                <div className="font-body mt-6 space-y-5 text-base leading-relaxed text-hero-muted sm:text-lg">
                  <p>
                    Most teams end up with a phone system that knows one thing and a website assistant that knows
                    another, and a customer who gets a different answer depending on where they asked. The widget avoids
                    that by construction: it runs an agent you already built, so there is one prompt, one knowledge
                    base and one set of limits behind both.
                  </p>
                  <p>
                    It also means one place to look afterwards. Widget sessions, their duration and the credits they
                    spent land in the same dashboard as the calls your phone numbers took.
                  </p>
                  <p className="text-hero-muted/90">
                    A dental clinic, for example, might put the widget on its pricing page so an evening visitor can ask
                    about a procedure and book a slot without waiting for the office to open — and point the same agent
                    at the practice's phone number for the callers who would rather dial.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3 border-b border-white/10 pb-5">
                  <Layers className="h-5 w-5 text-brand-teal" />
                  <span className="font-heading text-lg text-hero-foreground">What one session looks like</span>
                </div>
                <ol className="relative mt-6 space-y-7">
                  <div className="pointer-events-none absolute bottom-6 left-[19px] top-6 w-px bg-gradient-to-b from-brand-teal/30 via-white/10 to-transparent" />
                  {JOURNEY.map((item) => (
                    <li key={item.channel} className="relative flex items-start gap-4">
                      <span className="relative z-10 flex h-10 w-10 flex-none items-center justify-center rounded-full border border-white/10 bg-slate-950">
                        <item.icon className="h-4 w-4 text-brand-teal" />
                      </span>
                      <div className="pt-1">
                        <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-brand-teal">
                          {item.channel}
                        </p>
                        <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
                <div className="mt-8 flex items-start gap-3 rounded-xl border border-white/10 bg-slate-950/50 p-4">
                  <Database className="mt-0.5 h-4 w-4 flex-none text-brand-teal" />
                  <p className="font-body text-base text-hero-muted">
                    Every session above is recorded against the widget, so you can see what it handled and what it cost.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Controls / customization rows ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Yours to configure
              </p>
              <h2 className="font-heading mt-4 text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl">
                Branding on the outside, controls on the inside
              </h2>
              <p className="font-body mt-5 text-base text-hero-muted sm:text-lg">
                A widget on a public page is a door into your business. These are the settings that decide how it looks
                and who gets to walk through it.
              </p>
            </div>

            <div className="mt-12 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <dl className="divide-y divide-white/10">
                {CONTROLS.map((row) => (
                  <div key={row.label} className="grid grid-cols-1 gap-2 p-6 sm:grid-cols-[minmax(0,200px)_1fr] sm:gap-8">
                    <dt className="font-heading text-base text-hero-foreground">{row.label}</dt>
                    <dd className="font-body text-base leading-relaxed text-hero-muted">{row.detail}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="mt-6 flex items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
              <Zap className="mt-0.5 h-5 w-5 flex-none text-brand-teal" />
              <p className="font-body text-base leading-relaxed text-hero-muted">
                Widget sessions run on credits from the same balance as your calls — one credit per 60 seconds of
                conversation, rounded up — so the widget can never spend beyond what you have topped up.
              </p>
            </div>
          </div>
        </section>

        {/* ---------- Honest empty state + CTA ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 text-center sm:p-8">
              <MessageSquare className="mx-auto h-5 w-5 text-brand-teal" />
              <p className="font-heading mt-4 text-lg text-hero-foreground">
                We're publishing our first widget case studies soon
              </p>
              <p className="font-body mx-auto mt-3 max-w-xl text-base leading-relaxed text-hero-muted">
                We would rather show you nothing than show you something we made up. If you want your rollout to be one
                of the first stories here, tell us what you are building.
              </p>
            </div>

            <div className="mt-14 text-center">
              <h2 className="font-heading text-balance text-3xl leading-[1.1] text-hero-foreground sm:text-4xl md:text-5xl">
                Put the agent on your site today
              </h2>
              <p className="font-body mx-auto mt-5 max-w-xl text-base text-hero-muted sm:text-lg">
                Create an agent, style the widget, paste the snippet. Start on the free plan and move to Pro when the
                conversations start adding up.
              </p>
              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
                <Button
                  variant="hero"
                  size="xl"
                  className="w-full min-w-[200px] gap-2 sm:w-auto"
                  asChild
                >
                  <Link href="/register" data-testid="button-chat-agent-cta-register">
                    Start for free <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button variant="hero-outline" size="xl" className="w-full min-w-[200px] sm:w-auto" asChild>
                  <Link href="/contact-sales" data-testid="button-chat-agent-cta-sales">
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
