import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  ClipboardCheck,
  CreditCard,
  Database,
  EyeOff,
  Server,
  KeyRound,
  Lock,
  Mail,
  Phone,
  FileText,
  Globe,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  Webhook,
  X,
} from "lucide-react";

const posture = [
  {
    icon: ShieldCheck,
    title: "Described, not badged",
    body: "Everything on this page describes a control that exists in the product today. We would rather explain a mechanism than print a logo.",
  },
  {
    icon: EyeOff,
    title: "Claims we don't make",
    body: "We do not advertise certifications we have not completed. Where a framework matters to you, we say plainly what we do and don't have.",
  },
  {
    icon: ClipboardCheck,
    title: "Open to your review",
    body: "Security questionnaires, architecture questions, and vendor-review calls are part of how we sell. Ask us anything before you commit.",
  },
];

const practices = [
  {
    icon: Lock,
    title: "Encrypted transport everywhere",
    body: "The dashboard, the REST API, the embeddable voice widget, and every provider callback are served over HTTPS/TLS. Browser microphone audio from the widget and the Voice Playground travels over encrypted realtime connections to the voice engine.",
    points: ["TLS for app, API and widget traffic", "Encrypted realtime media streams"],
  },
  {
    icon: KeyRound,
    title: "JWT authentication with session expiry",
    body: "Sessions are backed by signed JSON Web Tokens with a bounded lifetime, so an access token stops working after its window closes rather than living forever in a browser. The signing secret is a server-side environment value and is never shipped to the client.",
    points: ["Short-lived, expiring access tokens", "Signing secret never leaves the server"],
  },
  {
    icon: Users,
    title: "Role-based access and team permissions",
    body: "Accounts carry a role, and teams add roles of your own with permissions granted per product section. Give an ops teammate access to calls and contacts without handing over billing, provider credentials, or agent configuration.",
    points: ["Custom team roles", "Per-section permission grants"],
  },
  {
    icon: Database,
    title: "Per-tenant data isolation",
    body: "Agents, phone numbers, campaigns, contacts, call records, transcripts, and knowledge bases are all owned by an account, and reads and writes are scoped to the authenticated user behind them. One customer's data is not addressable from another customer's session.",
    points: ["Every record scoped to an owner", "Queries filtered by the authenticated user"],
  },
  {
    icon: Webhook,
    title: "Verified webhooks in both directions",
    body: "Inbound callbacks from telephony and payment providers are checked against the provider's signature over the raw request body before anything is processed, and oversized bodies are rejected outright. Outbound webhooks we send to your endpoints are signed with HMAC-SHA256 so your server can verify they came from us.",
    points: ["Provider signatures verified on receipt", "HMAC-SHA256 signatures on delivery"],
  },
  {
    icon: Server,
    title: "Secrets stay on the server",
    body: "Provider API keys, telephony credentials, JWT signing material, and webhook secrets live in server-side configuration. Only publishable, client-safe identifiers are ever handed to the browser, and where a request body we log would otherwise carry a secret, that value is redacted before the line is written.",
    points: ["Publishable keys only in the client", "Known secrets redacted before logging"],
  },
];

const stored = [
  {
    title: "Call records, recordings and transcripts",
    body: "Metadata for every inbound and outbound call, plus the recording and transcript where recording is in use.",
  },
  {
    title: "Contacts and CRM records",
    body: "The contact lists you upload for campaigns and the CRM records your agents read from and write back to mid-call.",
  },
  {
    title: "Knowledge base content",
    body: "The pages, links and documents you add to the RAG knowledge base for your agents to answer from.",
  },
  {
    title: "Agent and account configuration",
    body: "Agent prompts, conversation flows and guardrails, numbers, integrations, plan and credit balance.",
  },
];

const controls = [
  {
    icon: Trash2,
    title: "Delete what you no longer need",
    body: "Calls, recordings, transcripts, contacts, and knowledge-base sources can be removed from the dashboard or through the REST API.",
  },
  {
    icon: Phone,
    title: "Bring your own Twilio",
    body: "Connect your own Twilio account and import numbers you already own, so telephony sits in an account you control and pay for directly.",
  },
  {
    icon: UserCheck,
    title: "Decide who can see it",
    body: "Team roles and per-section permissions decide which teammates can open recordings, transcripts, and contact records at all.",
  },
  {
    icon: FileText,
    title: "Move it out over the API",
    body: "The REST API, webhooks, and MCP server let you pull records into your own systems and keep the system of record where you want it.",
  },
];

