import { SEOHead } from "@/components/landing/SEOHead";
import { Navbar } from "@/components/landing/Navbar";
import { Footer } from "@/components/landing/Footer";
import { useBranding } from "@/components/BrandingProvider";
import { useSeoSettings } from "@/hooks/useSeoSettings";

type MarketingPageShellProps = {
  children: React.ReactNode;
  title: string;
  description: string;
  keywords?: string[];
};

export function MarketingPageShell({ children, title, description, keywords }: MarketingPageShellProps) {
  const { branding } = useBranding();
  const { data: seoSettings } = useSeoSettings();

  const seoKeywords =
    keywords && keywords.length > 0
      ? keywords
      : seoSettings?.defaultKeywords && seoSettings.defaultKeywords.length > 0
        ? seoSettings.defaultKeywords
        : undefined;

  return (
    <div className="min-h-screen hero-app-bg text-foreground" data-testid="marketing-shell">
      <SEOHead
        title={title}
        description={description}
        canonicalUrl={seoSettings?.canonicalBaseUrl || undefined}
        ogImage={seoSettings?.defaultOgImage || undefined}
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
      <main>{children}</main>
      <Footer />
    </div>
  );
}
