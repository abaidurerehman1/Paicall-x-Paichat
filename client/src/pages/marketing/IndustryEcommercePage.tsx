import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ArrowRight,
  Bot,
  Check,
  Clock,
  Code,
  Database,
  Globe,
  Headphones,
  Heart,
  ListChecks,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  PhoneForwarded,
  PhoneIncoming,
  PhoneOutgoing,
  RotateCcw,
  Server,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  Webhook,
  Workflow,
} from "lucide-react";

const heroHighlights = [
  { icon: Headphones, label: "Answers inbound and runs outbound campaigns" },
  { icon: Sparkles, label: "Test the agent live in the Voice Playground" },
  { icon: Globe, label: "30+ languages and accents on one number" },
];

const painPoints = [
  {
    icon: Package,
    title: "“Where is my order?” swallows the queue",
    body: "The same three questions — has it shipped, where is it now, when does it land — arrive all day and crowd out the calls that actually need a person.",
  },
  {
    icon: ShoppingCart,
    title: "Carts go quiet and stay quiet",
    body: "An abandoned checkout gets an email, maybe two, and then nothing. Nobody has the hours to phone the ones that were nearly done.",
  },
  {
    icon: MapPin,
    title: "A failed delivery becomes a refund",
    body: "Missed drop-offs sit in a spreadsheet until the parcel goes back to the warehouse and the order turns into a return you paid to ship twice.",
  },
  {
    icon: TrendingUp,
    title: "Peak season breaks the staffing plan",
    body: "Volume triples for six weeks. Hiring and training for that spike costs more than the margin it protects — and then it is over.",
  },
];

const useCases = [
  {
    icon: Package,
    title: "Order-status calls",
    body: "The agent takes the order number or phone number, looks the order up mid-call through a function call to your systems, and reads back the real status instead of a script.",
    points: ["Inbound pickup on the first ring", "Live lookup against your order data", "Transfer to a human when it is not routine"],
  },
  {
    icon: ShoppingCart,
    title: "Abandoned-cart recovery",
    body: "Run an outbound campaign over a list of abandoned checkouts. The agent asks what stopped them, answers the objection from your knowledge base, and offers a way to finish.",
    points: ["Campaigns over contact lists", "Answers grounded in your product docs", "Follow-up link sent by SMS, email or WhatsApp"],
  },
  {
    icon: MapPin,
    title: "Delivery & failed-delivery follow-up",
    body: "Call the customer the courier could not reach, confirm the address, rebook a slot, and capture delivery instructions before the parcel starts its journey back.",
    points: ["Rebook a delivery window mid-call", "Capture access notes and corrections", "Outcome written back to your systems"],
  },
  {
    icon: RotateCcw,
    title: "Returns and exchange intake",
    body: "Take the return over the phone in a consistent structure — order, item, reason, condition — and route anything outside policy to a human rather than guessing.",
    points: ["Structured capture every time", "Guardrails keep the agent inside policy", "Exchange offered before a refund is booked"],
  },
  {
    icon: Star,
    title: "Post-purchase CSAT surveys",
    body: "A short call a few days after delivery gets you an answer from customers who would never open a survey email — and the transcript explains the score.",
    points: ["Two or three questions, then out", "Scores and reasons stored per contact", "Detractors flagged for a callback"],
  },
  {
    icon: Heart,
    title: "VIP win-back campaigns",
    body: "Segment the customers who used to order every month and stopped, then call them like a person would: what changed, what would bring them back.",
    points: ["Outbound over any contact list", "Personalised from your CRM fields", "Objections captured verbatim for merchandising"],
  },
];