const serverSide = [
  "Provider API keys for ElevenLabs and OpenAI",
  "Twilio, Plivo and SIP trunk credentials",
  "JWT signing secret and password hashes",
  "Webhook signing secrets and provider tokens",
  "Payment gateway secret keys",
];

const clientSide = [
  "Publishable payment gateway keys",
  "Your public widget identifier",
  "The short-lived session token for your own account",
];

const processors = ["Stripe", "PayPal", "Razorpay", "Paystack", "MercadoPago"];

const notClaimed = [
  {
    label: "SOC 2",
    body: "We do not hold a SOC 2 report and will not display one. If a SOC 2 report is a hard requirement for your procurement process, tell us early so nobody wastes a cycle.",
  },
  {
    label: "ISO 27001",
    body: "We are not ISO 27001 certified. We can still walk your team through how the controls on this page map to the sections of your questionnaire.",
  },
  {
    label: "HIPAA",
    body: "We do not describe the platform as HIPAA compliant and do not sign BAAs today. The platform is built for calls like scheduling and general enquiries; if protected health information would be in scope for what you want to build, talk to us before you start.",
  },
];

const reviewSteps = [
  {
    step: "01",
    title: "Send us your questionnaire",
    body: "Your standard vendor security questionnaire, your own spreadsheet, or a list of questions in an email all work. We answer the questions we can answer and mark the ones we cannot rather than guessing.",
  },
  {
    step: "02",
    title: "Get a straight architecture walkthrough",
    body: "Where data lives, which sub-processors are involved in a call, what crosses the network at each hop, and which parts you can move into your own accounts.",
  },
  {
    step: "03",
    title: "Agree what would need to change",
    body: "If a framework requirement is not met today, we will say so and discuss what closing it would involve, instead of quietly signing a document that says otherwise.",
  },
];

const disclosureSteps = [
  {
    step: "01",
    title: "Tell us privately first",
    body: "Send the report through contact sales and mark it as a security issue. Please give us a chance to fix it before you discuss it publicly.",
  },
  {
    step: "02",
    title: "Include enough to reproduce",
    body: "The affected URL or endpoint, the steps you took, what you observed, and the impact you believe it has. A short proof of concept helps more than a scanner export.",
  },
  {
    step: "03",
    title: "We acknowledge and work it",
    body: "We confirm receipt, investigate, and keep you updated through to a fix. We will not pursue action against researchers who report in good faith and follow the guidance below.",
  },
];

const researchRules = [
  { ok: true, text: "Test only against accounts and data you own" },
  { ok: true, text: "Stop as soon as you have confirmed a finding" },
  { ok: false, text: "No automated load or denial-of-service testing" },
  { ok: false, text: "No accessing, altering or exfiltrating other customers' data" },
  { ok: false, text: "No social engineering of our team, customers, or providers" },
];

