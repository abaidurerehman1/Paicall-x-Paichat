import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  BarChart3,
  Bot,
  Building2,
  CalendarCheck,
  Check,
  ClipboardList,
  CreditCard,
  FileText,
  Globe,
  Home,
  KeyRound,
  MessageSquare,
  PhoneCall,
  PhoneIncoming,
  RefreshCw,
  Sparkles,
  Timer,
  Users,
  Wrench,
} from "lucide-react";

const useCases = [
  {
    icon: Timer,
    title: "Speed-to-lead callback",
    body:
      "A portal enquiry, a form fill, or a missed call fires a webhook, and an outbound agent rings the lead back while they are still looking at the listing.",
  },
  {
    icon: PhoneIncoming,
    title: "Property enquiry qualification",
    body:
      "Inbound calls get answered on the first ring. The agent captures budget, timeline, financing status, and which property they are calling about.",
  },
  {
    icon: CalendarCheck,
    title: "Viewing scheduling",
    body:
      "Mid-call function calling books the viewing into your calendar, then sends the confirmation by email, SMS, or WhatsApp before hanging up.",
  },
  {
    icon: Wrench,
    title: "Tenant maintenance intake",
    body:
      "After-hours repair calls are triaged into a structured ticket. Anything urgent gets warm-transferred to the on-call contact instead of a voicemail box.",
  },
  {
    icon: Home,
    title: "Open-house follow-up",
    body:
      "Upload the sign-in sheet as a contact list and run an outbound campaign the same evening, while the property is still fresh in everyone's mind.",
  },
  {
    icon: RefreshCw,
    title: "Dormant-lead reactivation",
    body:
      "Work an aged database that no one has time to call. The agent re-opens the conversation and routes anyone still in the market to a human.",
  },
];

const timeline = [
  {
    step: "01",
    title: "The enquiry lands",
    body:
      "A lead submits a form on your site, replies to a listing, or calls a number that rings out. Your system fires a webhook into Atlas AI, or the lead is added to a campaign contact list.",
  },
  {
    step: "02",
    title: "The agent dials out",
    body:
      "An outbound voice agent places the call over Twilio, Plivo, or your own SIP trunk. Bring your own Twilio account and use the numbers you already own, with local caller ID that people recognise.",
  },
  {
    step: "03",
    title: "It qualifies while interest is live",
    body:
      "The agent works a conversation flow you designed, with guardrails on what it can and cannot say, and answers property questions from a knowledge base you build from your own listing pages, documents, and notes.",
  },
  {
    step: "04",
    title: "It hands off cleanly",
    body:
      "Book the viewing, transfer to a live negotiator, or write the outcome straight into the CRM. Every call leaves a recording, a transcript, and a webhook you can act on.",
  },
];

const transcript = [
  {
    who: "Agent",
    line:
      "Hi, this is the sales assistant calling back about the two-bedroom you enquired on this afternoon. Is now an alright moment for a quick two minutes?",
  },
  { who: "Caller", line: "Yeah, that's fine. I wanted to know if it's still available." },
  {
    who: "Agent",
    line:
      "It is still listed. Before I book you in, are you looking to buy or rent, and roughly what timeline are you working to?",
  },
  { who: "Caller", line: "Renting, ideally moving in the next six weeks. Is parking included?" },
  {
    who: "Agent",
    line:
      "Let me check the listing details. Parking is allocated, one space per unit. I have viewing slots Thursday at 5pm or Saturday morning — which suits you better?",
  },
  { who: "Caller", line: "Saturday morning works." },
  {
    who: "Agent",
    line:
      "Booked for Saturday at 10am. I'm sending the confirmation and the address to your email now. If anything changes, just reply to that message.",
  },
];

