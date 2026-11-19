import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Building2,
  Code,
  CreditCard,
  FileText,
  Headphones,
  MessageSquare,
  PlayCircle,
  Sparkles,
  Webhook,
} from "lucide-react";
import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Button } from "@/components/ui/button";

/**
 * Builds the support address the same way the in-app menus do: support@<hostname>.
 * Returns null when the current hostname is not a real public domain (local dev,
 * an IP address, a preview host with no dot) so we never render a broken mailto.
 */
function resolveSupportEmail(): string | null {
  if (typeof window === "undefined") return null;

  const hostname = window.location.hostname?.trim().toLowerCase() ?? "";
  if (!hostname) return null;

  const domain = hostname.replace(/^www\./, "");

  // No dot at all (localhost, internal hostnames) or a raw IPv4/IPv6 literal.
  if (!domain.includes(".")) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(domain)) return null;
  if (domain.includes(":")) return null;

  return `support@${domain}`;
}

const routingRows: Array<{ situation: string; destination: string; href: string; note: string }> = [
  {
    situation: "You want to hear an agent talk before you commit to anything",
    destination: "Start free",
    href: "/register",
    note: "The Voice Playground lets you test an agent live from your browser.",
  },
  {
    situation: "You need pricing for a volume of calls the public plans don't cover",
    destination: "Talk to sales",
    href: "/contact-sales",
    note: "Billing is credit-based — 1 credit is 60 seconds of call time, rounded up.",
  },
  {
    situation: "Something in your account is broken or behaving unexpectedly",
    destination: "Email support",
    href: "#channels",
    note: "Failed calls, number imports, webhooks that stopped firing, credit questions.",
  },
  {
    situation: "You're wiring Atlas AI into your own product or stack",
    destination: "API reference",
    href: "/api-reference",
    note: "REST endpoints, webhook payloads, and the MCP server.",
  },
  {
    situation: "You're bringing your own Twilio account or a SIP trunk",
    destination: "Read the docs",
    href: "/docs",
    note: "Connect your own Twilio or Plivo credentials and import numbers you already own.",
  },
  {
    situation: "Your security or procurement team has questions before you can buy",
    destination: "Talk to sales",
    href: "/contact-sales",
    note: "Send the questionnaire along and we'll route it to the right person.",
  },
];

const messageChecklist: Array<{ title: string; body: string }> = [
  {
    title: "The account email you signed up with",
    body: "It's the fastest way for us to find your workspace. If your team has more than one workspace, say which one.",
  },
  {
    title: "What you were trying to do",
    body: "\"Import a number I own in Twilio\" or \"run an outbound campaign over a contact list\" tells us more than \"it doesn't work\".",
  },
  {
    title: "Which engine and channel",
    body: "ElevenLabs or OpenAI Realtime, Twilio or Plivo or SIP, inbound or outbound, phone or the web widget — the failure modes differ.",
  },
  {
    title: "A call ID, timestamp, or campaign name",
    body: "Anything that points at a specific record. Recordings and transcripts are stored per call, so one ID usually resolves the question.",
  },
  {
    title: "What you expected instead",
    body: "Especially for agent behaviour: quote the line the agent said and the line you wanted. That's what we tune flows and guardrails against.",
  },
];

const selfServe: Array<{ icon: typeof Sparkles; title: string; body: string; href: string; label: string }> = [
  {
    icon: PlayCircle,
    title: "Hear it first",
    body: "The Voice Playground runs a live agent in your browser, so you can iterate on a prompt or a flow before a single real call goes out.",
    href: "/register",
    label: "Open a free account",
  },
  {
    icon: Webhook,
    title: "Wire it up",
    body: "Webhooks, the REST API, and an MCP server cover the integration side — including function calls the agent makes mid-conversation.",
    href: "/api-reference",
    label: "See the API reference",
  },
  {
    icon: CreditCard,
    title: "Check the maths",
    body: "Credits are billed per minute of call time, rounded up, on both the Free and Pro plans. The pricing page shows how that adds up.",
    href: "/pricing",
    label: "See pricing",
  },
];

