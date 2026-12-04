import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { Check, X as XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

export function ComparisonSection() {
  const { ref: headerRef, isVisible: headerVisible } = useScrollReveal();
  const { ref: cardsRef, isVisible: cardsVisible } = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();

  const comparisons = [
    {
      title: t("landing.comparison.col1Title"),
      subtitle: t("landing.comparison.col1Subtitle"),
      label: t("landing.comparison.otherSolution"),
      features: [
        { text: t("landing.comparison.feat1"), supported: false },
        { text: t("landing.comparison.feat2"), supported: false },
        { text: t("landing.comparison.feat3"), supported: false },
        { text: t("landing.comparison.feat4"), supported: false },
      ],
    },
    {
      title: t("landing.comparison.col2Title"),
      subtitle: t("landing.comparison.col2Subtitle"),
      label: t("landing.comparison.otherSolution"),
      features: [
        { text: t("landing.comparison.feat1"), supported: true },
        { text: t("landing.comparison.feat2"), supported: false },
        { text: t("landing.comparison.feat3"), supported: false },
        { text: t("landing.comparison.feat4"), supported: false },
      ],
    },
    {
      title: t("landing.comparison.col3Title"),
      subtitle: t("landing.comparison.col3Subtitle"),
      label: t("landing.comparison.ourSolution"),
      highlighted: true,
      features: [
        { text: t("landing.comparison.feat1"), supported: true },
        { text: t("landing.comparison.feat2"), supported: true },
        { text: t("landing.comparison.feat3"), supported: true },
        { text: t("landing.comparison.feat4"), supported: true },
      ],
    },
  ];

  return (
    <section className="relative overflow-hidden bg-transparent py-20 md:py-32" data-testid="comparison-section">
      <div className="bg-brand-teal/[0.02] pointer-events-none absolute top-0 right-0 h-[500px] w-[500px] rounded-full blur-[120px]" />
      <div className="mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-12 text-center md:mb-16" ref={headerRef}>
          <p className="section-label mb-4" style={getRevealStyle(headerVisible, "fade-up", 0)}>
            {t("landing.comparison.label")}
          </p>
          <h2
            className="font-heading text-foreground text-balance text-2xl font-normal sm:text-3xl md:text-4xl lg:text-5xl"
            style={getRevealStyle(headerVisible, "fade-up", 100)}
          >
            {t("landing.comparison.title")}
          </h2>
          <p
            className="font-body text-muted-foreground mx-auto mt-4 max-w-xl text-base sm:text-lg"
            style={getRevealStyle(headerVisible, "fade-up", 200)}
          >
            {t("landing.comparison.subtitle")}
          </p>
        </div>

        <div className="mx-auto grid max-w-5xl grid-cols-1 items-stretch gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3" ref={cardsRef}>
          {comparisons.map((item, i) => (
            <div
              key={item.title}
              className={`rounded-2xl p-5 transition-all duration-500 hover:-translate-y-1 sm:p-7 ${
                item.highlighted
                  ? "bg-primary text-primary-foreground ring-brand-blue/30 hover:ring-brand-blue/50 shadow-xl ring-2 sm:col-span-2 lg:col-span-1"
                  : "bg-card border-border hover:shadow-lg border shadow-sm"
              }`}
              style={getRevealStyle(cardsVisible, "scale-up", i * 150)}
            >
              <span
                className={`font-body text-[10px] font-semibold tracking-[0.15em] uppercase sm:text-xs ${
                  item.highlighted ? "text-primary-foreground/80" : "text-muted-foreground"
                }`}
              >
                {item.label}
              </span>
              <h3 className="font-heading mt-3 mb-1 text-xl sm:text-2xl">{item.title}</h3>
              <p
                className={`font-body mb-5 text-xs sm:mb-6 sm:text-sm ${
                  item.highlighted ? "text-primary-foreground/70" : "text-muted-foreground"
                }`}
              >
                {item.subtitle}
              </p>
              <ul className="space-y-2.5 sm:space-y-3">
                {item.features.map((feat) => (
                  <li key={feat.text} className="flex items-start gap-2.5 sm:gap-3">
                    {feat.supported ? (
                      <Check
                        className={`mt-0.5 h-4 w-4 shrink-0 ${item.highlighted ? "text-green-400" : "text-green-500"}`}
                      />
                    ) : (
                      <XIcon
                        className={`mt-0.5 h-4 w-4 shrink-0 ${item.highlighted ? "text-primary-foreground/30" : "text-muted-foreground/40"}`}
                      />
                    )}
                    <span
                      className={`font-body text-xs leading-snug sm:text-sm ${
                        !feat.supported && !item.highlighted ? "text-muted-foreground/60" : ""
                      } ${!feat.supported && item.highlighted ? "text-primary-foreground/40" : ""}`}
                    >
                      {feat.text}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default ComparisonSection;
