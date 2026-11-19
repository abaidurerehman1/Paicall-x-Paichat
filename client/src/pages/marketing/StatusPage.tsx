import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Button } from "@/components/ui/button";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  Clock,
  Code,
  CreditCard,
  Eye,
  FileText,
  Globe,
  Headphones,
  Info,
  Phone,
  Radio,
  RefreshCw,
  Server,
  Webhook,
} from "lucide-react";

const HEALTH_ENDPOINT = "/api/health";
const HEALTH_TIMEOUT_MS = 8000;

type CheckState = "checking" | "operational" | "issue";

type StatusPresentation = {
  headline: string;
  body: string;
  dotClass: string;
  pingClass: string;
  cardClass: string;
  badgeClass: string;
  badgeLabel: string;
};

const PRESENTATION: Record<CheckState, StatusPresentation> = {
  checking: {
    headline: "Checking…",
    body: "Your browser is requesting the Atlas AI API right now. This usually takes well under a second.",
    dotClass: "bg-slate-300",
    pingClass: "bg-slate-400/40",
    cardClass: "border-white/10 bg-slate-900/40",
    badgeClass: "border-white/15 bg-white/[0.04] text-hero-muted",
    badgeLabel: "Live check in progress",
  },
  operational: {
    headline: "All systems operational",
    body: "The Atlas AI API answered this check successfully. See the scope note below for exactly what that does and does not cover.",
    dotClass: "bg-emerald-400",
    pingClass: "bg-emerald-400/40",
    cardClass: "border-emerald-400/25 bg-emerald-500/[0.07]",
    badgeClass: "border-emerald-400/30 bg-emerald-500/10 text-emerald-300",
    badgeLabel: "API responding",
  },
  issue: {
    headline: "We're investigating an issue",
    body: "This browser could not get a healthy response from the Atlas AI API. Because the check runs from your device, a VPN, corporate proxy, ad blocker, or captive-portal Wi-Fi can also cause it — but if the rest of the internet works for you, treat this as a real problem and tell us.",
    dotClass: "bg-amber-400",
    pingClass: "bg-amber-400/40",
    cardClass: "border-amber-400/30 bg-amber-500/[0.07]",
    badgeClass: "border-amber-400/30 bg-amber-500/10 text-amber-300",
    badgeLabel: "Check failed",
  },
};

type ComponentScope = {
  name: string;
  icon: typeof Server;
  measured: boolean;
  detail: string;
};

const COMPONENTS: ComponentScope[] = [
  {
    name: "API",
    icon: Server,
    measured: true,
    detail:
      "This is the only component the banner above reflects. The page calls the public health endpoint and reports the literal result — nothing is inferred, cached, or smoothed.",
  },
  {
    name: "Voice calls",
    icon: Phone,
    measured: false,
    detail:
      "Live calls depend on the ElevenLabs or OpenAI Realtime engine plus your telephony path — Twilio, Plivo, or a SIP trunk. This page places no test call, so a green banner says nothing about call delivery. The Voice Playground in your workspace is the real end-to-end test.",
  },
  {
    name: "Dashboard",
    icon: BarChart3,
    measured: false,
    detail:
      "The app shell, CRM, analytics, and recordings are served independently of the health endpoint. The fastest honest signal is to open the dashboard yourself and see whether it loads.",
  },
  {
    name: "Webhooks",
    icon: Webhook,
    measured: false,
    detail:
      "Delivery depends on your own endpoint staying reachable and returning a 2xx. Your workspace's webhook delivery log is the source of truth for that — not this page.",
  },
];

const HOW_IT_WORKS = [
  {
    title: "Your browser calls the health endpoint",
    body: "The request originates from your device on this page load — not from a monitoring network in another region. What you see is your own path to Atlas AI.",
  },
  {
    title: "We wait up to eight seconds",
    body: "Anything slower is treated as a failure rather than being left to spin. A slow answer is a bad answer when a call is ringing.",
  },
  {
    title: "We report exactly what came back",
    body: "A successful response marks the banner green. Any error status, dropped connection, or timeout turns it amber. There is no third path where a failure gets rounded up.",
  },
  {
    title: "Nothing is stored or averaged",
    body: "Each check stands alone. Reload the page or press Re-check and you get a brand-new measurement with a fresh timestamp.",
  },
];