export default function ContactPage() {
  const [supportEmail, setSupportEmail] = useState<string | null>(null);

  useEffect(() => {
    setSupportEmail(resolveSupportEmail());
  }, []);

  const supportHref = supportEmail ? `mailto:${supportEmail}` : "/contact-sales";

  return (
    <MarketingPageShell
      title="Contact Atlas AI — Sales, Support, Docs and API"
      description="Reach the Atlas AI team. Talk to sales about AI voice agents, email support about your account, or jump straight into the documentation and API reference."
      keywords={[
        "contact Atlas AI",
        "AI voice agent support",
        "voice agent sales",
        "Atlas AI documentation",
        "Atlas AI API reference",
        "voice AI contact",
      ]}
    >
      <div data-testid="page-contact">
        <MarketingPageHero
          eyebrow="Contact"
          title="Tell us what you're trying to do"
          subtitle="Four ways in, depending on whether you're evaluating Atlas AI, running it in production, or building on top of it. Pick the one that matches your question and you'll skip a round trip."
        />

        {/* Channels */}
        <section id="channels" className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Channels
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl">
                Where your message should land
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted">
                Sales and support are different desks. Sending a question to the right one is the single
                biggest thing you can do to get a useful answer quickly.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
              {/* Sales */}
              <div className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                  <Building2 className="h-5 w-5 text-blue-300" aria-hidden="true" />
                </div>
                <h3 className="font-heading mt-5 text-lg text-hero-foreground">Talk to sales</h3>
                <p className="font-body mt-3 text-base text-hero-muted">
                  Best for evaluations and rollouts: call volumes beyond the public plans, SIP trunking,
                  bring-your-own-Twilio setups, security review, or a walkthrough of outbound campaigns
                  against your own use case.
                </p>
                <p className="font-body mt-4 text-sm text-hero-muted/80">
                  A short form — name, email, and what you're trying to build. Nothing else required.
                </p>
                <div className="mt-6 pt-2">
                  <Button asChild variant="hero" className="rounded-full" data-testid="button-contact-sales">
                    <Link href="/contact-sales">
                      Contact sales
                      <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>

              {/* Support */}
              <div className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/5">
                  <Headphones className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </div>
                <h3 className="font-heading mt-5 text-lg text-hero-foreground">Get support</h3>
                <p className="font-body mt-3 text-base text-hero-muted">
                  Best for anything already running: a call that failed, a number that won't import, a
                  webhook that stopped firing, a knowledge base that isn't syncing, or a question about
                  credits on your account.
                </p>
                <p className="font-body mt-4 min-h-[1.5rem] text-sm text-hero-muted/80">
                  {supportEmail ? (
                    <span className="break-all font-mono text-hero-foreground">{supportEmail}</span>
                  ) : (
                    <span>Support runs by email from the address on your workspace's domain.</span>
                  )}
                </p>
                <div className="mt-6 pt-2">
                  <Button
                    asChild
                    variant="hero-outline"
                    className="rounded-full"
                    data-testid="button-support-email"
                  >
                    {supportEmail ? (
                      <a href={supportHref}>
                        Email support
                        <ArrowUpRight className="ml-2 h-4 w-4" aria-hidden="true" />
                      </a>
                    ) : (
                      <Link href="/contact-sales">
                        Send us a message
                        <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                      </Link>
                    )}
                  </Button>
                </div>
              </div>

              {/* Docs */}
              <div className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/5">
                  <BookOpen className="h-5 w-5 text-blue-300" aria-hidden="true" />
                </div>
                <h3 className="font-heading mt-5 text-lg text-hero-foreground">Read the docs</h3>
                <p className="font-body mt-3 text-base text-hero-muted">
                  Setup, in order: create an agent on ElevenLabs or the OpenAI Realtime API, connect Twilio
                  or Plivo, bind a number for inbound and outbound, build a flow in the drag-and-drop
                  builder, point a knowledge base at your site, and embed the web widget.
                </p>
                <p className="font-body mt-4 text-sm text-hero-muted/80">
                  Most "how do I…" questions are already answered here.
                </p>
                <div className="mt-6 pt-2">
                  <Button asChild variant="hero-outline" className="rounded-full" data-testid="button-read-docs">
                    <Link href="/docs">
                      Open the docs
                      <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>

              {/* API */}
              <div className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/5">
                  <Code className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </div>
                <h3 className="font-heading mt-5 text-lg text-hero-foreground">API reference</h3>
                <p className="font-body mt-3 text-base text-hero-muted">
                  For developers: REST endpoints, authentication, webhook payloads for call events and
                  transcripts, the function-calling contract agents use mid-call, and the MCP server for
                  driving Atlas AI from your own tooling.
                </p>
                <p className="font-body mt-4 text-sm text-hero-muted/80">
                  Read this before asking us whether something is possible — usually the endpoint answers it.
                </p>
                <div className="mt-6 pt-2">
                  <Button asChild variant="hero-outline" className="rounded-full" data-testid="button-api-reference">
                    <Link href="/api-reference">
                      View the API reference
                      <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Routing rows */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)] lg:gap-16">
              <div className="lg:sticky lg:top-28 lg:self-start">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Fastest path
                </p>
                <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl">
                  Still not sure? Find your situation
                </h2>
                <p className="font-body mt-4 text-base text-hero-muted">
                  Common reasons people write in, and where each one actually gets resolved. Nothing here
                  needs a meeting first.
                </p>
              </div>

              <div className="divide-y divide-white/10 border-y border-white/10">
                {routingRows.map((row) => (
                  <div
                    key={row.situation}
                    className="flex flex-col gap-3 py-6 sm:flex-row sm:items-start sm:justify-between sm:gap-8"
                  >
                    <div className="sm:max-w-xl">
                      <p className="font-body text-base text-hero-foreground">{row.situation}</p>
                      <p className="font-body mt-1.5 text-sm text-hero-muted">{row.note}</p>
                    </div>
                    {row.href.startsWith("#") ? (
                      <a
                        href={row.href}
                        className="font-body inline-flex shrink-0 items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                      >
                        {row.destination}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </a>
                    ) : (
                      <Link
                        href={row.href}
                        className="font-body inline-flex shrink-0 items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                      >
                        {row.destination}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* What to include */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-10 lg:p-14">
              <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:gap-16">
                <div>
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/5">
                    <MessageSquare className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </div>
                  <h2 className="font-heading mt-5 text-2xl text-hero-foreground sm:text-3xl">
                    What to include in your message
                  </h2>
                  <p className="font-body mt-4 text-base text-hero-muted">
                    Voice agents touch a lot of moving parts — a speech engine, a telephony provider, a
                    flow, a knowledge base, and whatever tools the agent calls mid-conversation. Five lines
                    of context usually turn a three-email thread into one reply.
                  </p>
                  <p className="font-body mt-4 text-base text-hero-muted">
                    None of it is mandatory. Write in with a one-liner if that's all you have.
                  </p>
                </div>

                <ol className="space-y-6">
                  {messageChecklist.map((item, index) => (
                    <li key={item.title} className="flex gap-4 sm:gap-5">
                      <span className="font-heading mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-400/20 bg-blue-500/10 text-sm text-blue-200">
                        {index + 1}
                      </span>
                      <div>
                        <p className="font-body text-base font-medium text-hero-foreground">{item.title}</p>
                        <p className="font-body mt-1.5 text-base text-hero-muted">{item.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </section>

        {/* Self-serve strip */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Before you write in
              </p>
              <h2 className="font-heading mt-4 text-2xl text-hero-foreground sm:text-3xl">
                Three things you can answer yourself right now
              </h2>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-x-10 gap-y-10 border-t border-white/10 pt-10 md:grid-cols-3">
              {selfServe.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="md:border-l md:border-white/10 md:pl-8 md:first:border-l-0 md:first:pl-0">
                    <Icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                    <h3 className="font-heading mt-4 text-lg text-hero-foreground">{item.title}</h3>
                    <p className="font-body mt-3 text-base text-hero-muted">{item.body}</p>
                    <Link
                      href={item.href}
                      className="font-body mt-4 inline-flex items-center gap-1.5 text-base font-medium text-blue-300 transition-colors hover:text-blue-200"
                    >
                      {item.label}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Honest expectations */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-3xl">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/5">
              <FileText className="h-5 w-5 text-brand-teal" aria-hidden="true" />
            </div>
            <h2 className="font-heading mt-5 text-2xl text-hero-foreground sm:text-3xl">
              A few honest notes about reaching us
            </h2>
            <div className="mt-6 space-y-5 border-l border-white/10 pl-6">
              <p className="font-body text-base text-hero-muted">
                <span className="text-hero-foreground">We don't publish a support phone number or a postal
                address on this page.</span>{" "}
                Everything routes through the channels above, which keeps requests attached to your account
                and to the call records they're about.
              </p>
              <p className="font-body text-base text-hero-muted">
                <span className="text-hero-foreground">We don't advertise a response-time guarantee here
                either.</span>{" "}
                Quoting a number we haven't committed to contractually would be worse than saying nothing.
                If response times are part of your requirements, raise it with sales and get it in writing
                rather than reading it off a marketing page.
              </p>
              <p className="font-body text-base text-hero-muted">
                <span className="text-hero-foreground">Sales questions in the support inbox get forwarded,
                and vice versa</span> — it just costs you a day. The two desks look at different things:
                support has your workspace open, sales has the commercial and security conversation.
              </p>
              <p className="font-body text-base text-hero-muted">
                <span className="text-hero-foreground">Case studies are still being written.</span>{" "}
                We'd rather show none than invent one, so there's no logo wall on this page yet. If you're
                building something with Atlas AI you'd be happy to talk about publicly, tell sales — we'd
                like to be the ones writing it up.
              </p>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-[1320px]">
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40 px-6 py-14 text-center sm:px-10 lg:px-16 lg:py-20">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                <Sparkles className="h-5 w-5 text-blue-300" aria-hidden="true" />
              </div>
              <h2 className="font-heading mx-auto mt-6 max-w-2xl text-balance text-2xl text-hero-foreground sm:text-3xl md:text-4xl">
                The quickest answer is usually a live agent on the line
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Create a free account and test an agent from your browser in the Voice Playground — or bring
                your use case to sales and we'll go through it with you.
              </p>
              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-contact-cta-register">
                  <Link href="/register">
                    Start free
                    <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-contact-cta-sales">
                  <Link href="/contact-sales">Talk to sales</Link>
                </Button>
              </div>
              <p className="font-body mt-6 text-sm text-hero-muted">
                Free and Pro plans are credit-based — 1 credit covers 60 seconds of call time, rounded up.
              </p>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
