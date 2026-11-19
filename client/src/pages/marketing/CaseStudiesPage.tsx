import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Building2,
  CalendarCheck,
  Check,
  ClipboardList,
  Database,
  FileText,
  Globe,
  Headphones,
  Home,
  Info,
  LineChart,
  MessageSquare,
  Phone,
  PhoneForwarded,
  Quote,
  Rocket,
  ShieldCheck,
  Sparkles,
  TestTube,
  Users,
  Wrench,
} from "lucide-react";

const whatWePublish = [
  {
    step: "01",
    title: "A named business that agreed to be named",
    body: "No anonymous “leading enterprise in the logistics sector.” If we can’t name the company, we don’t run the story.",
  },
  {
    step: "02",
    title: "A real person, quoted and signed off",
    body: "Quotes come from someone who actually said them, with their real name and role, and they read the piece before it goes live.",
  },
  {
    step: "03",
    title: "Numbers from their systems, not ours",
    body: "Any figure has to come out of the customer’s own reporting, with the method described — the baseline, the period, and what was being counted.",
  },
  {
    step: "04",
    title: "The setup, in enough detail to copy",
    body: "Which engine, which telephony provider, what the flow does, which tools it calls. A story you can’t reproduce isn’t useful to you.",
  },
  {
    step: "05",
    title: "What didn’t work, too",
    body: "The parts that needed rework and the calls the agent still hands to a human. Case studies that only contain wins are advertising.",
  },
];

const scenarios = [
  {
    icon: Activity,
    label: "Example: dental clinic",
    situation:
      "Two people run the front desk and the phone rings while they’re with a patient. Evenings and weekends go to voicemail.",
    setup: [
      "Inbound agent on the practice number, live outside opening hours",
      "Flow branches for booking, rescheduling, and “where are you / what do I bring”",
      "Mid-call tool call writes the appointment into the scheduling system",
      "Anything clinical transfers to the on-call number",
    ],
  },
  {
    icon: Home,
    label: "Example: real-estate brokerage",
    situation:
      "Portal enquiries arrive at all hours and go cold before an agent can call back the next morning.",
    setup: [
      "Outbound campaign over a contact list of new enquiries",
      "Qualifying questions with guardrails so the agent stays on script",
      "Books a viewing mid-call, then confirms by WhatsApp",
      "Every transcript and outcome lands in the built-in CRM",
    ],
  },
  {
    icon: Wrench,
    label: "Example: home-services contractor",
    situation:
      "Engineers are on jobs all day, so inbound calls compete with the work that’s already booked.",
    setup: [
      "One number handling both inbound calls and outbound callbacks",
      "Knowledge base built from the company site’s service-area and pricing pages",
      "Emergency keywords route straight to a human via warm transfer",
      "Webhook pushes each job request into the dispatch tool",
    ],
  },
  {
    icon: ShieldCheck,
    label: "Example: insurance agency",
    situation:
      "Renewal season means hundreds of near-identical calls that all have to be made in the same two weeks.",
    setup: [
      "Outbound renewal campaign over an imported contact list",
      "Consistent scripted capture so every record comes back in the same shape",
      "Transfers to a licensed agent the moment the caller asks for advice",
      "Recording and transcription switched on, so the audio and transcript sit on the CRM record",
    ],
  },
  {
    icon: Building2,
    label: "Example: multi-site retailer",
    situation:
      "Each store publishes its own number, and callers ask the same handful of questions in several languages.",
    setup: [
      "One agent design reused per location, each bound to its own number",
      "Multi-language handling across 30+ languages and accents",
      "Embeddable voice widget on the site so browser visitors reach the same agent",
      "The number each call came in on stored on the call record and shown in the call list",
    ],
  },
  {
    icon: Users,
    label: "Example: staffing agency",
    situation:
      "Recruiters spend the first hour of every day on screening calls that follow an identical script.",
    setup: [
      "Outbound screening campaign that runs before the team logs in",
      "Structured questions captured as fields, not free text",
      "Candidates who pass get a calendar invite booked in the same call",
      "REST API pulls the results into the existing ATS",
    ],
  },
];