const TROUBLESHOOTING = [
  {
    icon: Headphones,
    title: "Test the agent end to end",
    body: "Open the Voice Playground and talk to the agent from your browser. It exercises the speech engine and the agent config without dialling a real number.",
  },
  {
    icon: Phone,
    title: "Check your telephony provider",
    body: "Inbound and outbound calls ride on Twilio, Plivo, or your own SIP trunk. If you brought your own Twilio account, its console and status page cover an outage this endpoint can't see.",
  },
  {
    icon: Webhook,
    title: "Read your webhook log",
    body: "Failed deliveries almost always show a status code and a response body from your endpoint. That log will tell you whether the problem is on our side or yours.",
  },
  {
    icon: CreditCard,
    title: "Confirm you have credits",
    body: "Call time is billed per minute and rounded up, at the credit rate configured for your workspace. An empty balance stops calls in a way that looks a lot like an outage, so check the balance before assuming the platform is down.",
  },
  {
    icon: Code,
    title: "Look at the API response body",
    body: "Our REST API returns a status code and an error message on failure. Log the full response before assuming the platform is down — a rejected payload reads like downtime from the outside.",
  },
  {
    icon: Globe,
    title: "Rule out your own network",
    body: "Corporate proxies, VPNs, and DNS filtering block API and WebSocket traffic often enough to be worth eliminating first. Try the same check from a different network.",
  },
];

function formatTimestamp(date: Date) {
  return `${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })} · ${date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })}`;
}

