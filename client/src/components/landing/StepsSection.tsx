import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { Smartphone, Brain, Rocket } from "lucide-react";
import { useTranslation } from "react-i18next";

export function StepsSection() {
  const { ref: headerRef, isVisible: headerVisible } = useScrollReveal();
  const { ref: stepsRef, isVisible: stepsVisible } = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();

  const steps = [
    { number: "01", title: t("landing.steps.step1Title"), description: t("landing.steps.step1Desc"), icon: Smartphone },
    { number: "02", title: t("landing.steps.step2Title"), description: t("landing.steps.step2Desc"), icon: Brain },
    { number: "03", title: t("landing.steps.step3Title"), description: t("landing.steps.step3Desc"), icon: Rocket },
  ];

  return (
    <section className="relative overflow-hidden bg-transparent py-20 md:py-32" data-testid="steps-section">
      <div className="mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-12 text-center md:mb-16" ref={headerRef}>
          <p className="section-label mb-4" style={getRevealStyle(headerVisible, "fade-up", 0)}>
            {t("landing.steps.label")}
          </p>
          <h2
            className="font-heading text-foreground text-balance text-2xl font-normal sm:text-3xl md:text-4xl lg:text-5xl"
            style={getRevealStyle(headerVisible, "clip-up", 100)}
          >
            {t("landing.steps.title")}
          </h2>
        </div>

        <div className="mx-auto grid max-w-4xl grid-cols-1 gap-8 sm:grid-cols-3 sm:gap-6 md:gap-10" ref={stepsRef}>
          {steps.map((step, i) => {
            const Icon = step.icon;
            return (
              <div
                key={step.number}
                className="group relative text-center"
                style={getRevealStyle(stepsVisible, "fade-up", i * 200)}
              >
                <span className="font-heading text-white/90 mb-2 block text-5xl leading-none font-semibold transition-colors duration-300 sm:text-6xl group-hover:text-white">
                  {step.number}
                </span>
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-teal/10 transition-all duration-300 group-hover:scale-110 group-hover:bg-brand-teal/20">
                  <Icon className="h-6 w-6 text-brand-teal" />
                </div>
                {i < steps.length - 1 && (
                  <div
                    className="border-border absolute top-12 left-[calc(50%+60px)] hidden w-[calc(100%-120px)] border-t-2 border-dashed sm:block"
                    style={{
                      opacity: stepsVisible ? 1 : 0,
                      transition: `opacity 0.6s ease ${600 + i * 200}ms`,
                    }}
                  />
                )}
                <h3 className="font-heading group-hover:text-brand-teal mb-3 text-lg transition-colors duration-300 md:text-xl">
                  {step.title}
                </h3>
                <p className="font-body text-muted-foreground mx-auto max-w-[280px] text-pretty text-sm leading-relaxed">
                  {step.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default StepsSection;