const rolloutSteps = [
  {
    icon: Bot,
    title: "Build the agent",
    body: "Pick ElevenLabs Conversational AI or the OpenAI Realtime API, choose a voice, and lay out the conversation in the drag-and-drop flow builder with guardrails on what it may say.",
  },
  {
    icon: Database,
    title: "Give it something to know",
    body: "Fill the knowledge base from uploaded text documents or a URL, retrieved with RAG so answers stay grounded in your own material. Each source is imported when you add it, so re-import a page after you change it.",
  },
  {
    icon: TestTube,
    title: "Test it in the Voice Playground",
    body: "Talk to the agent live from your browser before a single real caller reaches it. Rework the flow, then test again.",
  },
  {
    icon: Phone,
    title: "Connect a number",
    body: "Bring your own Twilio account and import a number you already own, or provision through Twilio or Plivo — or a SIP trunk, if your plan includes the SIP add-on. One number can serve inbound and outbound.",
  },
  {
    icon: LineChart,
    title: "Watch the first real calls",
    body: "Recordings, transcripts, and analytics for every call, with webhooks and the REST API when you want the same data in your own systems.",
  },
];

const insteadOf = [
  {
    claim: "“Cut call-handling costs by 43%”",
    instead:
      "Your own analytics: call volume, duration, and outcomes, plus credit usage — one credit covers 60 seconds, rounded up — so you can work out your real cost per call.",
  },
  {
    claim: "“Trusted by 10,000+ businesses”",
    instead:
      "No customer count. There’s a free plan, so you can judge the product on calls you place yourself rather than on a number in a headline.",
  },
  {
    claim: "A wall of enterprise logos",
    instead:
      "An empty section until customers tell us in writing that we may use their name. Logos published without consent aren’t evidence of anything.",
  },
  {
    claim: "A five-star quote next to a stock photo",
    instead:
      "Nothing, for now. When a real named person says something worth quoting and signs off on it, it goes here.",
  },
  {
    claim: "“99.99% uptime, guaranteed”",
    instead:
      "No published figure on this page. If uptime commitments matter to your rollout, ask sales what we can put in a contract.",
  },
];

const measurables = [
  { icon: FileText, label: "Recordings and full transcripts on every call" },
  {
    icon: BarChart3,
    label: "Call analytics: volume, success rate, average duration, sentiment and per-campaign performance",
  },
  { icon: CalendarCheck, label: "Outcomes from mid-call tool calls, such as bookings made" },
  { icon: ClipboardList, label: "Records written into the built-in CRM" },
  { icon: PhoneForwarded, label: "How often the agent transferred to a human" },
  { icon: Globe, label: "Webhooks, REST API, and MCP server to export it all" },
];

