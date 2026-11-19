import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  AudioLines,
  BookOpen,
  Bot,
  CreditCard,
  FileText,
  Globe,
  Layers,
  LayoutGrid,
  MessageSquare,
  Pencil,
  Phone,
  Rocket,
  Server,
  Sparkles,
  Wrench,
} from "lucide-react";

type PlannedTopic = {
  icon: typeof Pencil;
  title: string;
  description: string;
};

const PLANNED_TOPICS: PlannedTopic[] = [
  {
    icon: AudioLines,
    title: "Voice AI latency",
    description:
      "Where the milliseconds actually go between a caller finishing a sentence and an agent starting to speak — and which of them you can control.",
  },
  {
    icon: Layers,
    title: "Designing call flows",
    description:
      "How to structure a conversation in the visual flow builder: happy paths, dead ends, guardrails, and knowing when to hand off to a human.",
  },
  {
    icon: Phone,
    title: "Telephony 101",
    description:
      "Plain-English explanations of the plumbing: Twilio and Plivo numbers, SIP trunks, bringing your own carrier account, and why calls fail.",
  },
  {
    icon: Bot,
    title: "Choosing a voice engine",
    description:
      "ElevenLabs Conversational AI versus the OpenAI Realtime API — how the two behave differently once real callers are on the line.",
  },
  {
    icon: BookOpen,
    title: "Knowledge bases that stay current",
    description:
      "Practical notes on RAG for voice: syncing from a website or docs, keeping answers fresh, and what to do when the agent should say \"I don't know.\"",
  },
  {
    icon: Wrench,
    title: "Tool calling during a live call",
    description:
      "Booking appointments, transferring to a human, updating the CRM, firing an email or WhatsApp message — without leaving the caller in silence.",
  },
];

const TOPIC_CHIPS: string[] = [
  "Outbound campaign design",
  "Inbound number routing",
  "Multi-language agents",
  "Prompting for speech, not text",
  "Reading call transcripts",
  "Webhooks and the REST API",
  "Embedding the website voice widget",
  "Credit-based cost modelling",
];

type EditorialPrinciple = {
  step: string;
  title: string;
  body: string;
};

const EDITORIAL_PRINCIPLES: EditorialPrinciple[] = [
  {
    step: "01",
    title: "Written by the people who build it",
    body: "Posts will come from the engineers and support folks who work on the platform day to day, not from a content mill briefed on keywords.",
  },
  {
    step: "02",
    title: "Specific over sweeping",
    body: "We would rather publish one honest post about why a call dropped than ten posts declaring that AI is transforming everything.",
  },
  {
    step: "03",
    title: "Useful even if you never sign up",
    body: "Telephony, latency, and conversation design are hard regardless of which vendor you pick. The explanations should stand on their own.",
  },
  {
    step: "04",
    title: "No invented numbers",
    body: "If we quote a result, it will be one we measured and can describe. Until then you will not find borrowed statistics on this blog.",
  },
];

type ProductLink = {
  icon: typeof Pencil;
  title: string;
  description: string;
  href: string;
  testId: string;
};

const PRODUCT_LINKS: ProductLink[] = [
  {
    icon: Sparkles,
    title: "Product overview",
    description: "Agents, flows, knowledge base, tools, and everything around the call in one place.",
    href: "/product",
    testId: "link-blog-product",
  },
  {
    icon: CreditCard,
    title: "Pricing",
    description: "How credits work — one credit is 60 seconds of call time, rounded up — plus the Free and Pro plans.",
    href: "/pricing",
    testId: "link-blog-pricing",
  },
  {
    icon: LayoutGrid,
    title: "Resources",
    description: "Integrations, security notes, and the material we have already published about the platform.",
    href: "/resources",
    testId: "link-blog-resources",
  },
  {
    icon: Globe,
    title: "Company",
    description: "Who we are and what we are building toward with voice agents.",
    href: "/company",
    testId: "link-blog-company",
  },
];

