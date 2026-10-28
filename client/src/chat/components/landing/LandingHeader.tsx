import { useEffect, useState } from "react";
import { Link, toPlatformPath, useLocation, useNavigate } from "@/chat/lib/router";
import { AnimatePresence, motion } from "framer-motion";
import { Menu, X } from "lucide-react";
import { Button } from "@/chat/components/ui/button";

const productLinks = [
  { label: "Home", scrollTo: "hero" },
  { label: "Product", scrollTo: "features" },
  { label: "API's", to: "/api-reference" },
  { label: "Software", to: "/integrations" },
  { label: "Developers", to: "/docs" },
] as const;

const LandingHeader = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth >= 768) setMobileOpen(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const goToSection = (id: string) => {
    setMobileOpen(false);
    if (location.pathname === "/") {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      window.history.replaceState(null, "", id === "hero" ? toPlatformPath("/") : `${toPlatformPath("/")}#${id}`);
      return;
    }
    navigate(id === "hero" ? "/" : { pathname: "/", hash: id });
  };

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled
          ? "border-b border-[#E0DCF2] bg-[#FBFAFF]/95 shadow-[0_8px_24px_-12px_rgba(20,28,37,0.12)] backdrop-blur-md"
          : "border-b border-transparent bg-transparent"
      }`}
    >
      <div className="container flex h-14 sm:h-16 items-center justify-between gap-3">
        <Link to="/" className="flex items-center gap-2.5 shrink-0">
          <img src="/chat-assets/logo.png" alt="PaiChat" className="h-7 w-7 sm:h-8 sm:w-8 rounded object-contain" />
          <span className="font-hero-display text-base sm:text-[17px] font-semibold tracking-tight text-[#141C25]">
            PaiChat
          </span>
        </Link>

        <nav className="hidden md:flex items-center gap-6 lg:gap-8 text-sm font-medium text-[#141C25]">
          {productLinks.map((link) =>
            "scrollTo" in link ? (
              <button
                key={link.label}
                type="button"
                onClick={() => goToSection(link.scrollTo)}
                className="hover:text-[#595EE5] transition-colors whitespace-nowrap"
              >
                {link.label}
              </button>
            ) : (
              <Link key={link.label} to={link.to} className="hover:text-[#595EE5] transition-colors whitespace-nowrap">
                {link.label}
              </Link>
            ),
          )}
        </nav>

        <div className="hidden md:flex items-center gap-4 lg:gap-5 shrink-0">
          <Link
            to="/login"
            className="text-sm font-medium text-[#141C25] hover:text-[#595EE5] transition-colors whitespace-nowrap"
          >
            Log in
          </Link>
          <Link to="/signup">
            <Button className="rounded-md bg-[#595EE5] text-white hover:bg-[#4a4fd4] px-3 lg:px-4 h-9 text-sm font-semibold">
              Get Started
            </Button>
          </Link>
        </div>

        <button
          className="md:hidden text-[#141C25] p-1 shrink-0"
          onClick={() => setMobileOpen((o) => !o)}
          aria-label="Toggle menu"
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className={`md:hidden border-t overflow-hidden ${
              scrolled
                ? "border-[#E0DCF2] bg-[#FBFAFF]"
                : "border-[#E0DCF2] bg-[#EDEAF8]/95 backdrop-blur-md"
            }`}
          >
            <nav className="container flex flex-col gap-1 py-4 max-h-[calc(100vh-3.5rem)] overflow-y-auto">
              {productLinks.map((link) =>
                "scrollTo" in link ? (
                  <button
                    key={link.label}
                    type="button"
                    className="text-left text-sm font-medium text-[#141C25] py-2.5"
                    onClick={() => goToSection(link.scrollTo)}
                  >
                    {link.label}
                  </button>
                ) : (
                  <Link
                    key={link.label}
                    to={link.to}
                    className="text-sm font-medium text-[#141C25] py-2.5"
                    onClick={() => setMobileOpen(false)}
                  >
                    {link.label}
                  </Link>
                ),
              )}
              <div className="h-px bg-[#EAE7FE] my-2" />
              <div className="flex flex-col gap-2 pt-1">
                <Link to="/login" onClick={() => setMobileOpen(false)}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full rounded-md border-[#C5C2F7] bg-white text-[#141C25]"
                  >
                    Log in
                  </Button>
                </Link>
                <Link to="/signup" onClick={() => setMobileOpen(false)}>
                  <Button size="sm" className="w-full rounded-md bg-[#595EE5] text-white hover:bg-[#4a4fd4]">
                    Get Started
                  </Button>
                </Link>
              </div>
            </nav>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};

export default LandingHeader;
