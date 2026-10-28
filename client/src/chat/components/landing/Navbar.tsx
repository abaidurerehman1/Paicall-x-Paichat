import { useState, useEffect } from "react";
import { Button } from "@/chat/components/ui/button";
import { Menu, X, Sparkles, Sun, Moon } from "lucide-react";
import { Link, useNavigate } from "@/chat/lib/router";
import { motion, AnimatePresence } from "framer-motion";
import { useTheme } from "@/chat/hooks/use-theme";

const navLinks = [
  { label: "Home", scrollTo: "hero" },
  { label: "Features", scrollTo: "features" },
  { label: "How It Works", scrollTo: "how-it-works" },
  { label: "Pricing", scrollTo: "pricing" },
  { label: "Testimonials", scrollTo: "testimonials" },
];

const Navbar = () => {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const goToSection = (id: string) => {
    setMobileOpen(false);
    navigate(id === "hero" ? "/" : { pathname: "/", hash: id });
  };

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-500 ${
        scrolled ? "glass-strong shadow-lg shadow-background/50" : "bg-transparent"
      }`}
    >
      <div className="container flex h-16 items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5 font-display font-bold text-xl text-foreground">
          <img src="/chat-assets/logo.png" alt="PaiChat" className="h-8 w-8 rounded-lg" />
          PaiChat
        </Link>

        <nav className="hidden md:flex items-center gap-1 rounded-full border border-border/60 bg-secondary/50 backdrop-blur-xl px-2 py-1.5">
          {navLinks.map((link) => (
            <button
              key={link.scrollTo}
              type="button"
              onClick={() => goToSection(link.scrollTo)}
              className="text-sm font-medium text-muted-foreground hover:text-foreground px-4 py-1.5 rounded-full hover:bg-secondary transition-all duration-200"
            >
              {link.label}
            </button>
          ))}
        </nav>

        <div className="hidden md:flex items-center gap-3">
          <Button
            id="landing-theme-toggle"
            data-testid="landing-theme-toggle"
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link to="/login">Log in</Link>
          </Button>
          <Button size="sm" variant="hero" asChild>
            <Link to="/signup" className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              Get Started
            </Link>
          </Button>
        </div>

        <button
          className="md:hidden text-foreground"
          onClick={() => setMobileOpen(!mobileOpen)}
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
            className="md:hidden glass-strong border-t border-border/50 overflow-hidden"
          >
            <nav className="container flex flex-col gap-3 py-4">
              {navLinks.map((link) => (
                <button
                  key={link.scrollTo}
                  type="button"
                  className="text-left text-sm font-medium text-muted-foreground hover:text-foreground py-1.5"
                  onClick={() => goToSection(link.scrollTo)}
                >
                  {link.label}
                </button>
              ))}
              <div className="flex flex-col gap-2 pt-2 border-t border-border/50">
                <Button
                  id="landing-theme-toggle-mobile"
                  data-testid="landing-theme-toggle-mobile"
                  variant="ghost"
                  size="sm"
                  onClick={toggleTheme}
                >
                  {theme === "dark" ? (
                    <><Sun className="h-4 w-4 mr-1" /> Light mode</>
                  ) : (
                    <><Moon className="h-4 w-4 mr-1" /> Dark mode</>
                  )}
                </Button>
                <Button variant="ghost" size="sm" asChild><Link to="/login">Log in</Link></Button>
                <Button size="sm" variant="hero" asChild><Link to="/signup">Get Started</Link></Button>
              </div>
            </nav>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};

export default Navbar;