const transcript = [
  {
    who: "agent",
    text: "Hi, this is the delivery team calling about the order placed on Tuesday. The courier tried this morning and nobody was in — is now a good time to sort it out?",
  },
  { who: "caller", text: "Yeah, go ahead. I was at work all day." },
  {
    who: "agent",
    text: "No problem at all. I can rebook it. I have tomorrow between nine and twelve, or Thursday after five — which suits you better?",
  },
  { who: "caller", text: "Thursday after five. And if I'm running late, can they leave it next door?" },
  { who: "agent", text: "I can add that as a delivery note. Which house number should I put down?" },
  { who: "caller", text: "Forty-one, right next door." },
  {
    who: "agent",
    text: "Done — Thursday after five, leave with number forty-one if you're out. I'm sending you a text with the tracking link now. Anything else I can help with?",
  },
];

const behindTheScenes = [
  {
    step: "01",
    title: "Dialled from a campaign list",
    body: "The failed delivery landed on a contact list. An outbound campaign called it at a sensible hour instead of a person working through a spreadsheet.",
  },
  {
    step: "02",
    title: "Looked the order up live",
    body: "A function call ran mid-conversation against your order and carrier data, so the agent talked about the real parcel, not a generic status.",
  },
  {
    step: "03",
    title: "Rebooked and annotated",
    body: "The new slot and the delivery note were written back through another tool call, and the tracking link went out over SMS before the call ended.",
  },
  {
    step: "04",
    title: "Left a clean record",
    body: "Recording, transcript, and outcome landed in the built-in CRM and fired a webhook, so your own systems saw it without anyone retyping it.",
  },
];

const inboundJobs = [
  "Order status and tracking questions",
  "Returns and exchange intake",
  "Delivery reschedules the customer initiates",
  "Product and stock questions answered from your knowledge base",
  "Overflow when your human queue is already full",
  "After-hours and weekend cover instead of voicemail",
];

const outboundJobs = [
  "Abandoned-cart recovery calls",
  "Failed-delivery and address-correction follow-up",
  "Delivery confirmation before a courier is dispatched",
  "Post-purchase CSAT and review requests",
  "VIP and lapsed-customer win-back",
  "Back-in-stock and pre-order notification calls",
];

const stackSurfaces = [
  {
    icon: Webhook,
    title: "Webhooks",
    body: "Every call outcome can fire a webhook the moment it completes, so your OMS, helpdesk, or data warehouse hears about it without polling.",
  },
  {
    icon: Code,
    title: "REST API",
    body: "Create agents, launch outbound campaigns, push contact lists, and pull calls, recordings, and transcripts programmatically.",
  },
  {
    icon: Server,
    title: "MCP server",
    body: "Expose Atlas AI to your own AI tooling over MCP when you would rather drive the platform from an agent you already run.",
  },
  {
    icon: Workflow,
    title: "Function calling mid-call",
    body: "Define the actions the agent may take while the customer is still on the line: look up an order, book a slot, update the CRM, send an email or WhatsApp message, transfer to a human.",
  },
  {
    icon: Database,
    title: "Knowledge base with RAG",
    body: "Point it at your store, help centre, or shipping-policy pages and it auto-syncs, so answers about delivery times and returns windows stay current.",
  },
  {
    icon: MessageSquare,
    title: "Omnichannel follow-up",
    body: "Voice, chat, SMS, email, and WhatsApp from the same agent — plus an embeddable widget that lets a shopper talk to it from your site through the browser mic.",
  },
];

const dataFlow = [
  {
    step: "01",
    title: "Something happens in your store",
    body: "A checkout is abandoned, a delivery fails, an order is marked delivered. You send that event to Atlas AI over the API, or drop the contacts into a list.",
  },
  {
    step: "02",
    title: "The agent has the conversation",
    body: "Inbound or outbound, on your Twilio, Plivo, or SIP number, inside a flow you built and approved in the drag-and-drop builder.",
  },
  {
    step: "03",
    title: "The result comes back",
    body: "Tool calls write to your systems during the call; webhooks and the API carry the recording, transcript, and outcome afterwards.",
  },
];

const telephonyFacts = [
  {
    icon: Phone,
    label: "Bring your own Twilio",
    body: "Connect the Twilio account you already have and import numbers you already own, or run on Twilio, Plivo, or a SIP trunk.",
  },
  {
    icon: Bot,
    label: "Two voice engines",
    body: "Build on ElevenLabs Conversational AI or the OpenAI Realtime API and pick a voice that matches the brand.",
  },
  {
    icon: Activity,
    label: "Recordings and analytics",
    body: "Call recordings, transcripts, and analytics in one place, so you can hear why a recovery call worked and why the next one did not.",
  },
];

