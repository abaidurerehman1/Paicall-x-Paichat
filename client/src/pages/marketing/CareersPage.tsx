import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  BookOpen,
  Check,
  Circle,
  Code,
  Headphones,
  Layers,
  Info,
  Minus,
  Phone,
  Rocket,
  Send,
  Sparkles,
  Workflow,
} from "lucide-react";

const howWeWork = [
  {
    step: "01",
    title: "Small team, wide ownership",
    body: "The intent is that whoever picks up a problem carries it end to end — the design decision, the code, the deploy, and the message to the person who reported it. That works while the team is small, and keeping it working is a deliberate constraint rather than an accident.",
  },
  {
    step: "02",
    title: "Ship, then listen",
    body: "We would rather put a narrow version of something in front of real calls this week than a complete version next quarter. Voice is unforgiving: latency, interruptions, and accents surface problems no internal review catches.",
  },
  {
    step: "03",
    title: "Talk to the people using it",
    body: "Support conversations and call transcripts are the roadmap. Anyone working on the product should be reading them directly rather than getting them second-hand through a summary.",
  },
  {
    step: "04",
    title: "Write it down",
    body: "Decisions that live only in someone's head do not survive the team growing. Short written reasoning beats long meetings, and it means a decision can be revisited later by someone who was not in the room.",
  },
  {
    step: "05",
    title: "Claim only what is true",
    body: "The same standard that keeps this page free of invented job openings applies to the product. We do not publish numbers we have not measured or capabilities we have not built. If you have to argue for an honest claim over a flattering one, that argument should be short.",
  },
];

const productSurface = [
  {
    icon: Phone,
    title: "Real-time voice",
    body: "Agents that answer and place actual phone calls on two engines — ElevenLabs Conversational AI and the OpenAI Realtime API — with Twilio or Plivo underneath, or SIP trunking as a plan add-on.",
  },
  {
    icon: Workflow,
    title: "Flow building",
    body: "A visual drag-and-drop conversation builder with guardrails, so someone who does not write code can shape how a call goes without the agent going off-script.",
  },
  {
    icon: BookOpen,
    title: "Retrieval and knowledge",
    body: "A knowledge base you fill from uploaded files, a URL, or pasted text, retrieved with RAG when the agent needs an answer so it speaks from your own material rather than improvising. Sources are imported once when you add them, not re-crawled on a schedule.",
  },
  {
    icon: Code,
    title: "Tool calling and integrations",
    body: "Functions that fire mid-call to book an appointment, transfer to a human, or update the CRM — plus webhooks, a REST API, and an MCP server. Sending an email or a WhatsApp template mid-call is part of the same tool calling, and needs the messaging add-on with a provider connected.",
  },
  {
    icon: Headphones,
    title: "Browser audio",
    body: "An embeddable website widget that routes a visitor's microphone to a live agent, and a Voice Playground for testing an agent from the browser before it takes a real call.",
  },
  {
    icon: Layers,
    title: "Everything around the call",
    body: "Outbound campaigns over contact lists, inbound numbers, a built-in CRM, recordings and transcripts, analytics, credit-based billing, and 30+ languages and accents.",
  },
];

const worthIncluding = [
  "What you would actually want to work on here, specifically",
  "Something you have built that you can point at — shipped software, a repo, a write-up",
  "The part of the product above that you find most interesting, and why",
  "How you prefer to work, and what you are looking for from a small team",
  "A way to reach you",
];

const youCanSkip = [
  "A cover letter written to no one in particular",
  "A list of technologies with no story attached to any of them",
  "Anything you would not be comfortable being asked about in detail",
  "Formatting effort — plain text is genuinely fine",
];

