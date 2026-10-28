import { useState, useMemo } from "react";
import { Link } from "wouter";
import { useReducedMotion } from "framer-motion";
import { useScrollReveal, getRevealStyle, type RevealAnimation } from "@/hooks/useScrollReveal";
import { Button } from "@/components/ui/button";
import {
  Phone,
  ArrowRight,
  Mic,
  Headphones,
  CalendarCheck,
  Target,
  MessageCircle,
  Banknote,
  BarChart3,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { AuthStorage } from "@/lib/auth-storage";

function reveal(
  reduced: boolean,
  visible: boolean,
  animation: RevealAnimation,
  delayMs: number
) {
  if (reduced) {
    return { opacity: 1, transform: "none", clipPath: "inset(0 0 0 0)" };
  }
  return getRevealStyle(visible, animation, delayMs);
}

export function LiveDemoSection() {
  const [selected, setSelected] = useState("receptionist");
  const { ref: headerRef, isVisible: headerVisible } = useScrollReveal();
  const { ref: contentRef, isVisible: contentVisible } = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion() ?? false;

  const isAuthenticated = AuthStorage.isAuthenticated();
  const isAdmin = AuthStorage.isAdmin();
  const callHref = isAuthenticated ? (isAdmin ? "/admin" : "/app") : "/register";

  const demoTypes = useMemo(
    () =>
      [
        { id: "receptionist", label: t("demo.receptionist"), icon: Headphones },
        { id: "appointment", label: t("demo.appointment"), icon: CalendarCheck },
        { id: "lead", label: t("demo.lead"), icon: Target },
        { id: "support", label: t("demo.support"), icon: MessageCircle },
        { id: "collection", label: t("demo.collection"), icon: Banknote },
        { id: "survey", label: t("demo.survey"), icon: BarChart3 },
      ] as const,
    [t]
  );

  return (
    <section
      className="relative overflow-hidden bg-transparent py-20 md:py-28"
      data-testid="live-demo-section"
    >
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[400px] w-[400px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-blue/[0.04] blur-[120px] sm:h-[600px] sm:w-[600px]" />
      <div className="relative mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-10 text-center md:mb-14" ref={headerRef}>
          <p
            className="font-body mb-4 text-sm text-hero-muted"
            style={reveal(reducedMotion, headerVisible, "fade-up", 0)}
          >
            {t("demo.description")}
          </p>
          <h2
            className="font-heading text-balance text-2xl font-normal text-hero-foreground sm:text-3xl md:text-4xl lg:text-5xl"
            style={reveal(reducedMotion, headerVisible, "clip-up", 100)}
          >
            {t("demo.title")}
          </h2>
        </div>

        <div className="mx-auto max-w-2xl" ref={contentRef}>
          <div
            className="mb-6 flex items-center gap-3 md:mb-8"
            style={reveal(reducedMotion, contentVisible, "fade-left", 0)}
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-blue font-body text-xs font-bold text-white sm:h-8 sm:w-8 sm:text-sm">
              1
            </div>
            <p className="font-body text-sm font-medium text-hero-foreground sm:text-base">{t("demo.step1")}</p>
          </div>

          <div className="mb-8 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 md:mb-10">
            {demoTypes.map((type, i) => {
              const Icon = type.icon;
              return (
                <button
                  key={type.id}
                  type="button"
                  onClick={() => setSelected(type.id)}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-3 text-left font-body text-xs font-medium transition-all duration-300 active:scale-[0.97] sm:gap-3 sm:px-4 sm:py-4 sm:text-sm ${
                    selected === type.id
                      ? "scale-[1.02] bg-brand-blue text-white shadow-lg shadow-brand-blue/25"
                      : "card-dark card-dark-hover text-hero-muted hover:scale-[1.01] hover:text-hero-foreground"
                  }`}
                  style={reveal(reducedMotion, contentVisible, "fade-up", 100 + i * 80)}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{type.label}</span>
                </button>
              );
            })}
          </div>

          <div
            className="mb-8 flex h-10 items-center justify-center gap-[2px]"
            style={reveal(reducedMotion, contentVisible, "fade-up", 650)}
            aria-hidden
          >
            <Mic className="mr-3 h-4 w-4 text-brand-teal" />
            {[...Array(32)].map((_, i) => (
              <div
                key={i}
                className="origin-bottom w-[2px] rounded-full bg-gradient-to-t from-brand-blue/30 to-brand-teal/60"
                style={
                  reducedMotion
                    ? { height: "12px" }
                    : {
                        animation: `waveform 1.4s ease-in-out ${i * 50}ms infinite alternate`,
                        height: "12px",
                      }
                }
              />
            ))}
          </div>

          <div
            className="flex justify-center"
            style={reveal(reducedMotion, contentVisible, "scale-up", 800)}
          >
            <Button
              variant="hero"
              size="xl"
              className="min-w-[200px] gap-3 rounded-full shadow-[0_0_40px_hsl(0_0%_100%/0.08)] transition-all duration-500 hover:shadow-[0_0_60px_hsl(0_0%_100%/0.12)] sm:min-w-[220px]"
              asChild
            >
              <Link href={callHref} data-testid="button-live-demo-call">
                <Phone className="h-5 w-5" />
                {t("demo.getCall")}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

export default LiveDemoSection;
