import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { HighlightsSection } from "@/components/landing/HighlightsSection";
import { IntegrationsGrid } from "@/components/landing/IntegrationsGrid";
import { SecuritySection } from "@/components/landing/SecuritySection";
import { CTASection } from "@/components/landing/CTASection";
import { useTranslation } from "react-i18next";

export default function ResourcesPage() {
  const { t } = useTranslation();

  return (
    <MarketingPageShell
      title={t("landing.marketingPages.resources.seoTitle")}
      description={t("landing.marketingPages.resources.seoDescription")}
    >
      <MarketingPageHero
        eyebrow={t("landing.marketingPages.resources.eyebrow")}
        title={t("landing.marketingPages.resources.title")}
        subtitle={t("landing.marketingPages.resources.subtitle")}
      />

      <section id="highlights">
        <HighlightsSection />
      </section>

      <section id="integrations">
        <IntegrationsGrid />
      </section>

      <section id="security">
        <SecuritySection />
      </section>

      <CTASection />
    </MarketingPageShell>
  );
}
