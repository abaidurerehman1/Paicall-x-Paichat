/**
 * ============================================================
 * LandingPage - Section order (top → bottom)
 * 1. Hero — value prop: AI employees for any business
 * 2. Stats — verifiable product figures
 * 3. Highlights — product pillars (workflows, real actions, knowledge)
 * 4. Modules — the live modules (shared/modules.ts)
 * 5. Steps — how it works
 * 6. Live demo — try the product
 * 7. Omnichannel — the channels an AI employee works on
 * 8. Comparison — vs alternatives
 * 9. Pricing
 * 10. FAQ — objections
 * 11. CTA — close
 *
 * Trimmed from an earlier 14-section version: "Talks like people" (voice-quality
 * pitch — folded into Highlights' framing), Integrations, Security, and Mission
 * were removed from the homepage to keep it tighter. Those components still exist
 * and are used on the marketing sub-pages (ForBusinessPage, ResourcesPage,
 * CompanyPage) — nothing was deleted, just unmounted here.
 * ============================================================
 */
import { SEOHead } from "@/components/landing/SEOHead";
import { Navbar } from "@/components/landing/Navbar";
import { HeroSection } from "@/components/landing/HeroSection";
import { StatsSection } from "@/components/landing/StatsSection";
import { HighlightsSection } from "@/components/landing/HighlightsSection";
import { ModulesSection } from "@/components/landing/ModulesSection";
import { StepsSection } from "@/components/landing/StepsSection";
import { LiveDemoSection } from "@/components/landing/LiveDemoSection";
import { OmniChannelSection } from "@/components/landing/OmniChannelSection";
import { ComparisonSection } from "@/components/landing/ComparisonSection";
import { PricingSection } from "@/components/landing/PricingSection";
import { FaqSection } from "@/components/landing/FaqSection";
import { CTASection } from "@/components/landing/CTASection";
import { Footer } from "@/components/landing/Footer";
import { McpAnnouncementPopup } from "@/components/landing/McpAnnouncementPopup";
import { useBranding } from "@/components/BrandingProvider";
import { useSeoSettings } from "@/hooks/useSeoSettings";

export default function LandingPage() {
  const { branding } = useBranding();
  const { data: seoSettings } = useSeoSettings();

  const defaultKeywords = [
    "AI employees",
    "AI agents for business",
    "AI voice agents",
    "AI phone calls",
    "WhatsApp AI",
    "AI chat widget",
    "business automation",
    "AI receptionist",
    "holiday home management",
    "AI customer service"
  ];

  const seoTitle = seoSettings?.defaultTitle || "AI Employees for Calls, Chat, Messaging and Operations";
  const seoDescription = seoSettings?.defaultDescription || branding.app_tagline || "AI employees that answer calls, website chat, WhatsApp, SMS and email, run campaigns, and keep bookings, tasks and finances moving, with your approval on what matters.";
  const seoKeywords = (seoSettings?.defaultKeywords && seoSettings.defaultKeywords.length > 0)
    ? seoSettings.defaultKeywords
    : defaultKeywords;
  const seoOgImage = seoSettings?.defaultOgImage || undefined;
  const seoCanonicalUrl = seoSettings?.canonicalBaseUrl || undefined;

  return (
    <div className="min-h-screen hero-app-bg text-foreground" data-testid="landing-page">
      <SEOHead
        title={seoTitle}
        description={seoDescription}
        canonicalUrl={seoCanonicalUrl}
        ogImage={seoOgImage}
        ogSiteName={branding.app_name}
        keywords={seoKeywords}
        twitterSite={seoSettings?.twitterHandle || undefined}
        twitterCreator={seoSettings?.twitterHandle || undefined}
        googleVerification={seoSettings?.googleVerification || undefined}
        bingVerification={seoSettings?.bingVerification || undefined}
        facebookAppId={seoSettings?.facebookAppId || undefined}
        structuredDataOrg={seoSettings?.structuredDataOrg}
        structuredDataFaq={seoSettings?.structuredDataFaq}
        structuredDataProduct={seoSettings?.structuredDataProduct}
      />

      <Navbar />

      <main>
        <HeroSection />

        <section id="stats">
          <StatsSection />
        </section>

        <section id="highlights">
          <HighlightsSection />
        </section>

        <section id="modules">
          <ModulesSection />
        </section>

        <section id="steps">
          <StepsSection />
        </section>

        <section id="demo">
          <LiveDemoSection />
        </section>

        <section id="omnichannel">
          <OmniChannelSection />
        </section>

        <section id="product">
          <ComparisonSection />
        </section>

        <PricingSection />

        <FaqSection />

        <CTASection />
      </main>

      <Footer />

      <McpAnnouncementPopup />
    </div>
  );
}
