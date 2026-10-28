import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { Shield, KeyRound, EyeOff, Server } from "lucide-react";
import { useTranslation } from "react-i18next";

export function SecuritySection() {
  const { ref: headerRef, isVisible: headerVisible } = useScrollReveal();
  const { ref: cardsRef, isVisible: cardsVisible } = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();

  const securityItems: {
    icon: typeof Shield;
    title: string;
    description: string;
    badges?: readonly string[];
  }[] = [
    {
      icon: Shield,
      title: t("landing.security.compliance"),
      description: t("landing.security.complianceDesc"),
      badges: ["HIPAA", "SOC2", "GDPR"],
    },
    { icon: KeyRound, title: t("landing.security.sso"), description: t("landing.security.ssoDesc") },
    { icon: EyeOff, title: t("landing.security.pii"), description: t("landing.security.piiDesc") },
    { icon: Server, title: t("landing.security.uptime"), description: t("landing.security.uptimeDesc") },
  ];

  return (
    <section
      className="relative overflow-hidden bg-transparent py-20 md:py-32"
      data-testid="security-section"
    >
      <div className="pointer-events-none absolute top-1/2 right-0 h-[300px] w-[300px] rounded-full bg-brand-teal/[0.02] blur-[80px]" />
      <div className="mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-12 text-center md:mb-16" ref={headerRef}>
          <p className="section-label mb-4" style={getRevealStyle(headerVisible, "fade-up", 0)}>
            {t("landing.security.label")}
          </p>
          <h2
            className="font-heading text-foreground text-balance text-2xl font-normal sm:text-3xl md:text-4xl lg:text-5xl"
            style={getRevealStyle(headerVisible, "clip-up", 100)}
          >
            {t("landing.security.title")}
          </h2>
          <p
            className="font-body text-muted-foreground mx-auto mt-4 max-w-2xl text-base sm:text-lg"
            style={getRevealStyle(headerVisible, "fade-up", 200)}
          >
            {t("landing.security.subtitle")}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4" ref={cardsRef}>
          {securityItems.map((item, i) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="group bg-card hover:-translate-y-1 rounded-2xl border border-border p-5 shadow-sm transition-all duration-500 hover:shadow-lg sm:p-7"
                style={getRevealStyle(cardsVisible, "fade-up", i * 120)}
              >
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-secondary transition-all duration-300 group-hover:scale-110 group-hover:bg-brand-teal/10 sm:mb-5 sm:h-12 sm:w-12">
                  <Icon className="h-5 w-5 text-foreground transition-colors duration-300 group-hover:text-brand-teal sm:h-6 sm:w-6" />
                </div>
                <h3 className="font-heading mb-2 text-base sm:text-lg">{item.title}</h3>
                <p className="font-body text-muted-foreground text-xs leading-relaxed sm:text-sm">{item.description}</p>
                {item.badges && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {item.badges.map((b) => (
                      <span
                        key={b}
                        className="font-body text-muted-foreground rounded-md bg-secondary px-2.5 py-1 text-[10px] font-bold tracking-widest uppercase"
                      >
                        {b}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default SecuritySection;