export default function CaseStudiesPage() {
  return (
    <MarketingPageShell
      title="Case Studies | Atlas AI Voice Agents"
      description="We haven't published customer case studies yet, and we won't invent them. Here's what we will publish, plus clearly-labelled example scenarios for AI voice agents."
      keywords={[
        "Atlas AI case studies",
        "AI voice agent case studies",
        "voice AI customer stories",
        "AI receptionist examples",
        "voice agent use cases",
        "AI call automation examples",
      ]}
    >
      <div data-testid="page-case-studies">
        <MarketingPageHero
          eyebrow="Case studies"
          title="No customer stories here yet — and none invented"
          subtitle="Atlas AI is early. Rather than dress up a stock photo as a happy customer, we’ve left this page honest: what we will publish when we have it, and clearly-labelled examples of what a voice agent can be set up to do."
        />

        {/* Empty state + be-our-first CTA */}
        <section className="relative bg-transparent px-5 pt-10 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-900/40 px-4 py-1.5">
                  <Info className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                  <span className="font-body text-sm text-hero-muted">This page is deliberately empty</span>
                </div>

                <h2 className="font-heading mt-6 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  We&rsquo;re publishing our first customer stories soon
                </h2>

                <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
                  There are no case studies on this page because we haven&rsquo;t published one yet. Not a placeholder,
                  not a redesign in progress &mdash; we simply don&rsquo;t have a customer story we&rsquo;re allowed to
                  tell in full, with a real name attached and numbers we can stand behind.
                </p>

                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  Plenty of software marketing fills this gap with anonymous logos and invented percentages. We&rsquo;d
                  rather you see the gap. If you&rsquo;re weighing Atlas AI up, judge it on the product: build an agent,
                  call it yourself from the Voice Playground, and decide from there.
                </p>

                <div className="mt-8 flex flex-col gap-4 sm:flex-row">
                  <Button asChild variant="hero" size="xl" data-testid="button-case-studies-hero-sales">
                    <Link href="/contact-sales">
                      Want to be our first case study?
                      <ArrowRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                  <Button asChild variant="hero-outline" size="xl" data-testid="button-case-studies-hero-register">
                    <Link href="/register">Start free instead</Link>
                  </Button>
                </div>
              </div>

              <div className="rounded-2xl border border-blue-400/20 bg-gradient-to-b from-slate-900/70 to-slate-900/30 p-6 sm:p-8">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                  <Quote className="h-5 w-5 text-blue-300" aria-hidden="true" />
                </div>
                <h3 className="font-heading mt-5 text-xl text-hero-foreground">Be the first story on this page</h3>
                <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                  If you&rsquo;re running voice agents on Atlas AI, or about to, we&rsquo;d like to write it up properly
                  &mdash; with your team, on your terms, and nothing published without your approval.
                </p>

                <ul className="mt-6 space-y-3 border-t border-white/10 pt-6">
                  {[
                    "A short conversation about what you built and why",
                    "You review every word before anything is published",
                    "You choose what stays off the record",
                    "Hands-on help from our team while you roll out",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>

                <Button
                  asChild
                  variant="hero"
                  className="mt-8 w-full rounded-full"
                  data-testid="button-case-studies-first-story"
                >
                  <Link href="/contact-sales">
                    Talk to us
                    <ArrowRight className="ml-1 h-4 w-4" />
                  </Link>
                </Button>
                <p className="font-body mt-3 text-center text-sm text-hero-muted">
                  No obligation to publish anything.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Publishing standard — numbered steps */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Our standard
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                What has to be true before a story appears here
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Five conditions. If a story can&rsquo;t meet all five, it stays unpublished &mdash; which is why this
                page is currently empty.
              </p>
            </div>

            <ol className="mx-auto mt-14 max-w-4xl divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {whatWePublish.map((item) => (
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

        {/* Illustrative scenarios — unmistakably hypothetical */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Hypothetical examples
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                What a setup could look like in six kinds of business
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                These are written illustrations of how the product can be configured. They describe capabilities, not
                results.
              </p>
            </div>

            <div className="mx-auto mt-10 max-w-4xl rounded-2xl border border-amber-400/25 bg-slate-900/40 p-6">
              <div className="flex items-start gap-4">
                <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
                <p className="font-body text-base leading-relaxed text-hero-muted">
                  <span className="text-hero-foreground">Read this first:</span> none of the six cards below is a
                  customer. They are invented, unattributed scenarios written by us to show what an Atlas AI agent can be
                  configured to do. No business named or implied here uses Atlas AI, and no outcome, saving, or result is
                  being claimed.
                </p>
              </div>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {scenarios.map((scenario) => (
                <div
                  key={scenario.label}
                  className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                      <scenario.icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                    </div>
                    <span className="font-body rounded-full border border-amber-400/25 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-amber-300">
                      Not a customer
                    </span>
                  </div>

                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{scenario.label}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{scenario.situation}</p>

                  <p className="font-body mt-5 text-xs font-semibold uppercase tracking-[0.14em] text-brand-teal">
                    What such a business could set up
                  </p>
                  <ul className="mt-3 space-y-2 border-t border-white/10 pt-4">
                    {scenario.setup.map((point) => (
                      <li key={point} className="flex items-start gap-2.5">
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                        <span className="font-body text-base text-hero-muted">{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="mx-auto mt-10 max-w-4xl rounded-2xl border border-white/10 bg-slate-900/40 p-6">
              <div className="flex items-start gap-4">
                <Info className="mt-0.5 h-5 w-5 shrink-0 text-hero-muted" aria-hidden="true" />
                <div>
                  <h3 className="font-heading text-base text-hero-foreground">
                    One thing these scenarios can&rsquo;t do yet: retention
                  </h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                    There is no retention policy engine in the product today, so none of the setups above can be given a
                    retention window that expires recordings or transcripts on a schedule, and there is no self-serve
                    control for deleting a call record either. Contacts and knowledge-base sources you can remove
                    yourself, from the dashboard or the REST API. If a fixed retention period or a documented deletion
                    process is a condition of going live in your industry, raise it with us before you build rather
                    than after.
                  </p>
                  <Link
                    href="/contact-sales"
                    className="font-body mt-4 inline-flex items-center gap-1.5 text-base font-medium text-blue-300 hover:text-blue-200"
                    data-testid="link-case-studies-retention-contact"
                  >
                    Talk to us about retention
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </div>

            <p className="font-body mx-auto mt-10 max-w-3xl text-center text-sm text-hero-muted">
              Every scenario above is fictional and unattributed. Nothing on this page should be read as a customer
              reference or a measured outcome.
            </p>
          </div>
        </section>

        {/* Rollout — two-column split with stepped list */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
              <div className="lg:sticky lg:top-24">
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Instead of a story
                </p>
                <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  Run your own pilot and write the case study yourself
                </h2>
                <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
                  The fastest way to find out whether a voice agent works for your business is to build one and call it.
                  This is the sequence the product is designed around &mdash; you can get through it without talking to
                  anyone, on the free plan.
                </p>
                <div className="mt-8">
                  <Button asChild variant="hero" size="xl" data-testid="button-case-studies-pilot-register">
                    <Link href="/register">
                      Build an agent free
                      <ArrowRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>

              <ol className="space-y-4">
                {rolloutSteps.map((step, index) => (
                  <li
                    key={step.title}
                    className="flex items-start gap-5 rounded-2xl border border-white/10 bg-slate-900/40 p-6"
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                      <step.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="font-heading text-base text-hero-foreground sm:text-lg">
                        <span className="text-blue-300/70">{String(index + 1).padStart(2, "0")}</span>{" "}
                        {step.title}
                      </h3>
                      <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* Comparison rows — what you won't find, and what you get instead */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Straight answers
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The claims you won&rsquo;t find on this page
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Each of these is standard on a case-studies page. Here&rsquo;s what sits in its place.
              </p>
            </div>

            <div className="mx-auto mt-14 max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <div className="hidden grid-cols-2 gap-8 border-b border-white/10 px-8 py-4 md:grid">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.14em] text-hero-muted">
                  What we won&rsquo;t claim
                </p>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.14em] text-brand-teal">
                  What you get instead
                </p>
              </div>

              <div className="divide-y divide-white/10">
                {insteadOf.map((row) => (
                  <div key={row.claim} className="grid grid-cols-1 gap-4 p-6 sm:p-8 md:grid-cols-2 md:gap-8">
                    <div>
                      <p className="font-body mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-hero-muted md:hidden">
                        What we won&rsquo;t claim
                      </p>
                      <p className="font-heading text-base leading-relaxed text-hero-foreground/70 line-through decoration-white/25">
                        <span className="sr-only">We do not claim: </span>
                        {row.claim}
                      </p>
                    </div>
                    <div>
                      <p className="font-body mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-brand-teal md:hidden">
                        What you get instead
                      </p>
                      <p className="font-body text-base leading-relaxed text-hero-muted">
                        <span className="sr-only">Instead: </span>
                        {row.instead}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mx-auto mt-10 max-w-4xl">
              <h3 className="font-heading text-center text-xl text-hero-foreground">
                What you can measure in your own account
              </h3>
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {measurables.map((item) => (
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
          </div>
        </section>

        {/* Prose block — while you wait */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-3xl">
            <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
              While this page fills up
            </p>
            <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
              Better evidence than a case study
            </h2>
            <p className="font-body mt-5 text-base leading-relaxed text-hero-muted sm:text-lg">
              A case study tells you what worked for someone whose business isn&rsquo;t yours. A ten-minute test tells
              you what happens on your calls, with your script, in your accent, on your number. The second one is
              available right now.
            </p>
            <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
              Create an agent on either engine, wire up a knowledge base, and talk to it live in the Voice Playground
              from your browser. When it holds up, connect a number &mdash; your own Twilio account and existing numbers
              work fine &mdash; and let it take real calls while you read the transcripts.
            </p>

            <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                { icon: Sparkles, title: "Voice Playground", body: "Talk to your agent from the browser before it ever answers a real call." },
                { icon: Headphones, title: "Website widget", body: "Drop an embeddable voice widget on your site and route browser mic calls to the same agent." },
                { icon: MessageSquare, title: "Written follow-up", body: "Mid-call, the agent can send a WhatsApp message or an email, so the confirmation arrives in writing." },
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
                Get started
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Write the first story on this page
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Start free and build an agent today, or talk to us about a rollout &mdash; and about being the first
                customer we write up. Billing is credit-based: one credit covers 60 seconds of call time, rounded up.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-case-studies-cta-register">
                  <Link href="/register">
                    Start free
                    <ArrowRight className="ml-1 h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-case-studies-cta-sales">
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
