import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { Link } from "wouter";
import { useTranslation } from "react-i18next";

export function CTASection() {
  const { ref, isVisible } = useScrollReveal({ threshold: 0.2 });
  const { t } = useTranslation();

  return (
    <section className="relative overflow-hidden bg-transparent py-20 md:py-32" ref={ref} data-testid="cta-section">
      <div className="bg-brand-blue/[0.05] pointer-events-none absolute top-1/3 left-1/4 h-[300px] w-[300px] rounded-full blur-[100px] sm:h-[400px] sm:w-[400px]" />
      <div className="bg-brand-teal/[0.04] pointer-events-none absolute right-1/4 bottom-1/3 h-[200px] w-[200px] rounded-full blur-[80px] sm:h-[300px] sm:w-[300px]" />

      {[...Array(4)].map((_, i) => (
        <div
          key={i}
          className="bg-brand-blue/20 absolute hidden h-1.5 w-1.5 rounded-full sm:block"
          style={{
            top: `${25 + i * 15}%`,
            left: `${15 + i * 20}%`,
            animation: `float ${7 + i}s ease-in-out infinite ${i * 0.5}s`,
          }}
        />
      ))}

      <div className="relative z-10 mx-auto max-w-3xl px-5 text-center sm:px-6 lg:px-8">
        <h2
          className="font-heading text-hero-foreground mb-5 text-balance text-3xl leading-[1.05] font-normal sm:mb-6 sm:text-4xl md:text-5xl lg:text-6xl"
          style={getRevealStyle(isVisible, "clip-up", 0)}
          data-testid="cta-headline"
        >
          {t("landing.ctaBlock.title")}
        </h2>
        <p
          className="font-body text-hero-muted mx-auto mb-8 max-w-lg text-pretty text-base sm:mb-12 sm:text-lg md:text-xl"
          style={getRevealStyle(isVisible, "fade-up", 200)}
          data-testid="cta-subheadline"
        >
          {t("landing.ctaBlock.subtitle")}
        </p>
        <div
          className="flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4"
          style={getRevealStyle(isVisible, "scale-up", 400)}
        >
          <Button
            variant="hero"
            size="xl"
            className="hover:shadow-[0_0_60px_hsl(0_0%_100%/0.15)] w-full min-w-[180px] gap-2 rounded-full shadow-[0_0_40px_hsl(0_0%_100%/0.08)] transition-all duration-500 sm:w-auto sm:min-w-[200px]"
            asChild
          >
            <Link href="/register" data-testid="button-cta-get-started">
              {t("landing.ctaBlock.primary")} <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button variant="hero-outline" size="xl" className="w-full min-w-[180px] rounded-full sm:w-auto sm:min-w-[200px]" asChild>
            <Link href="/#omnichannel">{t("landing.ctaBlock.secondary")}</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

export default CTASection;
