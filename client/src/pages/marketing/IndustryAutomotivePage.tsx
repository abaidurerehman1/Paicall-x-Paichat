import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  BarChart3,
  Bell,
  Bot,
  CalendarCheck,
  Check,
  ClipboardList,
  CreditCard,
  FileText,
  Globe,
  Headphones,
  Key,
  KeyRound,
  MessageSquare,
  Moon,
  Package,
  PhoneCall,
  PhoneIncoming,
  RefreshCw,
  Sparkles,
  Tag,
  Users,
  Wrench,
} from "lucide-react";

const useCases = [
  {
    icon: CalendarCheck,
    title: "Service appointment booking",
    body:
      "The service line gets answered on the first ring, even when every advisor is at the desk with a customer. The agent takes the registration, the reason for the visit, and books the slot mid-call.",
  },
  {
    icon: Bell,
    title: "Service and MOT reminders",
    body:
      "Run an outbound campaign over a contact list of vehicles coming due. The agent confirms the date, offers a slot, and books it there and then instead of leaving another voicemail.",
  },
  {
    icon: Key,
    title: "Test-drive scheduling",
    body:
      "Someone enquires on a used listing at nine on a Sunday evening. An outbound agent rings back, checks which model and which trim, and puts a test drive in the diary.",
  },
  {
    icon: ClipboardList,
    title: "Sales-lead qualification",
    body:
      "Budget, part-exchange, finance or cash, timeline, distance from the site. The same questions on every call, captured as structured fields rather than a sticky note.",
  },
  {
    icon: Package,
    title: "Parts availability enquiries",
    body:
      "Trade and retail callers asking whether a part is in stock. The agent answers from a knowledge base that re-syncs from your own site or parts documentation.",
  },
  {
    icon: Moon,
    title: "After-hours coverage",
    body:
      "Evenings, Sundays, and bank holidays are when people research cars. Calls get answered, qualified, and logged, with anything urgent routed to whoever is on call.",
  },
];

const salesDesk = [
  "Ring new enquiries back within moments of the form landing, not the next working morning",
  "Qualify on budget, part-exchange, finance status, and how soon they want to be driving",
  "Book test drives straight into the diary with a mid-call function call",
  "Answer specification and availability questions from a knowledge base synced to your stock pages",
  "Work an aged enquiry list as an outbound campaign and surface the few still in market",
  "Warm-transfer anyone ready to talk numbers to a live salesperson",
];

const serviceDesk = [
  "Answer the service line while advisors are head-down with customers at the counter",
  "Take the registration, the symptom, and the preferred day, then book the slot",
  "Run service-due, MOT-due, and recall reminder campaigns over your contact lists",
  "Handle courtesy car, collection, and opening-hours questions without a callback",
  "Field parts availability calls and pass genuine stock queries to the parts desk",
  "Send the confirmation by SMS, email, or WhatsApp before the caller hangs up",
];

const campaignSteps = [
  {
    step: "01",
    title: "Build the list",
    body:
      "Upload the vehicles coming due for a service, an MOT, or a warranty expiry as a contact list, or push them in through the REST API from your DMS.",
  },
  {
    step: "02",
    title: "Design the conversation",
    body:
      "Use the drag-and-drop flow builder to set the opening, the questions, and the branches. Guardrails define what the agent may and may not say — no invented prices, no promises about work it cannot see.",
  },
  {
    step: "03",
    title: "Run the campaign",
    body:
      "Outbound calls go over Twilio, Plivo, or your own SIP trunk. Bring your own Twilio account and dial from the numbers customers already recognise as the dealership.",
  },
  {
    step: "04",
    title: "Collect the outcome",
    body:
      "Booked, not interested, call back later, or asked for a human. Every result lands in the built-in CRM with a recording, a transcript, and a webhook you can act on.",
  },
];

const transcript = [
  {
    who: "Agent",
    line:
      "Hello, you're through to the service department. This call is handled by an automated assistant — how can I help?",
  },
  { who: "Caller", line: "Hi, my car's due a service and there's a warning light on the dash. Can I get it booked in?" },
  {
    who: "Agent",
    line:
      "Of course. Could I take the registration, and can you tell me which light has come on — is it the engine, the oil, or something else?",
  },
  { who: "Caller", line: "It's the engine one. Registration is on the paperwork, one second." },
  {
    who: "Agent",
    line:
      "No rush. Once I have that I'll find you a slot. With an engine warning light we'd usually book a diagnostic alongside the service, and the technician confirms the work before anything is charged.",
  },
  { who: "Caller", line: "That's fine. Have you got anything this week? And do you do a courtesy car?" },
  {
    who: "Agent",
    line:
      "Thursday morning or Friday afternoon are both open. Courtesy cars are subject to availability on the day and the service team confirms when you drop off — I'll flag the request on the booking.",
  },
  { who: "Caller", line: "Thursday morning, please." },
  {
    who: "Agent",
    line:
      "Booked for Thursday morning with a diagnostic and the service. I'm sending the confirmation and the address by text now. If you'd rather speak to an advisor about the courtesy car, I can put you through.",
  },
];

