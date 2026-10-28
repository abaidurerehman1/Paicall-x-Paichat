import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { OmniChannelSection } from "@/components/landing/OmniChannelSection";
import { TalksLikePeopleSection } from "@/components/landing/TalksLikePeopleSection";
import { CTASection } from "@/components/landing/CTASection";
import { useTranslation } from "react-i18next";

export default function ForBusinessPage() {
  const { t } = useTranslation();

  return (
    <MarketingPageShell
      title={t("landing.marketingPages.forBusiness.seoTitle")}
      description={t("landing.marketingPages.forBusiness.seoDescription")}
    >
      <MarketingPageHero
        eyebrow={t("landing.marketingPages.forBusiness.eyebrow")}
        title={t("landing.marketingPages.forBusiness.title")}
        subtitle={t("landing.marketingPages.forBusiness.subtitle")}
      />

      <section id="omnichannel">
        <OmniChannelSection />
      </section>

      <section id="talks-like-people">
        <TalksLikePeopleSection />
      </section>

      <CTASection />
    </MarketingPageShell>
  );
}