const underTheHood = [
  {
    icon: Bot,
    label: "Knowledge base lookup",
    body: "The parking answer came from a knowledge base built from your own listing pages, documents, and text, retrieved by RAG during the call.",
  },
  {
    icon: CalendarCheck,
    label: "Function call: book appointment",
    body: "A real tool call mid-conversation, executed before the caller hangs up rather than queued for someone to action later.",
  },
  {
    icon: MessageSquare,
    label: "Function call: send confirmation",
    body: "Email, SMS, or WhatsApp fired from the same call, using the details captured seconds earlier.",
  },
  {
    icon: ClipboardList,
    label: "CRM write-back",
    body: "Budget, tenure, timeline, and outcome land on the contact record, with the recording and transcript attached.",
  },
];

const comparison = [
  {
    before: "Enquiries sit in an inbox until someone finishes their viewings for the day.",
    after: "The callback goes out within moments of the enquiry arriving, day or night.",
  },
  {
    before: "Evening and weekend calls hit voicemail, which is where most of them end.",
    after: "Every call is answered, qualified, and logged — including the ones outside office hours.",
  },
  {
    before: "Qualification quality depends on who happened to pick up and how busy they were.",
    after: "The same flow runs on every call, with guardrails on what the agent may and may not say.",
  },
  {
    before: "Aged leads stay in the database because nobody has a spare afternoon to phone them.",
    after: "An outbound campaign works the whole list and surfaces the handful still worth a human call.",
  },
  {
    before: "Notes get typed up from memory, or not at all.",
    after: "Recording, transcript, structured fields, and a webhook for every single conversation.",
  },
];

const platform = [
  {
    icon: PhoneCall,
    title: "Numbers you already own",
    body:
      "Connect your own Twilio account and import your existing numbers, or provision through Twilio or Plivo. SIP trunks are supported too. One number can handle both inbound enquiries and outbound callbacks.",
  },
  {
    icon: Sparkles,
    title: "Two voice engines",
    body:
      "Run agents on ElevenLabs Conversational AI or the OpenAI Realtime API, and test them live in the Voice Playground from your browser before a single real lead hears them.",
  },
  {
    icon: Globe,
    title: "Speak your market's languages",
    body:
      "Over 30 languages and accents, so a mixed-language rental market does not need a separate team for every enquiry that comes in.",
  },
  {
    icon: BarChart3,
    title: "Everything is inspectable",
    body:
      "Call recordings, full transcripts, analytics, a built-in CRM, webhooks, a REST API, and an MCP server for connecting the rest of your stack.",
  },
];

const channels = [
  "Inbound and outbound phone calls",
  "Website voice widget — browser mic straight to a live agent",
  "Chat, SMS, email, and WhatsApp from the same agent",
  "Drag-and-drop conversation flow builder with guardrails",
  "Knowledge base with RAG, built from URLs, documents, or plain text",
  "Warm transfer to a human whenever the call needs one",
];