const underTheHood = [
  {
    icon: Bot,
    label: "Knowledge base with RAG",
    body:
      "Opening hours, departments, and policy answers come from a knowledge base that auto-syncs from your website, so the agent is not working from a snapshot taken months ago.",
  },
  {
    icon: CalendarCheck,
    label: "Function call: book appointment",
    body:
      "A real tool call executed during the conversation, not a note for someone to type in later.",
  },
  {
    icon: MessageSquare,
    label: "Function call: send confirmation",
    body:
      "SMS, email, or WhatsApp fired from the same call using the details captured seconds earlier.",
  },
  {
    icon: Users,
    label: "Transfer to a human",
    body:
      "Anything the agent should not commit to — courtesy car promises, pricing on unseen work — hands over to an advisor on request.",
  },
];

const comparison = [
  {
    before: "Saturday morning: more callers than advisors, and a hold queue that people give up on.",
    after: "Every call answered immediately, qualified, and either booked or routed to a person.",
  },
  {
    before: "Evening enquiries on used stock sit unread until the sales floor opens.",
    after: "The callback goes out while the customer is still comparing listings on their phone.",
  },
  {
    before: "Service-due reminders go out as email nobody opens, because nobody has time to phone the list.",
    after: "An outbound campaign works the entire list and books the ones ready to book.",
  },
  {
    before: "Notes on what the customer actually said depend on who took the call and how busy they were.",
    after: "Recording, transcript, and structured fields on every conversation, in the built-in CRM.",
  },
];

const platform = [
  {
    icon: PhoneCall,
    title: "Your existing numbers",
    body:
      "Connect your own Twilio account and import the numbers the dealership already advertises, or provision new ones through Twilio or Plivo. SIP trunks are supported. One number can take inbound service calls and place outbound reminder calls.",
  },
  {
    icon: Sparkles,
    title: "Two voice engines",
    body:
      "Run agents on ElevenLabs Conversational AI or the OpenAI Realtime API. Test either one live in the Voice Playground from your browser before a real customer ever hears it.",
  },
  {
    icon: Globe,
    title: "Over 30 languages",
    body:
      "Serve a mixed-language customer base from one line, with the accents and languages your area actually speaks.",
  },
  {
    icon: BarChart3,
    title: "Everything is inspectable",
    body:
      "Call recordings, transcripts, analytics, a built-in CRM, webhooks, a REST API, and an MCP server for wiring the rest of the stack together.",
  },
];

const included = [
  "Inbound and outbound calls on the same number",
  "Website voice widget — browser mic straight to a live agent",
  "Chat, SMS, email, and WhatsApp from the same agent",
  "Drag-and-drop conversation flow builder with guardrails",
  "Knowledge base with RAG that auto-syncs from your site",
  "Mid-call function calling: book, transfer, update the CRM, send a message",
];

