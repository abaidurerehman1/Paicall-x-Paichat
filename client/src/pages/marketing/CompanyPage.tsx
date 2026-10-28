import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { SecuritySection } from "@/components/landing/SecuritySection";
import { FaqSection } from "@/components/landing/FaqSection";
import { CTASection } from "@/components/landing/CTASection";
import { useTranslation } from "react-i18next";

export default function CompanyPage() {
  const { t } = useTranslation();

  return (
    <MarketingPageShell
      title={t("landing.marketingPages.company.seoTitle")}
      description={t("landing.marketingPages.company.seoDescription")}
    >
      <MarketingPageHero
        eyebrow={t("landing.marketingPages.company.eyebrow")}
        title={t("landing.marketingPages.company.title")}
        subtitle={t("landing.marketingPages.company.subtitle")}
      />

      <section id="security">
        <SecuritySection />
      </section>

      <FaqSection />

      <CTASection />
    </MarketingPageShell>
  );
}