export default function IndustryRealEstatePage() {
  return (
    <MarketingPageShell
      title="AI Voice Agents for Real Estate | Atlas AI"
      description="Call every property enquiry back in moments. Atlas AI's AI voice agents qualify leads, book viewings, take tenant maintenance calls, and reactivate dormant lists."
      keywords={[
        "real estate ai voice agent",
        "speed to lead callback",
        "property enquiry qualification",
        "ai viewing scheduling",
        "tenant maintenance call handling",
        "real estate lead reactivation",
        "ai receptionist for estate agents",
      ]}
    >
      <div data-testid="page-industry-real-estate">
        <MarketingPageHero
          eyebrow="For real estate"
          title="Every enquiry called back while the lead is still warm"
          subtitle="Atlas AI runs AI voice agents that answer property enquiries, qualify buyers and tenants, book viewings, and work your dormant list — on your own phone numbers, around the clock."
        />

        {/* ---------- Use cases ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Where it fits
              </p>
              <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Six jobs an agency phone line never gets to on time
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                None of these need a new team. They need a line that picks up, asks the same questions every time, and
                writes down what it heard.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {useCases.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 transition-colors hover:border-white/20"
                  >
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                      <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    </span>
                    <h3 className="font-heading mt-5 text-lg text-hero-foreground">{item.title}</h3>
                    <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ---------- Speed-to-lead explainer ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
              <div className="lg:sticky lg:top-24 lg:self-start">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Speed to lead
                </p>
                <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                  The enquiry is worth the most in the first few minutes
                </h2>
                <div className="font-body mt-5 space-y-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  <p>
                    A buyer browsing at 9pm rarely enquires on one property. They enquire on four, and the first agency
                    that actually rings back is the one holding the conversation.
                  </p>
                  <p>
                    We are not going to quote you a statistic we did not measure. What we can show you is the mechanic:
                    a voice agent removes the wait entirely, because it does not have a viewing to finish first.
                  </p>
                </div>
                <div className="mt-8 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <p className="font-body text-base leading-relaxed text-hero-muted">
                    <span className="text-hero-foreground">Worth knowing:</span> billing is credit-based — one credit
                    covers 60 seconds of call time, rounded up. A 40-second callback that fails to connect costs one
                    credit, not a salary hour.
                  </p>
                </div>
              </div>

              <ol className="space-y-4">
                {timeline.map((item) => (
                  <li
                    key={item.step}
                    className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-7"
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:gap-6">
                      <span className="font-heading inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-blue-400/30 bg-blue-500/10 text-base text-brand-teal">
                        {item.step}
                      </span>
                      <div>
                        <h3 className="font-heading text-lg text-hero-foreground">{item.title}</h3>
                        <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* ---------- Example call scenario ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                What a call sounds like
              </p>
              <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                A callback on a rental enquiry, start to finish
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                An illustrative script, written to show the shape of a conversation you would build yourself. It is not
                a transcript of a real call or a real customer.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
                  <span className="font-body inline-flex items-center gap-2 text-base text-hero-foreground">
                    <PhoneCall className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                    Outbound callback
                  </span>
                  <span className="font-body rounded-full border border-white/10 px-3 py-1 text-xs uppercase tracking-[0.14em] text-hero-muted">
                    Example
                  </span>
                </div>

                <div className="mt-6 space-y-5">
                  {transcript.map((turn, index) => (
                    <div
                      key={index}
                      className={turn.who === "Agent" ? "sm:pr-6" : "sm:pl-10"}
                    >
                      <p
                        className={`font-body text-xs font-semibold uppercase tracking-[0.16em] ${
                          turn.who === "Agent" ? "text-brand-teal" : "text-hero-muted"
                        }`}
                      >
                        {turn.who}
                      </p>
                      <p
                        className={`font-body mt-2 rounded-2xl border px-4 py-3 text-base leading-relaxed ${
                          turn.who === "Agent"
                            ? "border-blue-400/20 bg-blue-500/10 text-hero-foreground"
                            : "border-white/10 bg-slate-900/60 text-hero-muted"
                        }`}
                      >
                        {turn.line}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <h3 className="font-heading text-lg text-hero-foreground">What ran underneath</h3>
                <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                  The talking is the visible half. These are the platform features doing the work.
                </p>
                <ul className="mt-6 space-y-5">
                  {underTheHood.map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.label} className="flex gap-4">
                        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                          <Icon className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                        </span>
                        <div>
                          <p className="font-body text-base text-hero-foreground">{item.label}</p>
                          <p className="font-body mt-1 text-base leading-relaxed text-hero-muted">{item.body}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Comparison rows ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="text-center">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                The difference
              </p>
              <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Same enquiries, different Monday morning
              </h2>
            </div>

            <div className="mt-12 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              <div className="hidden grid-cols-2 gap-6 border-b border-white/10 px-6 py-4 md:grid">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                  A phone line without an agent
                </p>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-brand-teal">
                  With an Atlas AI voice agent
                </p>
              </div>
              {comparison.map((row) => (
                <div
                  key={row.after}
                  className="grid grid-cols-1 gap-4 border-b border-white/10 px-6 py-6 last:border-b-0 md:grid-cols-2 md:gap-6"
                >
                  <p className="font-body text-base leading-relaxed text-hero-muted">{row.before}</p>
                  <p className="font-body flex gap-3 text-base leading-relaxed text-hero-foreground">
                    <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <span>{row.after}</span>
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Platform / what it runs on ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-16">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Under the hood
                </p>
                <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                  Built on the phone system you already have
                </h2>
                <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2">
                  {platform.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div key={item.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                          <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                        </span>
                        <h3 className="font-heading mt-5 text-lg text-hero-foreground">{item.title}</h3>
                        <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8 lg:sticky lg:top-24 lg:self-start">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                  <KeyRound className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </span>
                <h3 className="font-heading mt-5 text-lg text-hero-foreground">Included in the platform</h3>
                <ul className="mt-5 space-y-3">
                  {channels.map((channel) => (
                    <li key={channel} className="flex gap-3">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{channel}</span>
                    </li>
                  ))}
                </ul>
                <p className="font-body mt-6 border-t border-white/10 pt-6 text-base leading-relaxed text-hero-muted">
                  Start on the free plan, build an agent, and call it yourself from the Voice Playground before it ever
                  touches a real lead.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Honest empty state ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-24">
          <div className="mx-auto max-w-3xl">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-8 text-center sm:p-10">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                <FileText className="h-5 w-5 text-brand-teal" aria-hidden="true" />
              </span>
              <h2 className="font-heading mt-6 text-xl text-hero-foreground sm:text-2xl">
                No real estate case studies here yet
              </h2>
              <p className="font-body mx-auto mt-4 max-w-xl text-base leading-relaxed text-hero-muted sm:text-lg">
                We would rather show an empty shelf than invent a logo wall. We will publish property case studies here
                as customers agree to go on the record. If you would like yours to be one of them, tell us what you are
                trying to fix and we will build the agent with you.
              </p>
              <Button
                asChild
                variant="hero-outline"
                size="lg"
                className="mt-8 w-full rounded-full sm:w-auto"
                data-testid="button-real-estate-case-study"
              >
                <Link href="/contact-sales">
                  Talk to sales about a case study
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </section>

        {/* ---------- Final CTA ---------- */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-[1320px]">
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40 p-8 sm:p-12 lg:p-16">
              <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-center lg:gap-16">
                <div>
                  <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                    Get started
                  </p>
                  <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                    Put an agent on your next enquiry
                  </h2>
                  <p className="font-body mt-4 max-w-xl text-base leading-relaxed text-hero-muted sm:text-lg">
                    Create an account, connect a number, and point an agent at your listings. Test it live in the
                    browser first — no lead has to be the guinea pig.
                  </p>
                  <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <Button
                      asChild
                      variant="hero"
                      size="xl"
                      className="w-full sm:w-auto"
                      data-testid="button-real-estate-register"
                    >
                      <Link href="/register">
                        Start free
                        <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                      </Link>
                    </Button>
                    <Button
                      asChild
                      variant="hero-outline"
                      size="xl"
                      className="w-full sm:w-auto"
                      data-testid="button-real-estate-contact-sales"
                    >
                      <Link href="/contact-sales">Talk to sales</Link>
                    </Button>
                  </div>
                </div>

                <ul className="space-y-4 border-t border-white/10 pt-8 lg:border-l lg:border-t-0 lg:pl-12 lg:pt-0">
                  <li className="flex gap-3">
                    <Building2 className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <span className="font-body text-base leading-relaxed text-hero-muted">
                      Works for sales, lettings, and property management on the same account.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <Users className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <span className="font-body text-base leading-relaxed text-hero-muted">
                      Hands off to a human negotiator whenever the caller asks for one.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <CreditCard className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <span className="font-body text-base leading-relaxed text-hero-muted">
                      Free and Pro plans, with credit-based billing at 60 seconds per credit.
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