export default function IndustryAutomotivePage() {
  return (
    <MarketingPageShell
      title="AI Voice Agents for Dealerships and Service Centres | Atlas AI"
      description="Atlas AI's AI voice agents answer the service line, book test drives, qualify sales leads, run service-due reminder campaigns, and cover the phones after hours."
      keywords={[
        "automotive ai voice agent",
        "dealership ai receptionist",
        "service appointment booking ai",
        "test drive scheduling automation",
        "mot reminder call campaign",
        "car sales lead qualification ai",
        "after hours dealership phone answering",
      ]}
    >
      <div data-testid="page-industry-automotive">
        <MarketingPageHero
          eyebrow="For automotive"
          title="The dealership phone line that never goes to voicemail"
          subtitle="Atlas AI runs AI voice agents for showrooms, service centres, and parts desks — booking services, scheduling test drives, qualifying enquiries, and working your reminder lists on the numbers you already own."
        />

        {/* ---------- Use cases ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Where it fits
              </p>
              <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                Six calls a dealership rarely gets to on time
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                None of these need a bigger front desk. They need a line that always picks up, asks the same questions
                every time, and writes down exactly what it heard.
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

        {/* ---------- Sales vs service split ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-2xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Two departments, one platform
              </p>
              <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                The showroom and the workshop want different conversations
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Sales calls are about intent and timing. Service calls are about logistics and reassurance. Build a
                separate agent for each, with its own flow, its own knowledge base, and its own guardrails — then point
                them at whichever numbers you like.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-4 border-b border-white/10 pb-6">
                  <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                    <Tag className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="font-heading text-lg text-hero-foreground">Sales floor</h3>
                    <p className="font-body mt-1 text-base text-hero-muted">New, used, and enquiry follow-up</p>
                  </div>
                </div>
                <ul className="mt-6 space-y-4">
                  {salesDesk.map((item) => (
                    <li key={item} className="flex gap-3">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-4 border-b border-white/10 pb-6">
                  <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                    <Wrench className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="font-heading text-lg text-hero-foreground">Service and parts</h3>
                    <p className="font-body mt-1 text-base text-hero-muted">Aftersales, workshop, and the parts desk</p>
                  </div>
                </div>
                <ul className="mt-6 space-y-4">
                  {serviceDesk.map((item) => (
                    <li key={item} className="flex gap-3">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="mt-6 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-6">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                  <PhoneIncoming className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </span>
                <p className="font-body text-base leading-relaxed text-hero-muted sm:text-lg">
                  <span className="text-hero-foreground">One switchboard, if you prefer.</span> A single inbound agent
                  can greet the caller, work out whether they want sales, service, or parts, and route accordingly —
                  including a warm transfer to a person when the caller asks for one. The same number can also place
                  your outbound reminder calls.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Reactivation campaign steps ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
              <div className="lg:sticky lg:top-24 lg:self-start">
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Reactivation campaigns
                </p>
                <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                  The service-due list nobody has an afternoon to phone
                </h2>
                <div className="font-body mt-5 space-y-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  <p>
                    Every dealer management system holds a list of vehicles drifting past their service or MOT date, and
                    a list of enquiries that went quiet. Both are usually worked by email, because calling them means
                    taking someone off the desk for a day.
                  </p>
                  <p>
                    We are not going to quote you a recovery rate we did not measure. What we can describe is the
                    mechanic: an outbound agent phones the whole list, has the same conversation every time, and books
                    the ones that want booking.
                  </p>
                </div>
                <div className="mt-8 rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                  <p className="font-body text-base leading-relaxed text-hero-muted">
                    <span className="text-hero-foreground">How it is billed:</span> credits, where one credit covers 60
                    seconds of call time, rounded up. A twenty-second call that reaches a voicemail costs one credit.
                  </p>
                </div>
              </div>

              <ol className="space-y-4">
                {campaignSteps.map((item) => (
                  <li key={item.step} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-7">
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
                A service booking, start to finish
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                An illustrative script, written to show the shape of a conversation you would build yourself in the flow
                builder. It is not a transcript of a real call, a real customer, or a real dealership.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
                  <span className="font-body inline-flex items-center gap-2 text-base text-hero-foreground">
                    <PhoneIncoming className="h-4 w-4 text-brand-teal" aria-hidden="true" />
                    Inbound service line
                  </span>
                  <span className="font-body rounded-full border border-white/10 px-3 py-1 text-xs uppercase tracking-[0.14em] text-hero-muted">
                    Example
                  </span>
                </div>

                <div className="mt-6 space-y-5">
                  {transcript.map((turn, index) => (
                    <div key={index} className={turn.who === "Agent" ? "sm:pr-6" : "sm:pl-10"}>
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
                Same calls, different week on the desk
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

        {/* ---------- Platform ---------- */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-16">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Under the hood
                </p>
                <h2 className="font-heading mt-4 text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                  Runs on the phone system the dealership already has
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
                  {included.map((item) => (
                    <li key={item} className="flex gap-3">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
                <p className="font-body mt-6 border-t border-white/10 pt-6 text-base leading-relaxed text-hero-muted">
                  Put the voice widget on your stock pages too, so a customer looking at a listing can talk to the same
                  agent straight from the browser.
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
                No automotive case studies here yet
              </h2>
              <p className="font-body mx-auto mt-4 max-w-xl text-base leading-relaxed text-hero-muted sm:text-lg">
                We would rather show an empty shelf than a wall of logos we have not earned. We will publish dealership
                and service-centre case studies here as customers agree to go on the record. If you would like yours to
                be one of them, tell us which line is dropping calls and we will build the agent with you.
              </p>
              <Button
                asChild
                variant="hero-outline"
                size="lg"
                className="mt-8 w-full rounded-full sm:w-auto"
                data-testid="button-automotive-case-study"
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
                    Put an agent on the service line first
                  </h2>
                  <p className="font-body mt-4 max-w-xl text-base leading-relaxed text-hero-muted sm:text-lg">
                    Create an account, connect a number, and build one agent for the busiest line you have. Call it
                    yourself from the Voice Playground before a single customer does.
                  </p>
                  <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <Button
                      asChild
                      variant="hero"
                      size="xl"
                      className="w-full sm:w-auto"
                      data-testid="button-automotive-register"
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
                      data-testid="button-automotive-contact-sales"
                    >
                      <Link href="/contact-sales">Talk to sales</Link>
                    </Button>
                  </div>
                </div>

                <ul className="space-y-4 border-t border-white/10 pt-8 lg:border-l lg:border-t-0 lg:pl-12 lg:pt-0">
                  <li className="flex gap-3">
                    <Headphones className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <span className="font-body text-base leading-relaxed text-hero-muted">
                      Sales, service, and parts agents on one account, each with its own flow.
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <RefreshCw className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <span className="font-body text-base leading-relaxed text-hero-muted">
                      Inbound answering and outbound reminder campaigns from the same numbers.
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
