import { Link } from "wouter";
import { useTranslation } from "react-i18next";
import { useBranding } from "@/components/BrandingProvider";

type FooterLinkItem = { label: string; href: string; external?: boolean };

function FooterNavLink({ item, className }: { item: FooterLinkItem; className: string }) {
  if (item.external || item.href.startsWith("http")) {
    return (
      <a href={item.href} className={className} target="_blank" rel="noopener noreferrer">
        {item.label}
      </a>
    );
  }
  if (item.href.includes("#")) {
    return (
      <a href={item.href} className={className}>
        {item.label}
      </a>
    );
  }
  return (
    <Link href={item.href} className={className}>
      {item.label}
    </Link>
  );
}

export function Footer() {
  const { t } = useTranslation();
  const { branding } = useBranding();

  // Every link below points at a route that actually exists in PublicRouter (App.tsx).
  // These previously all collapsed onto six generic pages — e.g. "Careers" and "Changelog"
  // both landed on /company — so each column now has its own real destination.
  const productColumn: FooterLinkItem[] = [
    { label: t("footer.voiceAgent"), href: "/product/voice-agent" },
    { label: t("footer.chatAgent"), href: "/product/chat-agent" },
    { label: t("footer.smsAgent"), href: "/product/sms-agent" },
    { label: t("footer.api"), href: "/product/api" },
    { label: t("nav.pricing"), href: "/pricing" },
    { label: t("footer.integrations"), href: "/integrations" },
  ];

  const forBusinessColumn: FooterLinkItem[] = [
    { label: t("footer.healthcare"), href: "/for-business/healthcare" },
    { label: t("footer.insurance"), href: "/for-business/insurance" },
    { label: t("footer.realEstate"), href: "/for-business/real-estate" },
    { label: t("footer.financialServices"), href: "/for-business/financial-services" },
    { label: t("footer.ecommerce"), href: "/for-business/ecommerce" },
    { label: t("footer.automotive"), href: "/for-business/automotive" },
  ];

  const resourcesColumn: FooterLinkItem[] = [
    { label: t("footer.documentation"), href: "/docs" },
    { label: t("footer.apiReference"), href: "/api-reference" },
    { label: t("footer.blog"), href: "/blog" },
    { label: t("footer.caseStudies"), href: "/case-studies" },
    { label: t("footer.changelog"), href: "/changelog" },
    { label: t("footer.status"), href: "/status" },
  ];

  const companyColumn: FooterLinkItem[] = [
    { label: t("footer.aboutUs"), href: "/about" },
    { label: t("footer.careers"), href: "/careers" },
    { label: t("footer.contact"), href: "/contact" },
    { label: t("footer.partners"), href: "/partners" },
    { label: t("footer.security"), href: "/security" },
    { label: t("footer.privacyPolicy"), href: "/privacy" },
  ];

  const footerLinks = [
    { heading: t("footer.product"), links: productColumn },
    { heading: t("footer.forBusiness"), links: forBusinessColumn },
    { heading: t("footer.resourcesHeading"), links: resourcesColumn },
    { heading: t("footer.companyHeading"), links: companyColumn },
  ];

  const socialItems: { label: string; href: string | null }[] = [
    { label: t("footer.twitter"), href: branding.social_twitter_url || null },
    { label: t("footer.linkedIn"), href: branding.social_linkedin_url || null },
    { label: t("footer.gitHub"), href: branding.social_github_url || null },
  ];

  const linkClass =
    "text-sm font-body transition-colors duration-200 text-[hsl(215_16%_45%)] hover:text-hero-foreground";

  return (
    <footer
      className="border-t border-white/10 bg-transparent py-12 text-[hsl(215_16%_40%)] sm:py-16 lg:py-20"
      data-testid="footer"
    >
      <div className="mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-16 grid grid-cols-2 gap-10 md:grid-cols-3 lg:grid-cols-5">
          <div className="col-span-2 md:col-span-1">
            <Link href="/" className="mb-5 flex items-center gap-2.5">
              {branding.logo_url_dark ? (
                <img
                  src={branding.logo_url_dark}
                  alt={branding.app_name || ""}
                  className="h-8 w-auto max-w-[160px] object-contain"
                  data-testid="img-footer-logo"
                />
              ) : (
                <>
                  <div className="relative h-7 w-7">
                    <div className="from-brand-blue to-brand-teal absolute inset-0 rounded-md bg-gradient-to-br" />
                    <svg viewBox="0 0 32 32" className="relative h-7 w-7 text-white" fill="none" aria-hidden>
                      <path
                        d="M10 20V12L16 8L22 12V20L16 24L10 20Z"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        fill="currentColor"
                        fillOpacity="0.2"
                      />
                      <circle cx="16" cy="16" r="3" fill="currentColor" />
                    </svg>
                  </div>
                  <span className="font-body text-hero-foreground text-base font-bold">{branding.app_name}</span>
                </>
              )}
            </Link>
            <p className="font-body max-w-[240px] text-sm leading-relaxed">{t("footer.tagline")}</p>
          </div>

          {footerLinks.map((col) => (
            <div key={col.heading}>
              <h4 className="font-body text-hero-foreground mb-4 text-sm font-semibold">{col.heading}</h4>
              <ul className="space-y-2.5">
                {col.links.map((item) => (
                  <li key={`${col.heading}-${item.label}`}>
                    <FooterNavLink item={item} className={linkClass} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="flex flex-col items-center justify-between gap-4 border-t border-white/10 pt-8 sm:flex-row">
          <div className="flex flex-col items-center gap-1 sm:items-start">
            <p className="font-body text-xs" data-testid="text-copyright">
              © {new Date().getFullYear()} {branding.app_name}. {t("footer.rights")}
            </p>
            {branding.legal_notice && (
              <p className="font-body text-center text-xs sm:text-left" data-testid="text-legal-notice">
                {branding.legal_notice}
              </p>
            )}
            <p className="font-body text-xs opacity-70" data-testid="text-powered-by">
              Powered by Paisol Technology
            </p>
          </div>
          <div className="flex items-center gap-6">
            {socialItems
              .filter((s) => s.href)
              .map((s) => (
                <a
                  key={s.label}
                  href={s.href!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-body text-xs transition-colors hover:text-hero-foreground"
                  data-testid={`link-footer-${s.label.toLowerCase().replace(/\s+/g, "-")}`}
                >
                  {s.label}
                </a>
              ))}
          </div>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