export default function BlogPage() {
  return (
    <MarketingPageShell
      title="Blog | Atlas AI"
      description="The Atlas AI blog is on its way. We are writing about voice AI latency, call flow design, telephony basics, and building phone agents that hold up in production."
      keywords={[
        "voice AI blog",
        "AI voice agents",
        "conversational AI articles",
        "call flow design",
        "telephony guides",
        "Atlas AI blog",
      ]}
    >
      <MarketingPageHero
        eyebrow="Blog"
        title="Nothing published yet — and we would rather say so"
        subtitle="We are writing the first posts now: field notes on voice AI latency, conversation design, and the telephony plumbing underneath a phone agent. This page will fill up as they land."
      />

      <section
        className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28"
        data-testid="section-blog-empty-state"
      >
        <div className="mx-auto max-w-3xl">
          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40 px-6 py-12 text-center sm:px-10 sm:py-16">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 -top-24 mx-auto h-48 w-48 rounded-full bg-blue-500/20 blur-3xl"
            />

            <div className="relative">
              <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-slate-950/60">
                <Pencil className="h-6 w-6 text-brand-teal" aria-hidden="true" />
              </span>

              <h2 className="font-heading mt-6 text-2xl text-hero-foreground sm:text-3xl">
                Our blog is coming soon
              </h2>
              <p className="font-body mx-auto mt-4 max-w-xl text-base text-hero-muted">
                There are no posts here yet. We are working on the first ones and we did not want to pad this page
                with filler articles in the meantime. When something is genuinely worth reading, it will show up here.
              </p>

              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-blog-empty-register">
                  <Link href="/register">
                    Create a free account
                    <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-blog-empty-contact">
                  <Link href="/contact-sales">Ask us to tell you when we publish</Link>
                </Button>
              </div>

              <p className="font-body mx-auto mt-6 max-w-xl text-base text-hero-muted">
                We have not built a mailing list yet, so there is no signup box to fill in. If you want a note when
                the first posts go live, say so through the sales form and a person will follow up.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28" data-testid="section-blog-topics">
        <div className="mx-auto max-w-[1320px]">
          <div className="max-w-2xl">
            <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">On the list</p>
            <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
              Topics we plan to write about
            </h2>
            <p className="font-body mt-4 text-base text-hero-muted">
              None of these are published. They are the subjects we keep explaining in calls and support threads, so
              they are the ones most likely to become the first posts.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {PLANNED_TOPICS.map((topic) => {
              const Icon = topic.icon;
              return (
                <article
                  key={topic.title}
                  className="rounded-2xl border border-white/10 bg-slate-900/40 p-6"
                  data-testid={`card-blog-topic-${topic.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                      <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </span>
                    <span className="font-body rounded-full border border-white/10 px-3 py-1 text-xs uppercase tracking-[0.14em] text-hero-muted">
                      Upcoming
                    </span>
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{topic.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{topic.description}</p>
                </article>
              );
            })}
          </div>

          <div className="mt-12 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
            <p className="font-body text-sm uppercase tracking-[0.14em] text-hero-muted">
              Also on the list
            </p>
            <ul className="mt-5 flex flex-wrap gap-3" data-testid="list-blog-topic-chips">
              {TOPIC_CHIPS.map((chip) => (
                <li
                  key={chip}
                  className="font-body rounded-full border border-white/10 bg-slate-950/50 px-4 py-2 text-base text-hero-muted"
                >
                  {chip}
                </li>
              ))}
            </ul>
            <p className="font-body mt-6 text-base text-hero-muted">
              These are ideas, not articles — nothing here links anywhere yet.
            </p>
          </div>
        </div>
      </section>

      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28" data-testid="section-blog-principles">
        <div className="mx-auto max-w-[1320px]">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
            <div className="lg:sticky lg:top-24 lg:self-start">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                How we will write it
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                A few rules we are setting for ourselves first
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted">
                Most voice AI blogs read like they were generated to rank. We would rather publish less and mean it,
                so here is the standard we are holding the first posts to.
              </p>
            </div>

            <ol className="space-y-px overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {EDITORIAL_PRINCIPLES.map((principle) => (
                <li
                  key={principle.step}
                  className="flex gap-5 border-b border-white/10 p-6 last:border-b-0 sm:gap-6 sm:p-8"
                >
                  <span className="font-heading shrink-0 text-lg text-brand-teal sm:text-xl">{principle.step}</span>
                  <div>
                    <h3 className="font-heading text-lg text-hero-foreground">{principle.title}</h3>
                    <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{principle.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28" data-testid="section-blog-meanwhile">
        <div className="mx-auto max-w-[1320px]">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-start lg:gap-16">
            <div>
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                In the meantime
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                The product pages already answer most of it
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                A blog post is the slow way to learn what a voice agent does. If you came here trying to work out
                whether Atlas AI fits your use case, the pages below are more direct — and the fastest answer of all is
                to open the Voice Playground in a free account and talk to an agent yourself.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button asChild variant="hero" data-testid="button-blog-meanwhile-register">
                  <Link href="/register">
                    Try it free
                    <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" data-testid="button-blog-meanwhile-contact">
                  <Link href="/contact-sales">Talk to sales</Link>
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {PRODUCT_LINKS.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="group rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-blue-400/40 hover:bg-slate-900/70"
                    data-testid={item.testId}
                  >
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                      <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </span>
                    <h3 className="font-heading mt-5 flex items-center gap-2 text-lg text-hero-foreground">
                      {item.title}
                      <ArrowRight
                        className="h-4 w-4 text-brand-teal transition-transform group-hover:translate-x-1"
                        aria-hidden="true"
                      />
                    </h3>
                    <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.description}</p>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28" data-testid="section-blog-note">
        <div className="mx-auto max-w-3xl">
          <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10">
            <div className="flex items-center gap-3">
              <FileText className="h-5 w-5 text-brand-teal" aria-hidden="true" />
              <p className="font-body text-sm uppercase tracking-[0.14em] text-hero-muted">A note about this page</p>
            </div>

            <div className="mt-6 space-y-5">
              <p className="font-body text-base leading-relaxed text-hero-muted">
                It would have been easy to fill this index with a dozen generic posts about the future of
                conversational AI. We did not, because a blog with nothing to say is worse than an empty one — and
                because you would spot the difference within a paragraph.
              </p>
              <p className="font-body text-base leading-relaxed text-hero-muted">
                What we do have is a product that makes and answers real phone calls, and people who work on it every
                day and have opinions about why some of those calls go badly. Turning that into posts worth your time
                takes longer than generating them would. We think that is the right trade.
              </p>
              <p className="font-body text-base leading-relaxed text-hero-muted">
                If there is something you wish someone would explain properly — latency budgets, SIP trunk setup,
                designing a transfer-to-human moment that does not feel abrupt — tell us. Reader questions are the most
                likely thing to decide what we write first.
              </p>
            </div>

            <div className="mt-8 border-t border-white/10 pt-6">
              <Button asChild variant="hero-outline" data-testid="button-blog-suggest-topic">
                <Link href="/contact-sales">
                  Suggest a topic
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28" data-testid="section-blog-cta">
        <div className="mx-auto max-w-[1320px]">
          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40 px-6 py-14 sm:px-10 lg:px-16">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-blue-500/15 blur-3xl"
            />

            <div className="relative grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-center">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Skip the reading
                </p>
                <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                  Build a voice agent instead
                </h2>
                <p className="font-body mt-4 max-w-xl text-base leading-relaxed text-hero-muted">
                  Connect a number through Twilio or Plivo — or bring your own Twilio account and the numbers you
                  already own — point the agent at your knowledge base, and hear it handle a call. The free plan is
                  enough to find out whether this works for you.
                </p>

                <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                  <Button asChild variant="hero" size="xl" data-testid="button-blog-cta-register">
                    <Link href="/register">
                      Start for free
                      <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Link>
                  </Button>
                  <Button asChild variant="hero-outline" size="xl" data-testid="button-blog-cta-contact">
                    <Link href="/contact-sales">Contact sales</Link>
                  </Button>
                </div>
              </div>

              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <li className="rounded-2xl border border-white/10 bg-slate-950/50 p-5">
                  <Rocket className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <p className="font-body mt-3 text-base text-hero-muted">
                    Test live in the Voice Playground before any number goes public.
                  </p>
                </li>
                <li className="rounded-2xl border border-white/10 bg-slate-950/50 p-5">
                  <Server className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <p className="font-body mt-3 text-base text-hero-muted">
                    Twilio or Plivo for inbound and outbound, with SIP trunks as a plan add-on.
                  </p>
                </li>
                <li className="rounded-2xl border border-white/10 bg-slate-950/50 p-5">
                  <MessageSquare className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <p className="font-body mt-3 text-base text-hero-muted">
                    Voice on the phone or in the browser, plus WhatsApp and email the agent can send mid-call.
                  </p>
                </li>
                <li className="rounded-2xl border border-white/10 bg-slate-950/50 p-5">
                  <Globe className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <p className="font-body mt-3 text-base text-hero-muted">
                    More than 30 languages and accents out of the box.
                  </p>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
