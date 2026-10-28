import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { StatsSection } from "@/components/landing/StatsSection";
import { PricingSection } from "@/components/landing/PricingSection";
import { FaqSection } from "@/components/landing/FaqSection";
import { CTASection } from "@/components/landing/CTASection";
import { useTranslation } from "react-i18next";

export default function PricingMarketingPage() {
  const { t } = useTranslation();

  return (
    <MarketingPageShell
      title={t("landing.marketingPages.pricing.seoTitle")}
      description={t("landing.marketingPages.pricing.seoDescription")}
    >
      <MarketingPageHero
        eyebrow={t("landing.marketingPages.pricing.eyebrow")}
        title={t("landing.marketingPages.pricing.title")}
        subtitle={t("landing.marketingPages.pricing.subtitle")}
      />

      <section id="stats">
        <StatsSection />
      </section>

      <PricingSection />

      <FaqSection />

      <CTASection />
    </MarketingPageShell>
  );
}
