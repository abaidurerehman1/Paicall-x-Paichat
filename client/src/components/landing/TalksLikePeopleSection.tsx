import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import heroVisual from "@/assets/hero-orb.png";
import { useTranslation } from "react-i18next";

export function TalksLikePeopleSection() {
  const { ref: leftRef, isVisible: leftVisible } = useScrollReveal({ threshold: 0.1 });
  const { ref: rightRef, isVisible: rightVisible } = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();

  const features = [
    { title: t("landing.talksLikePeople.feat1Title"), description: t("landing.talksLikePeople.feat1Desc") },
    { title: t("landing.talksLikePeople.feat2Title"), description: t("landing.talksLikePeople.feat2Desc") },
    { title: t("landing.talksLikePeople.feat3Title"), description: t("landing.talksLikePeople.feat3Desc") },
  ];

  return (
    <section className="relative overflow-hidden bg-transparent py-20 md:py-32" data-testid="talks-like-people-section">
      <div className="bg-brand-blue/[0.02] pointer-events-none absolute bottom-0 left-0 h-[400px] w-[400px] rounded-full blur-[100px]" />

      <div className="mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div ref={leftRef} className="relative">
            <div
              className="overflow-hidden rounded-2xl shadow-2xl transition-shadow duration-500 sm:rounded-3xl hover:shadow-[0_25px_60px_-15px_rgba(0,0,0,0.3)]"
              style={getRevealStyle(leftVisible, "fade-right", 0)}
            >
              <img
                src={heroVisual}
                alt=""
                className="h-auto w-full transition-transform duration-700 hover:scale-[1.02]"
              />
            </div>
            <div
              className="absolute -right-2 -bottom-4 sm:-right-4 sm:-bottom-6 lg:-right-10"
              style={getRevealStyle(leftVisible, "scale-up", 400)}
            >
              <div className="bg-card border-border hover:-translate-y-1 rounded-xl border px-5 py-4 shadow-xl transition-transform duration-300 sm:rounded-2xl sm:px-8 sm:py-6">
                <p className="font-heading text-foreground text-2xl leading-tight font-normal sm:text-3xl md:text-4xl">
                  {t("landing.talksLikePeople.cardLine1")}
                  <br />
                  {t("landing.talksLikePeople.cardLine2")}
                  <br />
                  <span className="text-brand-teal">{t("landing.talksLikePeople.cardHighlight")}</span>
                </p>
              </div>
            </div>
          </div>

          <div ref={rightRef}>
            <p className="section-label mb-4" style={getRevealStyle(rightVisible, "fade-left", 0)}>
              {t("landing.talksLikePeople.eyebrow")}
            </p>
            <h2
              className="font-heading text-foreground mb-4 text-balance text-2xl font-normal sm:text-3xl md:text-4xl"
              style={getRevealStyle(rightVisible, "fade-left", 100)}
            >
              {t("landing.talksLikePeople.title")}
            </h2>
            <p
              className="font-body text-muted-foreground mb-8 max-w-lg text-sm sm:mb-10 sm:text-base"
              style={getRevealStyle(rightVisible, "fade-left", 200)}
            >
              {t("landing.talksLikePeople.subtitle")}
            </p>

            <div className="space-y-5 sm:space-y-6">
              {features.map((feat, i) => (
                <div
                  key={feat.title}
                  className="group flex gap-4 sm:gap-5"
                  style={getRevealStyle(rightVisible, "fade-left", 300 + i * 120)}
                >
                  <div className="bg-brand-teal mt-1.5 h-3 w-3 shrink-0 rounded-full transition-transform duration-300 group-hover:scale-125" />
                  <div>
                    <h3 className="font-heading group-hover:text-brand-teal mb-1 text-base transition-colors duration-300 sm:text-lg">
                      {feat.title}
                    </h3>
                    <p className="font-body text-muted-foreground text-xs leading-relaxed sm:text-sm">{feat.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default TalksLikePeopleSection;