export default function IndustryEcommercePage() {
  return (
    <MarketingPageShell
      title="AI Voice Agents for E-Commerce & Online Retail | Atlas AI"
      description="AI voice agents for online stores: order-status calls, abandoned-cart recovery, failed-delivery follow-up, returns intake, CSAT surveys, and VIP win-back campaigns."
      keywords={[
        "AI voice agent ecommerce",
        "abandoned cart recovery calls",
        "order status automation",
        "failed delivery follow up",
        "returns intake automation",
        "post purchase CSAT survey calls",
        "ecommerce customer service AI",
      ]}
    >
      <div data-testid="page-industry-ecommerce">
        <MarketingPageHero
          eyebrow="For e-commerce"
          title="The post-purchase phone line, fully staffed"
          subtitle="Atlas AI voice agents answer order-status calls, chase abandoned carts, rescue failed deliveries, take returns, and run win-back campaigns — looking up the real order and writing the outcome back while the customer is still on the line."
        />

        {/* Hero CTA + highlight strip */}
        <section className="relative bg-transparent px-5 pt-10 sm:px-6">
          <div className="mx-auto max-w-[1320px]">
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
              <Button asChild variant="hero" size="xl" data-testid="button-ecommerce-hero-register">
                <Link href="/register">
                  Start free
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild variant="hero-outline" size="xl" data-testid="button-ecommerce-hero-sales">
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>

            <div className="mx-auto mt-10 grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
              {heroHighlights.map((item) => (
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
                  The gap
                </p>
                <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  The money is made after checkout, and nobody is on the phone
                </h2>
                <p className="font-body mt-5 text-base text-hero-muted sm:text-lg">
                  Online retail is happy to automate the sale and then leaves everything around it to email. Tracking
                  questions, missed deliveries, returns, the customer who filled a cart and vanished — all of it lands
                  in an inbox queue that a small team works through days later.
                </p>
                <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                  A voice agent takes the repeatable half of that work. It answers the routine calls, places the ones
                  nobody has time to make, and hands anything unusual to a human with the transcript already attached.
                </p>
                <div className="mt-8">
                  <Button
                    asChild
                    variant="hero-outline"
                    className="rounded-full"
                    data-testid="button-ecommerce-problem-sales"
                  >
                    <Link href="/contact-sales">
                      Map it to your store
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
                Six calls an online store should be making — or answering
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Start with one, prove it, then add the next. Each is a flow you build and approve in the visual builder,
                with guardrails so the agent stays inside it.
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
                Rescuing a parcel that was about to go back
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                An illustrative outbound call — the kind of thing a homeware or apparel store might set up after a
                courier reports a failed delivery. It is a written example, not a recording of a real customer.
              </p>
            </div>

            <div className="mx-auto mt-14 max-w-3xl overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <div className="flex items-center gap-3 border-b border-white/10 px-6 py-4">
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-blue-400/20 bg-blue-500/10">
                  <PhoneOutgoing className="h-4 w-4 text-blue-300" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-heading text-sm text-hero-foreground">
                    Outbound call &middot; failed-delivery follow-up
                  </p>
                  <p className="font-body text-xs text-hero-muted">Illustrative example &middot; not a real customer</p>
                </div>
              </div>

              <div className="space-y-4 p-6">
                {transcript.map((line, index) => (
                  <div key={index} className={line.who === "agent" ? "flex justify-start" : "flex justify-end"}>
                    <div
                      className={
                        line.who === "agent"
                          ? "max-w-[85%] rounded-2xl rounded-tl-sm border border-blue-400/20 bg-blue-500/10 px-4 py-3"
                          : "max-w-[85%] rounded-2xl rounded-tr-sm border border-white/10 bg-slate-950/60 px-4 py-3"
                      }
                    >
                      <p className="font-body mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand-teal">
                        {line.who === "agent" ? "Agent" : "Customer"}
                      </p>
                      <p className="font-body text-base leading-relaxed text-hero-muted">{line.text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mx-auto mt-12 max-w-3xl text-center">
              <h3 className="font-heading text-xl text-hero-foreground">What ran underneath</h3>
              <p className="font-body mt-3 text-base text-hero-muted">
                Nothing in that call was improvised. Four things happened around it.
              </p>
            </div>

            <ol className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              {behindTheScenes.map((item) => (
                <li key={item.step} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <span className="font-heading text-2xl leading-none text-blue-300/70">{item.step}</span>
                  <h4 className="font-heading mt-4 text-base text-hero-foreground">{item.title}</h4>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </li>
              ))}
            </ol>

            <div className="mx-auto mt-10 flex max-w-3xl items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/40 p-5">
              <PhoneForwarded className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
              <p className="font-body text-base leading-relaxed text-hero-muted">
                Swap the trigger and the same machinery runs an abandoned-cart call, a returns intake, or a two-question
                CSAT survey. Anything the flow is not allowed to decide — a refund outside policy, an angry escalation —
                transfers to a human or queues a callback with the transcript attached.
              </p>
            </div>
          </div>
        </section>

        {/* Inbound / outbound split */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Both directions
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                One number can answer and call out
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Inbound agents bind to a phone number. Outbound campaigns run over contact lists. The same number can do
                both, so customers see one identity for your store.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                    <PhoneIncoming className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  </span>
                  <h3 className="font-heading text-lg text-hero-foreground">Inbound, when they call you</h3>
                </div>
                <ul className="mt-6 space-y-3">
                  {inboundJobs.map((job) => (
                    <li key={job} className="flex items-start gap-2.5">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{job}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                    <PhoneOutgoing className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  </span>
                  <h3 className="font-heading text-lg text-hero-foreground">Outbound, when you call them</h3>
                </div>
                <ul className="mt-6 space-y-3">
                  {outboundJobs.map((job) => (
                    <li key={job} className="flex items-start gap-2.5">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{job}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
              {telephonyFacts.map((fact) => (
                <div key={fact.label} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <fact.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading mt-4 text-base text-hero-foreground">{fact.label}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{fact.body}</p>
                </div>
              ))}
            </div>

            <div className="mx-auto mt-10 flex max-w-3xl items-start gap-3 rounded-2xl border border-blue-400/20 bg-slate-900/40 p-6">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-300" aria-hidden="true" />
              <div>
                <h3 className="font-heading text-base text-hero-foreground">Calling customers is your call to make</h3>
                <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                  Outbound rules differ by country — consent, do-not-call lists, permitted calling hours, and what you
                  must disclose. Atlas AI gives you the controls to build campaigns that respect them; deciding which
                  customers you may call, and when, stays with you. This page describes product capabilities, not legal
                  advice.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Integrates with your stack */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl text-center">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Fits your stack
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                It plugs into the systems you already run
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Storefront, order management, helpdesk, warehouse — whatever the combination, the connection is the
                same three moves.
              </p>
            </div>

            <div className="mt-14 grid grid-cols-1 gap-6 md:grid-cols-3">
              {dataFlow.map((stage, index) => (
                <div key={stage.step} className="relative rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <div className="flex items-center gap-3">
                    <span className="font-heading text-2xl leading-none text-blue-300/70">{stage.step}</span>
                    {index < dataFlow.length - 1 ? (
                      <ArrowRight
                        className="hidden h-4 w-4 text-white/20 md:block md:ml-auto"
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                  <h3 className="font-heading mt-4 text-base text-hero-foreground">{stage.title}</h3>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{stage.body}</p>
                </div>
              ))}
            </div>

            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {stackSurfaces.map((surface) => (
                <div
                  key={surface.title}
                  className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/20 bg-blue-500/10">
                    <surface.icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{surface.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{surface.body}</p>
                </div>
              ))}
            </div>

            <div className="mx-auto mt-10 flex max-w-3xl items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
              <ShoppingBag className="mt-0.5 h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />
              <p className="font-body text-base leading-relaxed text-hero-muted">
                To be straight about it: we don&rsquo;t claim a one-click connector for every storefront and order
                system on the market. Integrations are built with webhooks, the REST API, and function calls you define
                against your own endpoints — which is why they work with in-house systems too. If you&rsquo;d like
                someone to look at your specific stack before you commit, sales will walk through it with you.
              </p>
            </div>
          </div>
        </section>

        {/* Getting started — numbered prose */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
              <div className="lg:sticky lg:top-24 lg:self-start">
                <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Getting started
                </p>
                <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  Start with one job, not a phone-system migration
                </h2>
                <p className="font-body mt-5 text-base text-hero-muted sm:text-lg">
                  You do not need to move your main support line to find out whether this works. Pick the narrowest
                  useful job — usually order status or failed deliveries — and run it on a single number.
                </p>
                <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                  Billing is credit-based: one credit covers 60 seconds of call time, rounded up. There is a free plan
                  to build and test on before any of it touches a customer.
                </p>
              </div>

              <div className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
                {[
                  {
                    icon: ListChecks,
                    title: "Build the flow",
                    body: "Drag out the conversation in the visual builder, set the guardrails, and point the knowledge base at your shipping, returns, and product pages so it syncs itself.",
                  },
                  {
                    icon: Sparkles,
                    title: "Test it in the Voice Playground",
                    body: "Talk to the agent live from your browser before a single customer hears it. Fix the wording, tighten the guardrails, run it again.",
                  },
                  {
                    icon: Phone,
                    title: "Point one number at it",
                    body: "Connect your own Twilio account and import a number you already own, or provision a new one. Inbound, outbound, or both on the same line.",
                  },
                  {
                    icon: Clock,
                    title: "Watch the first calls",
                    body: "Recordings, transcripts, and analytics land as calls complete, so you can hear exactly where the script needs another pass.",
                  },
                  {
                    icon: TrendingUp,
                    title: "Add the next job",
                    body: "Once one flow is behaving, clone the pattern for cart recovery, returns intake, CSAT, or win-back campaigns.",
                  },
                ].map((step) => (
                  <div key={step.title} className="flex items-start gap-4 p-6 sm:p-8">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-slate-950/60">
                      <step.icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="font-heading text-base text-hero-foreground">{step.title}</h3>
                      <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{step.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Honest empty state + closing CTA */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="mx-auto max-w-3xl rounded-2xl border border-white/10 bg-slate-900/40 p-6 text-center sm:p-8">
              <Users className="mx-auto h-6 w-6 text-brand-teal" aria-hidden="true" />
              <h2 className="font-heading mt-4 text-xl text-hero-foreground">No retail case studies here yet</h2>
              <p className="font-body mx-auto mt-3 max-w-xl text-base leading-relaxed text-hero-muted">
                You will not find a recovered-revenue percentage or a logo wall on this page, because we are not going
                to invent one. We are writing our first e-commerce stories with the stores running Atlas AI now — if
                you&rsquo;d like yours to be one of them, tell us what you are building.
              </p>
              <Button
                asChild
                variant="hero-outline"
                className="mt-6 rounded-full"
                data-testid="button-ecommerce-case-study-sales"
              >
                <Link href="/contact-sales">Talk to sales</Link>
              </Button>
            </div>

            <div className="mx-auto mt-16 max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-b from-slate-900/70 to-slate-900/30 p-8 text-center sm:p-12">
              <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Get started
              </p>
              <h2 className="font-heading text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Put an agent on the calls nobody has time for
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Build an order-status or delivery agent, test it live in the Voice Playground, then point one number at
                it and see what comes back. Free plan to start, credit-based billing after that.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-ecommerce-cta-register">
                  <Link href="/register">
                    Start free
                    <ArrowRight className="ml-1 h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-ecommerce-cta-sales">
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
