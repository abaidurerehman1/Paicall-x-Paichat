import { useState, useRef, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  GitBranch,
  Zap,
  Database,
  Phone,
  Calendar,
  ListChecks,
  MessageCircle,
  ArrowRight,
  Search,
  RefreshCw,
  FileText,
} from "lucide-react";

function WorkflowMockup() {
  const { t } = useTranslation();
  const p = "landing.highlightsSection.mockup.workflow";

  return (
    <div className="space-y-5 p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="h-3 w-3 rounded-full bg-red-400/60" />
          <div className="h-3 w-3 rounded-full bg-yellow-400/60" />
          <div className="h-3 w-3 rounded-full bg-green-400/60" />
        </div>
        <span className="font-body text-[11px] text-slate-400">{t(`${p}.editorTitle`)}</span>
      </div>

      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-2 rounded-xl border border-brand-teal/30 bg-brand-teal/20 px-5 py-3">
          <Phone className="h-4 w-4 text-brand-teal" />
          <span className="font-body text-xs font-medium text-slate-100">{t(`${p}.incomingCall`)}</span>
        </div>
        <div className="h-5 w-px bg-slate-500/30" />

        <div className="flex items-center gap-2 rounded-xl border border-[hsl(220_30%_22%)] bg-[hsl(220_35%_16%)] px-5 py-3">
          <GitBranch className="h-4 w-4 text-brand-blue" />
          <span className="font-body text-xs font-medium text-slate-100">{t(`${p}.classifyIntent`)}</span>
        </div>

        <div className="mt-1 grid w-full grid-cols-3 gap-4">
          <div className="flex flex-col items-center gap-2">
            <div className="h-4 w-px bg-slate-500/30" />
            <div className="w-full rounded-lg border border-[hsl(220_30%_22%)] bg-[hsl(220_35%_16%)] px-3 py-2.5 text-center">
              <Calendar className="mx-auto mb-1 h-3.5 w-3.5 text-brand-blue" />
              <span className="block font-body text-[10px] text-slate-400">{t(`${p}.bookAppointment`)}</span>
            </div>
          </div>
          <div className="flex flex-col items-center gap-2">
            <div className="h-4 w-px bg-slate-500/30" />
            <div className="w-full rounded-lg border border-[hsl(220_30%_22%)] bg-[hsl(220_35%_16%)] px-3 py-2.5 text-center">
              <Search className="mx-auto mb-1 h-3.5 w-3.5 text-brand-blue" />
              <span className="block font-body text-[10px] text-slate-400">{t(`${p}.answerFaq`)}</span>
            </div>
          </div>
          <div className="flex flex-col items-center gap-2">
            <div className="h-4 w-px bg-slate-500/30" />
            <div className="w-full rounded-lg border border-[hsl(220_30%_22%)] bg-[hsl(220_35%_16%)] px-3 py-2.5 text-center">
              <ArrowRight className="mx-auto mb-1 h-3.5 w-3.5 text-brand-blue" />
              <span className="block font-body text-[10px] text-slate-400">{t(`${p}.transfer`)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function FunctionCallingMockup() {
  const { t } = useTranslation();
  const p = "landing.highlightsSection.mockup.functions";

  const functions = useMemo(
    () => [
      { icon: Calendar, nameKey: "bookAppointment", status: "active" as const },
      { icon: ListChecks, nameKey: "createTask", status: "ready" as const },
      { icon: MessageCircle, nameKey: "sendWhatsApp", status: "ready" as const },
      { icon: Phone, nameKey: "transferCall", status: "standby" as const },
    ],
    []
  );

  return (
    <div className="space-y-5 p-6">
      <div className="flex items-center justify-between">
        <span className="font-body text-[11px] uppercase tracking-widest text-slate-400">{t(`${p}.presetLabel`)}</span>
        <span className="rounded-full bg-brand-teal/10 px-2 py-0.5 font-body text-[10px] font-medium text-brand-teal">
          {t(`${p}.activeBadge`)}
        </span>
      </div>

      <div className="space-y-3">
        {functions.map((fn, i) => {
          const Icon = fn.icon;
          return (
            <div
              key={fn.nameKey}
              className="flex items-center gap-4 rounded-xl border border-[hsl(220_30%_22%)] bg-[hsl(220_35%_16%)] px-4 py-3.5 transition-colors hover:border-brand-blue/30"
              style={{ animation: `fade-in 0.4s ease-out ${i * 80}ms both` }}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-blue/10">
                <Icon className="h-4 w-4 text-brand-blue" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-body font-mono text-xs font-medium text-slate-100">{t(`${p}.${fn.nameKey}`)}</p>
              </div>
              <div
                className={`h-2 w-2 rounded-full ${
                  fn.status === "active"
                    ? "bg-green-400"
                    : fn.status === "ready"
                      ? "bg-brand-blue"
                      : "bg-slate-500/40"
                }`}
              />
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-2 rounded-lg border border-green-400/20 bg-green-400/10 px-4 py-2.5">
        <Zap className="h-3.5 w-3.5 text-green-400" />
        <span className="font-body text-[11px] font-medium text-green-400">{t(`${p}.realtimeLabel`)}</span>
      </div>
    </div>
  );
}

function KnowledgeRAGMockup() {
  const { t } = useTranslation();
  const p = "landing.highlightsSection.mockup.rag";

  const sources = useMemo(
    () =>
      [
        { nameKey: "websiteMd" as const, syncKey: "sync2min" as const, pages: 142, live: false },
        { nameKey: "productPdf" as const, syncKey: "sync1hr" as const, pages: 87, live: false },
        { nameKey: "faqJson" as const, syncKey: "syncLive" as const, pages: 340, live: true },
      ] as const,
    []
  );

  return (
    <div className="space-y-5 p-6">
      <div className="flex items-center justify-between">
        <span className="font-body text-[11px] uppercase tracking-widest text-slate-400">{t(`${p}.kbTitle`)}</span>
        <div className="flex items-center gap-1.5">
          <RefreshCw
            className="h-3 w-3 animate-spin text-brand-teal"
            style={{ animationDuration: "3s" }}
            aria-hidden
          />
          <span className="font-body text-[10px] font-medium text-brand-teal">{t(`${p}.autoSync`)}</span>
        </div>
      </div>

      <div className="space-y-3">
        {sources.map((src, i) => (
          <div
            key={src.nameKey}
            className="rounded-xl border border-[hsl(220_30%_22%)] bg-[hsl(220_35%_16%)] px-4 py-3.5"
            style={{ animation: `fade-in 0.4s ease-out ${i * 100}ms both` }}
          >
            <div className="mb-2 flex items-center gap-3">
              <FileText className="h-4 w-4 shrink-0 text-brand-blue" />
              <span className="truncate font-body font-mono text-xs text-slate-100">{t(`${p}.${src.nameKey}`)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-body text-[10px] text-slate-400">
                {t(`${p}.chunksIndexed`, { count: src.pages })}
              </span>
              <span
                className={`font-body text-[10px] font-medium ${
                  src.live ? "text-green-400" : "text-slate-400"
                }`}
              >
                {src.live ? t(`${p}.live`) : t(`${p}.${src.syncKey}`)}
              </span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-[hsl(220_30%_20%)]">
              <div className="h-full w-full rounded-full bg-brand-teal/60" />
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3 rounded-xl border border-[hsl(220_30%_22%)] bg-[hsl(220_35%_16%)] px-4 py-3">
        <Database className="h-4 w-4 text-brand-teal" />
        <div className="flex-1">
          <p className="font-body text-[11px] font-medium text-slate-100">{t(`${p}.streamingTitle`)}</p>
          <p className="font-body text-[10px] text-slate-400">{t(`${p}.streamingMeta`)}</p>
        </div>
      </div>
    </div>
  );
}

const mockups = [WorkflowMockup, FunctionCallingMockup, KnowledgeRAGMockup];

export function HighlightsSection() {
  const { t } = useTranslation();
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  const highlights = useMemo(
    () => [
      {
        label: t("landing.highlightsSection.agentic.label"),
        title: t("landing.highlightsSection.agentic.title"),
        description: t("landing.highlightsSection.agentic.description"),
      },
      {
        label: t("landing.highlightsSection.functionCalling.label"),
        title: t("landing.highlightsSection.functionCalling.title"),
        description: t("landing.highlightsSection.functionCalling.description"),
      },
      {
        label: t("landing.highlightsSection.knowledgeRag.label"),
        title: t("landing.highlightsSection.knowledgeRag.title"),
        description: t("landing.highlightsSection.knowledgeRag.description"),
      },
    ],
    [t]
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setVisible(true);
      },
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const ActiveMockup = mockups[active];

  return (
    <section className="bg-transparent py-20 md:py-28" ref={ref} data-testid="highlights-section">
      <div className="mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-12 text-center md:mb-16">
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            {t("landing.highlightsSection.eyebrow")}
          </p>
          <h2 className="font-heading text-balance text-2xl font-normal text-foreground sm:text-3xl md:text-4xl lg:text-5xl">
            {t("landing.highlightsSection.title")}
          </h2>
          <p className="font-body mx-auto mt-4 max-w-2xl text-base text-muted-foreground sm:text-lg">
            {t("landing.highlightsSection.subtitle")}
          </p>
        </div>

        <div
          className="grid items-center gap-8 lg:grid-cols-2 lg:gap-12"
          style={{
            opacity: visible ? 1 : 0,
            transform: visible ? "translateY(0)" : "translateY(24px)",
            transition: "all 0.7s cubic-bezier(0.16, 1, 0.3, 1) 150ms",
          }}
        >
          <div className="space-y-4">
            {highlights.map((item, i) => (
              <button
                key={item.label}
                type="button"
                onClick={() => setActive(i)}
                className={`w-full rounded-2xl p-6 text-left transition-all duration-300 active:scale-[0.99] ${
                  active === i
                    ? "border border-border bg-card shadow-lg"
                    : "bg-transparent hover:bg-secondary/50"
                }`}
              >
                <div className="mb-2 flex items-center gap-3">
                  <div
                    className={`h-2 w-2 rounded-full transition-colors ${
                      active === i ? "bg-brand-teal" : "bg-muted-foreground/30"
                    }`}
                  />
                  <span
                    className={`font-body text-xs font-semibold uppercase tracking-[0.12em] ${
                      active === i ? "text-brand-teal" : "text-muted-foreground"
                    }`}
                  >
                    {item.label}
                  </span>
                </div>
                <h3 className="font-heading mb-2 text-xl">{item.title}</h3>
                {active === i && (
                  <p
                    className="font-body text-sm leading-relaxed text-muted-foreground"
                    style={{ animation: "fade-in 0.3s ease-out" }}
                  >
                    {item.description}
                  </p>
                )}
              </button>
            ))}
            <div className="flex items-center gap-3 px-2 pt-2">
              {highlights.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setActive(i)}
                  className={`h-1 rounded-full transition-all duration-300 ${
                    active === i ? "w-8 bg-brand-teal" : "w-4 bg-muted"
                  }`}
                  aria-label={`Slide ${i + 1}`}
                />
              ))}
            </div>
          </div>

          <div className="relative">
            <div
              key={active}
              className="min-h-[320px] overflow-hidden rounded-2xl border border-[hsl(220_30%_16%)] bg-[hsl(220_35%_10%)] shadow-2xl sm:min-h-[400px]"
              style={{ animation: "fade-in 0.4s ease-out" }}
            >
              <ActiveMockup />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default HighlightsSection;
