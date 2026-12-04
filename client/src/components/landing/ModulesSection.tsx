import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { Phone, Globe, Inbox, Mail, Search, Home, ListChecks, Wallet, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ComponentType } from "react";

// One card per live module in shared/modules.ts (MODULES with status "live"). Keep this list in step with it:
// a module that is not live, or not in this build, must not be advertised here.
const MODULE_CARDS: { key: string; icon: ComponentType<{ className?: string }> }[] = [
  { key: "calling", icon: Phone },
  { key: "chat", icon: Globe },
  { key: "messaging", icon: Inbox },
  { key: "emailCampaigns", icon: Mail },
  { key: "prospecting", icon: Search },
  { key: "holidayHomes", icon: Home },
  { key: "tasks", icon: ListChecks },
  { key: "finance", icon: Wallet },
  { key: "assistant", icon: Sparkles },
];

export function ModulesSection() {
  const { ref: headerRef, isVisible: headerVisible } = useScrollReveal();
  const { ref: gridRef, isVisible: gridVisible } = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();

  return (
    <section className="relative overflow-hidden bg-transparent py-20 md:py-32" data-testid="modules-section">
      <div className="pointer-events-none absolute top-1/3 left-0 h-[400px] w-[400px] rounded-full bg-brand-blue/[0.03] blur-[120px]" />
      <div className="relative mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-12 text-center md:mb-16" ref={headerRef}>
          <p className="section-label mb-4" style={getRevealStyle(headerVisible, "fade-up", 0)}>
            {t("landing.modulesSection.label")}
          </p>
          <h2
            className="font-heading text-foreground text-balance text-2xl font-normal sm:text-3xl md:text-4xl lg:text-5xl"
            style={getRevealStyle(headerVisible, "clip-up", 100)}
          >
            {t("landing.modulesSection.title")}
          </h2>
          <p
            className="font-body text-muted-foreground mx-auto mt-4 max-w-xl text-base sm:text-lg"
            style={getRevealStyle(headerVisible, "fade-up", 200)}
          >
            {t("landing.modulesSection.subtitle")}
          </p>
        </div>

        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3" ref={gridRef}>
          {MODULE_CARDS.map(({ key, icon: Icon }, i) => (
            <div
              key={key}
              className="group bg-card border-border rounded-2xl border p-5 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-lg sm:p-6"
              style={getRevealStyle(gridVisible, "fade-up", i * 70)}
              data-testid={`module-card-${key}`}
            >
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-brand-teal/10 transition-colors duration-300 group-hover:bg-brand-teal/20">
                <Icon className="h-5 w-5 text-brand-teal" />
              </div>
              <h3 className="font-heading text-foreground mb-1.5 text-lg">{t(`landing.modulesSection.${key}`)}</h3>
              <p className="font-body text-muted-foreground text-sm leading-relaxed">
                {t(`landing.modulesSection.${key}Desc`)}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default ModulesSection;