export default function SecurityPage() {
  return (
    <MarketingPageShell
      title="Security | Paicall AI Voice Agents"
      description="How Paicall protects your account and call data: encrypted transport, expiring JWT sessions, role-based access, tenant isolation, signed webhooks, and an honest view of our compliance posture."
      keywords={[
        "paicall security",
        "ai voice agent security",
        "voice ai data protection",
        "call data privacy",
        "responsible disclosure",
        "vendor security review",
      ]}
    >
      <div data-testid="security-page">
        <MarketingPageHero
          eyebrow="Security"
          title="Security you can check for yourself"
          subtitle="Your agents handle real phone calls, real customer records, and real payment flows. Here is exactly how that is protected — described in mechanisms, not badges."
        />

        {/* Posture band */}
        <section className="relative bg-transparent px-5 py-16 sm:px-6 lg:py-20">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40 md:grid-cols-3 md:divide-x md:divide-y-0">
              {posture.map((item) => (
                <div key={item.title} className="p-6 sm:p-8">
                  <item.icon className="h-6 w-6 text-brand-teal" aria-hidden="true" />
                  <h2 className="font-heading mt-4 text-lg text-hero-foreground">{item.title}</h2>
                  <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Practices grid */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Security practices
              </p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                The controls behind every call
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                Six things that are true of the platform whether you are running one inbound agent or a nightly outbound
                campaign across a contact list.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {practices.map((practice) => (
                <div
                  key={practice.title}
                  className="flex flex-col rounded-2xl border border-white/10 bg-slate-900/40 p-6"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                    <practice.icon className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  </div>
                  <h3 className="font-heading mt-5 text-lg text-hero-foreground">{practice.title}</h3>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">{practice.body}</p>
                  <ul className="mt-5 space-y-2 border-t border-white/10 pt-5">
                    {practice.points.map((point) => (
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

        {/* Data handling split */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Data handling
                </p>
                <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  What we hold, and what you can do about it
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  Running voice agents means the platform necessarily stores conversation data. Being specific about which
                  data that is matters more than a reassuring sentence, so here is the list.
                </p>

                <div className="mt-8 space-y-px overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
                  {stored.map((item) => (
                    <div key={item.title} className="border-b border-white/10 p-5 last:border-b-0">
                      <h3 className="font-heading text-base text-hero-foreground">{item.title}</h3>
                      <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{item.body}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                  <h3 className="font-heading text-xl text-hero-foreground">Controls you have today</h3>
                  <div className="mt-6 space-y-6">
                    {controls.map((control) => (
                      <div key={control.title} className="flex gap-4">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-blue-500/10">
                          <control.icon className="h-4 w-4 text-blue-300" aria-hidden="true" />
                        </div>
                        <div>
                          <h4 className="font-heading text-base text-hero-foreground">{control.title}</h4>
                          <p className="font-body mt-1 text-base leading-relaxed text-hero-muted">{control.body}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-6 rounded-2xl border border-amber-400/20 bg-slate-900/40 p-6">
                  <div className="flex gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
                    <div>
                      <h4 className="font-heading text-base text-hero-foreground">
                        Being straight about retention
                      </h4>
                      <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                        We do not currently ship a self-serve retention policy engine or automated PII redaction, so we are
                        not going to claim one. Deletion today is something you perform on the records you choose, through
                        the dashboard or the API. If you need a fixed retention window, a documented deletion process, or
                        specific handling rules before you can go live, raise it with us and we will tell you honestly
                        whether we can meet it.
                      </p>
                      <Link
                        href="/contact-sales"
                        className="font-body mt-4 inline-flex items-center gap-1.5 text-base font-medium text-blue-300 hover:text-blue-200"
                        data-testid="link-security-retention-contact"
                      >
                        Talk to us about retention
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Secrets and payments */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Keys and payments
              </p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Nothing sensitive is shipped to the browser
              </h2>
              <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">
                A voice platform accumulates credentials — model providers, telephony, payment gateways. The dividing line
                is simple, and it is worth stating plainly.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <Lock className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                  <h3 className="font-heading text-lg text-hero-foreground">Stays server-side</h3>
                </div>
                <ul className="mt-6 space-y-3.5">
                  {serverSide.map((item) => (
                    <li key={item} className="flex items-start gap-3 border-b border-white/10 pb-3.5 last:border-b-0 last:pb-0">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <div className="flex items-center gap-3">
                  <Globe className="h-5 w-5 text-blue-300" aria-hidden="true" />
                  <h3 className="font-heading text-lg text-hero-foreground">Reaches the browser</h3>
                </div>
                <ul className="mt-6 space-y-3.5">
                  {clientSide.map((item) => (
                    <li key={item} className="flex items-start gap-3 border-b border-white/10 pb-3.5 last:border-b-0 last:pb-0">
                      <Check className="mt-1 h-4 w-4 shrink-0 text-blue-300" aria-hidden="true" />
                      <span className="font-body text-base text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
                <p className="font-body mt-6 text-base leading-relaxed text-hero-muted">
                  These are designed to be public. Anything that could act on your account without you is not in this
                  column.
                </p>
              </div>
            </div>

            <div className="mt-6 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="max-w-2xl">
                  <div className="flex items-center gap-3">
                    <CreditCard className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                    <h3 className="font-heading text-lg text-hero-foreground">Card data never touches our servers</h3>
                  </div>
                  <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                    Checkout and credit purchases are handed off to the payment gateway you choose, and card entry happens
                    on that gateway's own hosted checkout rather than on a form we serve. We receive the result of a
                    payment and a signature-verified webhook confirming it — not your customers' card numbers, and not
                    yours.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 lg:justify-end">
                  {processors.map((name) => (
                    <span
                      key={name}
                      className="font-body rounded-full border border-white/10 bg-slate-900/60 px-4 py-2 text-base text-hero-muted"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Compliance posture */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-4xl">
            <div className="text-center">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Compliance posture
              </p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                What we claim, and what we don't
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Plenty of vendors decorate this page with framework logos. We would rather you find out where we stand now
                than during your legal review.
              </p>
            </div>

            <div className="mt-12 space-y-4">
              {notClaimed.map((item) => (
                <div
                  key={item.label}
                  className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:flex-row sm:items-start sm:gap-6"
                >
                  <div className="flex shrink-0 items-center gap-2.5 sm:w-40">
                    <X className="h-4 w-4 shrink-0 text-hero-muted" aria-hidden="true" />
                    <span className="font-heading text-base text-hero-foreground">{item.label}</span>
                  </div>
                  <p className="font-body text-base leading-relaxed text-hero-muted">{item.body}</p>
                </div>
              ))}
            </div>

            <div className="mt-12 rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
              <div className="flex items-center gap-3">
                <Building2 className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                <h3 className="font-heading text-xl text-hero-foreground">What we can do for your security review</h3>
              </div>
              <p className="font-body mt-3 text-base leading-relaxed text-hero-muted">
                A missing certificate is not the same as a missing answer. We support customer security reviews directly
                and can work through the specific requirements a framework places on you as our vendor.
              </p>

              <div className="mt-8 space-y-6">
                {reviewSteps.map((item) => (
                  <div key={item.step} className="flex gap-5 border-t border-white/10 pt-6 first:border-t-0 first:pt-0">
                    <span className="font-heading text-sm text-brand-teal">{item.step}</span>
                    <div>
                      <h4 className="font-heading text-base text-hero-foreground">{item.title}</h4>
                      <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{item.body}</p>
                    </div>
                  </div>
                ))}
              </div>

              <Button asChild variant="hero" size="xl" className="mt-8 w-full sm:w-auto">
                <Link href="/contact-sales" data-testid="button-security-review-contact">
                  Start a security review
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </section>

        {/* Responsible disclosure */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1fr] lg:gap-16">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                  Responsible disclosure
                </p>
                <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  Found something? Tell us.
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  We welcome reports from security researchers and from customers who notice something that looks wrong.
                  There is no bounty programme to promise you, but there is a real person who will read your report and
                  act on it.
                </p>

                <div className="mt-8 space-y-6">
                  {disclosureSteps.map((item) => (
                    <div key={item.step} className="flex gap-5">
                      <span className="font-heading text-sm text-brand-teal">{item.step}</span>
                      <div>
                        <h3 className="font-heading text-base text-hero-foreground">{item.title}</h3>
                        <p className="font-body mt-1.5 text-base leading-relaxed text-hero-muted">{item.body}</p>
                      </div>
                    </div>
                  ))}
                </div>

                <Button asChild variant="hero-outline" size="xl" className="mt-8 w-full sm:w-auto">
                  <Link href="/contact-sales" data-testid="button-security-report-vulnerability">
                    <ShieldAlert className="mr-2 h-4 w-4" aria-hidden="true" />
                    Report a vulnerability
                  </Link>
                </Button>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-6 sm:p-8">
                <h3 className="font-heading text-lg text-hero-foreground">Testing guidance</h3>
                <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">
                  Please keep research within these lines. Live agents on this platform are handling real phone calls.
                </p>
                <ul className="mt-6 space-y-4">
                  {researchRules.map((rule) => (
                    <li
                      key={rule.text}
                      className="flex items-start gap-3 border-b border-white/10 pb-4 last:border-b-0 last:pb-0"
                    >
                      {rule.ok ? (
                        <Check className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      ) : (
                        <X className="mt-1 h-4 w-4 shrink-0 text-hero-muted" aria-hidden="true" />
                      )}
                      <span className="font-body text-base text-hero-muted">{rule.text}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-6 flex items-start gap-3 rounded-xl border border-white/10 bg-slate-900/60 p-4">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" aria-hidden="true" />
                  <p className="font-body text-base leading-relaxed text-hero-muted">
                    Send reports through the contact sales form with "Security" in the subject or message, and we will
                    route it to the right people.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-8 text-center sm:p-12">
              <ShieldCheck className="mx-auto h-8 w-8 text-brand-teal" aria-hidden="true" />
              <h2 className="font-heading mt-6 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Try it, then interrogate it
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base text-hero-muted sm:text-lg">
                Start free and test an agent live in the Voice Playground before a single number is connected. When your
                security team is ready with questions, we will answer them properly.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button asChild variant="hero" size="xl" className="w-full sm:w-auto">
                  <Link href="/register" data-testid="button-security-cta-register">
                    Get started free
                    <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" className="w-full sm:w-auto">
                  <Link href="/contact-sales" data-testid="button-security-cta-contact-sales">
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
