import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { StatsSection } from "@/components/landing/StatsSection";
import { HighlightsSection } from "@/components/landing/HighlightsSection";
import { StepsSection } from "@/components/landing/StepsSection";
import { LiveDemoSection } from "@/components/landing/LiveDemoSection";
import { ComparisonSection } from "@/components/landing/ComparisonSection";
import { CTASection } from "@/components/landing/CTASection";
import { useTranslation } from "react-i18next";

export default function ProductPage() {
  const { t } = useTranslation();

  return (
    <MarketingPageShell
      title={t("landing.marketingPages.product.seoTitle")}
      description={t("landing.marketingPages.product.seoDescription")}
    >
      <MarketingPageHero
        eyebrow={t("landing.marketingPages.product.eyebrow")}
        title={t("landing.marketingPages.product.title")}
        subtitle={t("landing.marketingPages.product.subtitle")}
      />

      <section id="stats">
        <StatsSection />
      </section>

      <section id="highlights">
        <HighlightsSection />
      </section>

      <section id="steps">
        <StepsSection />
      </section>

      <section id="demo">
        <LiveDemoSection />
      </section>

      <section id="product">
        <ComparisonSection />
      </section>

      <CTASection />
    </MarketingPageShell>
  );
}