export default function StatusPage() {
  const [state, setState] = useState<CheckState>("checking");
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [detail, setDetail] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);

  const runCheck = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const timeoutId = window.setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    const startedAt = Date.now();

    setState("checking");
    setDetail(null);

    try {
      const response = await fetch(HEALTH_ENDPOINT, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const elapsed = Date.now() - startedAt;
      const payload = (await response.json().catch(() => null)) as { status?: unknown } | null;

      if (!mountedRef.current || controllerRef.current !== controller) return;

      const reported = typeof payload?.status === "string" ? payload.status : null;
      const healthy = response.ok && (reported === null || reported === "ok");

      setLatencyMs(elapsed);
      setLastChecked(new Date());
      setState(healthy ? "operational" : "issue");
      setDetail(
        healthy
          ? null
          : response.ok
            ? `The endpoint answered but reported "${reported}" instead of "ok".`
            : `The endpoint answered with HTTP ${response.status}.`,
      );
    } catch (error) {
      if (!mountedRef.current || controllerRef.current !== controller) return;

      const aborted = error instanceof DOMException && error.name === "AbortError";
      setLatencyMs(null);
      setLastChecked(new Date());
      setState("issue");
      setDetail(
        aborted
          ? `No response within ${HEALTH_TIMEOUT_MS / 1000} seconds, so the request was cancelled.`
          : "The request could not be completed from this browser.",
      );
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void runCheck();
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, [runCheck]);

  const view = PRESENTATION[state];
  const isChecking = state === "checking";

  return (
    <MarketingPageShell
      title="Atlas AI Status — Live API Health Check"
      description="A live, honest status check for the Atlas AI voice-agent platform. The API health endpoint is measured in your browser on every page load, with no invented uptime figures."
      keywords={[
        "Atlas AI status",
        "AI voice agent uptime",
        "voice API status",
        "system health",
        "platform status page",
      ]}
    >
      <MarketingPageHero
        eyebrow="System status"
        title="Live status, measured — not decorated"
        subtitle="This page runs a real health check against the Atlas AI API from your own browser every time you open it. No stock uptime percentage, no rows of green ticks we haven't verified."
      />

      <div data-testid="page-status">
        {/* 1. The live check */}
        <section className="relative bg-transparent px-5 py-16 sm:px-6 lg:py-20">
          <div className="mx-auto max-w-[1320px]">
            <div
              className={`rounded-2xl border p-6 transition-colors duration-300 sm:p-8 lg:p-10 ${view.cardClass}`}
              data-testid="status-live-card"
              aria-live="polite"
            >
              <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <span
                    className={`font-body inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] ${view.badgeClass}`}
                  >
                    <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                    {view.badgeLabel}
                  </span>

                  <div className="mt-5 flex items-start gap-4">
                    <span className="relative mt-2 flex h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <span
                        className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${view.pingClass}`}
                      />
                      <span className={`relative inline-flex h-3.5 w-3.5 rounded-full ${view.dotClass}`} />
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-heading text-2xl leading-tight text-hero-foreground sm:text-3xl md:text-4xl">
                        {view.headline}
                      </h2>
                      <p className="font-body mt-3 max-w-2xl text-base leading-relaxed text-hero-muted">{view.body}</p>
                      {detail ? (
                        <p className="font-body mt-3 max-w-2xl text-base text-amber-200/90" data-testid="status-detail">
                          {detail}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="w-full shrink-0 rounded-2xl border border-white/10 bg-slate-950/40 p-5 lg:w-[300px]">
                  <div className="flex items-start gap-3">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                        Last checked
                      </p>
                      <p className="font-body mt-1 text-base text-hero-foreground" data-testid="status-last-checked">
                        {lastChecked ? formatTimestamp(lastChecked) : "Running the first check…"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex items-start gap-3 border-t border-white/10 pt-4">
                    <Radio className="mt-0.5 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-body text-xs font-semibold uppercase tracking-[0.16em] text-hero-muted">
                        Round trip from your browser
                      </p>
                      <p className="font-body mt-1 text-base text-hero-foreground" data-testid="status-latency">
                        {latencyMs !== null ? `${latencyMs} ms` : "—"}
                      </p>
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="hero-outline"
                    className="mt-5 w-full rounded-full"
                    onClick={() => void runCheck()}
                    disabled={isChecking}
                    data-testid="button-status-recheck"
                  >
                    <RefreshCw className={`h-4 w-4 ${isChecking ? "animate-spin" : ""}`} aria-hidden="true" />
                    {isChecking ? "Checking…" : "Re-check"}
                  </Button>
                </div>
              </div>
            </div>

            <p className="font-body mt-4 text-base text-hero-muted">
              One vantage point — yours. This check reflects the route between your device and our API at this moment,
              which is the number that matters when you're the one waiting.
            </p>
          </div>
        </section>

        {/* 2. What is and isn't measured */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Scope</p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Exactly one component is measured here
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                Most status pages paint every subsystem green because one endpoint answered. We won't. Below, each
                component is labelled with whether this page actually tests it — and where to look when it doesn't.
              </p>
            </div>

            <div className="mt-10 overflow-hidden rounded-2xl border border-white/10 bg-slate-900/40">
              {COMPONENTS.map((component, index) => {
                const Icon = component.icon;
                return (
                  <div
                    key={component.name}
                    className={`flex flex-col gap-4 p-6 sm:p-8 md:flex-row md:items-start md:gap-6 ${
                      index > 0 ? "border-t border-white/10" : ""
                    }`}
                    data-testid={`status-component-${component.name.toLowerCase().replace(/\s+/g, "-")}`}
                  >
                    <div className="flex items-center gap-3 md:w-56 md:shrink-0">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-slate-950/50">
                        <Icon className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                      </span>
                      <span className="font-heading text-lg text-hero-foreground">{component.name}</span>
                    </div>

                    <div className="md:w-52 md:shrink-0">
                      {component.measured ? (
                        <span className="font-body inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-sm font-medium text-emerald-300">
                          <Check className="h-4 w-4" aria-hidden="true" />
                          Measured live
                        </span>
                      ) : (
                        <span className="font-body inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-sm font-medium text-hero-muted">
                          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                          Not monitored here
                        </span>
                      )}
                    </div>

                    <p className="font-body min-w-0 flex-1 text-base leading-relaxed text-hero-muted">
                      {component.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. How the check works */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
              <div>
                <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">Method</p>
                <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                  How this check actually works
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                  Four steps, no interpretation layer. You can reproduce every one of them yourself from a terminal
                  against the same endpoint.
                </p>
                <div className="mt-8 overflow-x-auto rounded-2xl border border-white/10 bg-slate-950/70">
                  <pre className="px-4 py-4 text-[13px] leading-relaxed sm:text-sm">
                    <code className="font-mono text-slate-300">{`curl -i https://<your-domain>${HEALTH_ENDPOINT}`}</code>
                  </pre>
                </div>
              </div>

              <ol className="space-y-4">
                {HOW_IT_WORKS.map((step, index) => (
                  <li
                    key={step.title}
                    className="flex gap-5 rounded-2xl border border-white/10 bg-slate-900/40 p-6"
                  >
                    <span className="font-heading flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-400/30 bg-blue-500/10 text-base text-blue-200">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-heading text-lg text-hero-foreground">{step.title}</h3>
                      <p className="font-body mt-2 text-base leading-relaxed text-hero-muted">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* 4. Incident history — honest empty state */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-12">
              <div className="rounded-2xl border border-dashed border-white/15 bg-slate-900/30 p-8 sm:p-10">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-slate-950/50">
                  <FileText className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </span>
                <h2 className="font-heading mt-6 text-2xl leading-tight text-hero-foreground sm:text-3xl">
                  No incident history published yet
                </h2>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  We don't maintain a public incident archive on this page today, so there's nothing here to show. We'd
                  rather leave this empty than fill it with a ninety-day bar of assumed green, and when we do start
                  publishing incident write-ups, this is where they'll appear.
                </p>
                <p className="font-body mt-4 text-base leading-relaxed text-hero-muted">
                  Seeing something we're not? A report from you is genuinely the fastest signal we get.
                </p>
                <Button asChild variant="hero" className="mt-7 rounded-full" data-testid="button-status-report-issue">
                  <Link href="/contact-sales">
                    Report an issue
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-8 sm:p-10">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-slate-950/50">
                  <Eye className="h-5 w-5 text-brand-teal" aria-hidden="true" />
                </span>
                <h2 className="font-heading mt-6 text-2xl leading-tight text-hero-foreground sm:text-3xl">
                  What this page deliberately doesn't claim
                </h2>
                <ul className="mt-6 space-y-4">
                  {[
                    "No uptime percentage. We won't publish a figure we haven't measured continuously over a defined window.",
                    "No historical graph. Each check is a single point in time and is discarded the moment you leave.",
                    "No per-region or per-provider breakdown. Your call path depends on your telephony provider and your callers' networks.",
                    "No synthetic test calls. Nothing on this page dials a number, so nothing here can vouch for voice quality.",
                  ].map((item) => (
                    <li key={item} className="flex gap-3">
                      <Info className="mt-1 h-4 w-4 shrink-0 text-brand-teal" aria-hidden="true" />
                      <span className="font-body text-base leading-relaxed text-hero-muted">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Troubleshooting */}
        <section className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-28">
          <div className="mx-auto max-w-[1320px]">
            <div className="max-w-3xl">
              <p className="font-body text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">
                Before you file a report
              </p>
              <h2 className="font-heading mt-4 text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Where to look when the banner is green but something feels wrong
              </h2>
              <p className="font-body mt-4 text-base leading-relaxed text-hero-muted sm:text-lg">
                A healthy API and a broken call can coexist. These are the checks that most often find the real cause —
                and they make any report you send us far faster to act on.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {TROUBLESHOOTING.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="rounded-2xl border border-white/10 bg-slate-900/40 p-6">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-slate-950/50">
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

        {/* 6. Final CTA */}
        <section className="relative bg-transparent px-5 pb-24 pt-4 sm:px-6 lg:pb-32">
          <div className="mx-auto max-w-[1320px]">
            <div className="rounded-2xl border border-white/10 bg-slate-900/40 p-8 text-center sm:p-12 lg:p-16">
              <h2 className="font-heading text-balance text-3xl leading-tight text-hero-foreground sm:text-4xl">
                Judge the platform the same way we report it
              </h2>
              <p className="font-body mx-auto mt-4 max-w-2xl text-base leading-relaxed text-hero-muted sm:text-lg">
                Create a free account, build an agent, and talk to it in the Voice Playground before a single real call
                is placed. That's a better test of an AI voice platform than any status badge — including this one.
              </p>
              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button asChild variant="hero" size="xl" data-testid="button-status-register">
                  <Link href="/register">
                    Start for free
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="hero-outline" size="xl" data-testid="button-status-contact-sales">
                  <Link href="/contact-sales">Talk to sales</Link>
                </Button>
              </div>
              <p className="font-body mt-6 text-base text-hero-muted">
                Already a customer and seeing a problem? Contact sales works for support reports too.
              </p>
            </div>
          </div>
        </section>
      </div>
    </MarketingPageShell>
  );
}
