import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/components/BrandingProvider";
import { AuthStorage } from "@/lib/auth-storage";
import { isMarketingLayoutPath } from "@/lib/marketing-paths";

export function Navbar() {
  const [location, setLocation] = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const previousOverflow = useRef<string>("");
  const { branding } = useBranding();
  const { t } = useTranslation();

  const isMarketingLayout = isMarketingLayoutPath(location);

  const navLinks = [
    { href: "/product", label: t("landing.navbar.features") },
    { href: "/for-business", label: t("landing.navbar.useCases") },
    { href: "/pricing", label: t("landing.navbar.pricing") },
    { href: "/resources", label: t("landing.navbar.integrations") },
    { href: "/company", label: t("landing.navbar.contact") },
  ];

  const navLinksHome = [
    { href: "/product", label: t("landing.navbar.product") },
    { href: "/pricing", label: t("landing.navbar.pricing") },
    { href: "/for-business", label: t("landing.navbar.forBusiness") },
    { href: "/resources", label: t("landing.navbar.resources") },
    { href: "/company", label: t("landing.navbar.company") },
  ];
  
  // All marketing pages now render on a permanently dark background, so the
  // navbar always uses the light-colored logo/text variant regardless of
  // route or scroll position.
  const resolveLogo = () => {
    return branding.logo_url_dark || branding.logo_url || branding.logo_url_light;
  };

  const currentLogo = resolveLogo();
  const centerNavLinks = isMarketingLayout ? navLinksHome : navLinks;
  const isAuthenticated = AuthStorage.isAuthenticated();
  const isAdmin = AuthStorage.isAdmin();

  const restoreBodyOverflow = useCallback(() => {
    document.body.style.overflow = previousOverflow.current || "unset";
  }, []);

  const lockBodyOverflow = useCallback(() => {
    previousOverflow.current = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Preload logo images to avoid flicker
  useEffect(() => {
    if (currentLogo) {
      const img = new Image();
      img.src = currentLogo;
    }
    // Also preload alternate logos
    if (branding.logo_url_dark) {
      const img = new Image();
      img.src = branding.logo_url_dark;
    }
    if (branding.logo_url_light) {
      const img = new Image();
      img.src = branding.logo_url_light;
    }
  }, [currentLogo, branding.logo_url_dark, branding.logo_url_light]);

  useEffect(() => {
    if (isMobileMenuOpen) {
      setIsMobileMenuOpen(false);
    }
  }, [location]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        mobileMenuRef.current &&
        !mobileMenuRef.current.contains(event.target as Node)
      ) {
        setIsMobileMenuOpen(false);
      }
    };

    if (isMobileMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      lockBodyOverflow();
    } else {
      restoreBodyOverflow();
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      restoreBodyOverflow();
    };
  }, [isMobileMenuOpen, lockBodyOverflow, restoreBodyOverflow]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMobileMenuOpen(false);
      }
    };

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, []);

  const handleNavClick = (href: string) => {
    setIsMobileMenuOpen(false);
    setLocation(href);
  };

  const handleSignIn = () => {
    setIsMobileMenuOpen(false);
    if (isAuthenticated) {
      window.location.href = isAdmin ? "/admin" : "/app";
    } else {
      setLocation("/login");
    }
  };

  const handleTryForFree = () => {
    setIsMobileMenuOpen(false);
    if (isAuthenticated) {
      window.location.href = isAdmin ? "/admin" : "/app";
    } else {
      setLocation("/register");
    }
  };

  const navSurfaceClass = isScrolled
    ? "border-b border-white/10 bg-slate-950/80 backdrop-blur-xl shadow-sm"
    : "border-b border-transparent bg-transparent";

  return (
    <nav
      className={`fixed top-0 w-full z-50 transition-all duration-300 ${navSurfaceClass}`}
      data-testid="navbar"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-4">
          <motion.a
            href="/"
            className="flex items-center gap-2.5"
            whileHover={{ scale: 1.02 }}
            transition={{ type: "spring", stiffness: 400 }}
            data-testid="link-logo"
            onClick={(e) => {
              e.preventDefault();
              setLocation("/");
            }}
          >
            {currentLogo && (
              <motion.img
                src={currentLogo}
                alt={branding.app_name || "Logo"}
                className="h-12 w-auto max-w-[210px] object-contain"
                whileHover={{ scale: 1.05 }}
                transition={{ type: "spring", stiffness: 400 }}
                data-testid="img-logo"
              />
            )}
          </motion.a>

          <div className="hidden lg:flex flex-1 items-center justify-center gap-0.5 xl:gap-1">
            {centerNavLinks.map((link) => (
              <motion.a
                key={link.href}
                href={link.href}
                className="px-2.5 py-2 text-sm font-medium rounded-lg transition-all xl:px-3 text-white/85 hover:bg-white/10 hover:text-white"
                whileHover={{ y: -1 }}
                transition={{ type: "spring", stiffness: 400 }}
                data-testid={`link-nav-${link.label.toLowerCase().replace(/\s+/g, "-")}`}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(link.href);
                }}
              >
                {link.label}
              </motion.a>
            ))}
          </div>

          <div className="hidden lg:flex items-center gap-2 shrink-0">
            {isMarketingLayout ? (
              <>
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="px-2 text-sm font-medium transition text-white/90 hover:text-white"
                  data-testid="button-nav-signin"
                >
                  {t("landing.navbar.login")}
                </button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setLocation("/contact-sales");
                  }}
                  className="rounded-full px-5 border-white/35 bg-transparent text-white hover:bg-white/10"
                  data-testid="button-nav-contact-sales"
                >
                  {t("landing.navbar.contactSales")}
                </Button>
                <Button
                  type="button"
                  onClick={handleTryForFree}
                  className="rounded-full bg-gradient-to-r from-blue-600 via-blue-500 to-blue-600 px-5 font-semibold text-white shadow-sm hover:from-blue-500 hover:via-blue-400 hover:to-blue-500"
                  data-testid="button-nav-signup"
                >
                  {t("landing.navbar.tryForFree")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  onClick={handleSignIn}
                  data-testid="button-nav-signin"
                  className="bg-teal-500 hover:bg-teal-600 text-white font-medium rounded-full px-6"
                >
                  {t("landing.navbar.login")}
                </Button>
              </>
            )}
          </div>

          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden text-white hover:bg-white/10"
            onClick={() => setIsMobileMenuOpen(true)}
            data-testid="button-mobile-menu-open"
            aria-label="Open menu"
          >
            <Menu className="h-6 w-6" />
          </Button>
        </div>
      </div>

      <AnimatePresence>
        {isMobileMenuOpen && (
          <>
            <motion.div
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              data-testid="mobile-menu-overlay"
            />

            <motion.div
              ref={mobileMenuRef}
              className="fixed top-0 right-0 bottom-0 w-full max-w-sm h-screen min-h-screen z-50 lg:hidden shadow-2xl border-l border-white/10 bg-slate-950"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              data-testid="mobile-menu"
            >
              <div className="flex flex-col h-screen min-h-screen bg-slate-950">
                <div className="shrink-0 flex items-center justify-between h-16 px-4 border-b border-white/10 bg-slate-950">
                  <div className="flex items-center gap-2.5">
                    {currentLogo && (
                      <img
                        src={currentLogo}
                        alt={branding.app_name || "Logo"}
                        className="h-11 w-auto max-w-[190px] object-contain"
                        data-testid="img-mobile-logo"
                      />
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-slate-300 hover:bg-white/10 hover:text-white"
                    onClick={() => setIsMobileMenuOpen(false)}
                    data-testid="button-mobile-menu-close"
                    aria-label="Close menu"
                  >
                    <X className="h-6 w-6" />
                  </Button>
                </div>

                <nav className="flex-1 overflow-y-auto px-4 py-4 bg-slate-950">
                  <div className="flex flex-col gap-1">
                    {(isMarketingLayout ? navLinksHome : navLinks).map((link) => (
                      <a
                        key={link.href}
                        href={link.href}
                        className="block text-base font-medium py-3 px-4 rounded-xl transition-all text-slate-300 hover:text-white hover:bg-white/10"
                        data-testid={`link-mobile-${link.label.toLowerCase().replace(/\s+/g, "-")}`}
                        onClick={(e) => {
                          e.preventDefault();
                          handleNavClick(link.href);
                        }}
                      >
                        {link.label}
                      </a>
                    ))}
                  </div>
                </nav>

                <div className="shrink-0 space-y-3 border-t border-white/10 bg-slate-950 p-3">
                  {isMarketingLayout ? (
                    <>
                      <Button
                        variant="ghost"
                        className="w-full justify-center text-slate-300 hover:bg-white/10 hover:text-white"
                        onClick={handleSignIn}
                        data-testid="button-mobile-signin"
                      >
                        {t("landing.navbar.login")}
                      </Button>
                      <Button
                        variant="outline"
                        className="w-full justify-center rounded-full border-white/20 bg-transparent text-slate-200 hover:bg-white/10"
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          setLocation("/contact-sales");
                        }}
                      >
                        {t("landing.navbar.contactSales")}
                      </Button>
                      <Button
                        className="w-full justify-center rounded-full bg-gradient-to-r from-blue-600 via-blue-500 to-blue-600 font-semibold text-white hover:from-blue-500 hover:via-blue-400 hover:to-blue-500"
                        onClick={handleTryForFree}
                      >
                        {t("landing.navbar.tryForFree")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      className="w-full justify-center h-10 bg-teal-500 hover:bg-teal-600 text-white font-medium rounded-full"
                      onClick={handleSignIn}
                      data-testid="button-mobile-signin"
                    >
                      {t("landing.navbar.login")}
                    </Button>
                  )}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </nav>
  );
}

export default Navbar;