export default function CareersPage() {
  return (
    <MarketingPageShell
      title="Careers | Atlas AI Voice Agents"
      description="Atlas AI has no open roles listed right now, and we won't invent any. Here's how we intend to work, what the product involves, and how to send a speculative application."
      keywords={[
        "Atlas AI careers",
        "Atlas AI jobs",
        "AI voice agent startup jobs",
        "voice AI engineering roles",
        "speculative application",
        "work at Atlas AI",
      ]}
    >
      <div data-testid="page-careers">
        <MarketingPageHero
          eyebrow="Careers"
          title="No open roles right now"
          subtitle="This page has nothing on it because there is nothing on it — no listings held back, no evergreen postings collecting résumés for roles that do not exist. If that changes, it changes here first. Until then, a speculative note is still worth sending."
        />

        {/* Honest empty state — centered dashed panel */}
        <section className="relative bg-transparent px-5 pt-12 sm:px-6 lg:pt-16">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl rounded-2xl border border-dashed border-white/15 bg-slate-900/40 p-8 text-center sm:p-12">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-slate-900/60">
                <Circle className="h-6 w-6 text-hero-muted" aria-hidden="true" />
              </div>

              <p className="font-body mt-6 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Open positions
              </p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                We do not have any open roles listed right now
              </h2>
              <p className="font-body mx-auto mt-5 max-w-xl text-base leading-relaxed text-hero-muted sm:text-lg">
                No engineering listing, no sales listing, no &ldquo;always accepting applications&rdquo; placeholder.
                When there is a real role with a real brief behind it, it will appear on this page with the detail you
                would need to decide whether to apply.
              </p>

              <div className="mt-9 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button
                  asChild
                  variant="hero"
                  size="xl"
                  className="w-full sm:w-auto"
                  data-testid="button-careers-empty-state-apply"
                >
                  <Link href="/contact-sales">
                    Send a speculative note
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="hero-outline"
                  size="xl"
                  className="w-full sm:w-auto"
                  data-testid="button-careers-empty-state-register"
                >
                  <Link href="/register">Try the product first</Link>
                </Button>
              </div>

              <p className="font-body mt-5 text-sm text-hero-muted">
                Speculative notes go through the same contact form as everything else. A person reads them.
              </p>
            </div>
          </div>
        </section>

        {/* How we work — numbered rows */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                How we work
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                What we are aiming for
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Read these as intentions rather than achievements. They describe the way we want the team to operate and
                the standard we hold ourselves to — not a finished culture we are claiming to have perfected.
              </p>
            </div>

            <ol className="mx-auto mt-14 max-w-4xl divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {howWeWork.map((item) => (
                <li key={item.step} className="flex items-start gap-5 p-6 sm:gap-7 sm:p-8">
                  <span className="font-heading shrink-0 text-2xl leading-none text-blue-300/70">{item.step}</span>
                  <div>
                    <h3 className="font-heading text-base text-hero-foreground sm:text-lg">{item.title}</h3>
                    <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Product surface area — card grid */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                The work
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                What the product actually involves
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Whatever eventually opens up will sit somewhere on this map. This is what Atlas AI is today — worth
                reading before you decide the work sounds interesting.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {productSurface.map((item) => (
                <div key={item.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                    <item.icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{item.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Speculative application — two-column comparison */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[0.95fr_1.05fr] lg:gap-14">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-900/40 px-4 py-1.5">
                  <Send className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                  <span className="font-body text-sm text-hero-muted">Speculative applications</span>
                </div>

                <h2 className="font-heading mt-6 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  Write to us anyway
                </h2>

                <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
                  Small teams hire out of order. A note from someone who has clearly used the product and has a specific
                  idea about what they would improve is more useful to us than a stack of applications against a job
                  description we wrote months earlier.
                </p>

                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  There is no separate careers inbox and no applicant tracking system behind this page. Use the contact
                  form, say it is a speculative application, and it reaches the same place. We cannot promise a reply to
                  every note, and we would rather say that than imply otherwise.
                </p>

                <Button
                  asChild
                  variant="hero"
                  size="xl"
                  className="mt-8 w-full sm:w-auto"
                  data-testid="button-careers-speculative-apply"
                >
                  <Link href="/contact-sales">
                    Send yours
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <div className="flex items-center gap-2.5 border-b border-white/10 pb-4">
                    <Check className="h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <h3 className="font-heading text-base text-hero-foreground">Worth including</h3>
                  </div>
                  <ul className="mt-5 space-y-4">
                    {worthIncluding.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                        <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <div className="flex items-center gap-2.5 border-b border-white/10 pb-4">
                    <Minus className="h-4 w-4 shrink-0 text-hero-muted" aria-hidden="true" />
                    <h3 className="font-heading text-base text-hero-foreground">You can skip</h3>
                  </div>
                  <ul className="mt-5 space-y-4">
                    {youCanSkip.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Minus className="mt-1 h-4 w-4 shrink-0 text-hero-muted" aria-hidden="true" />
                        <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Prose block — what this page does not say */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-3xl">
            <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              Deliberate omissions
            </p>
            <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
              What this page does not tell you
            </h2>
            <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
              Most careers pages fill the space below the fold with things that sound like facts. This one does not,
              because publishing a benefits grid or a salary band before there is a role attached to it would be
              inventing the answer rather than giving you one.
            </p>

            <div className="mt-10 rounded-2xl border border-amber-400/25 bg-slate-900/40 p-6 sm:p-8">
              <div className="flex items-start gap-4">
                <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
                <div>
                  <p className="font-body text-base leading-relaxed text-hero-muted">
                    <span className="text-hero-foreground">Not stated here, on purpose:</span> compensation ranges,
                    benefits, equity, holiday policy, remote or office arrangements, team size, or where anyone sits.
                    None of that is hidden — it simply belongs alongside a specific role, and there is no specific role
                    yet.
                  </p>
                </div>
              </div>
            </div>

            <p className="font-body mt-8 text-base leading-relaxed text-hero-muted sm:text-lg">
              When a role opens, that detail is published with it: what the job is, what you would own in the first few
              months, what we are paying, and how the process runs. If you would like to be told when that happens, say
              so in a note and we will keep it on file.
            </p>

            <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                {
                  icon: Sparkles,
                  title: "Use it first",
                  body: "The free plan is the fastest way to judge whether the work would interest you.",
                },
                {
                  icon: BookOpen,
                  title: "Read the docs",
                  body: "The API reference and documentation show the shape of the product in more detail than any listing.",
                },
                {
                  icon: Send,
                  title: "Then write",
                  body: "A note that references something specific you found beats a generic application every time.",
                },
              ].map((item) => (
                <div key={item.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <item.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading mt-4 text-base text-hero-foreground">{item.title}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="relative bg-transparent px-5 pb-20 sm:px-6 lg:pb-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-slate-900/70 to-slate-900/30 p-8 text-center sm:p-12">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                <Rocket className="h-5 w-5 text-blue-300" aria-hidden="true" />
              </div>
              <p className="font-body mb-4 mt-6 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Start here
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The best introduction is having used it
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Build an agent on the free plan, talk to it live in the Voice Playground, and form an opinion about what
                you would change. Then send us that opinion — it is a far better opening line than a résumé on its own.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button
                  asChild
                  variant="hero"
                  size="xl"
                  className="w-full sm:w-auto"
                  data-testid="button-careers-cta-register"
                >
                  <Link href="/register">
                    Start free
                    <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="hero-outline"
                  size="xl"
                  className="w-full sm:w-auto"
                  data-testid="button-careers-cta-sales"
                >
                  <Link href="/contact-sales">Send a speculative note</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
