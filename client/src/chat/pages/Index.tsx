import { useEffect, useLayoutEffect, useRef } from "react";
import { toPlatformPath, useLocation, useNavigate } from "@/chat/lib/router";
import LandingHeader from "@/chat/components/landing/LandingHeader";
import HeroSection from "@/chat/components/landing/HeroSection";
import SocialProof from "@/chat/components/landing/SocialProof";
import StatsSection from "@/chat/components/landing/StatsSection";
import HowItWorks from "@/chat/components/landing/HowItWorks";
import FeatureSpotlight from "@/chat/components/landing/FeatureSpotlight";
import DemoChat from "@/chat/components/landing/DemoChat";
import PricingSection from "@/chat/components/landing/PricingSection";
import Testimonials from "@/chat/components/landing/Testimonials";
import CTASection from "@/chat/components/landing/CTASection";
import Footer from "@/chat/components/landing/Footer";
import { useWow } from "@/chat/hooks/use-wow";

type HomeLocationState = { scrollTo?: string } | null;

const SECTION_IDS = [
  "hero",
  "how-it-works",
  "features",
  "demo",
  "pricing",
  "testimonials",
] as const;

const Index = () => {
  useWow();
  const location = useLocation();
  const navigate = useNavigate();
  const pendingScroll = useRef(false);

  useLayoutEffect(() => {
    if ("scrollRestoration" in history) {
      history.scrollRestoration = "manual";
    }

    const stateId = (location.state as HomeLocationState)?.scrollTo;
    const hashId = location.hash.replace(/^#/, "");
    const id = stateId || hashId;

    if (!id || id === "hero") {
      if (id === "hero") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      return;
    }

    pendingScroll.current = true;
    const t = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({
        behavior: stateId ? "smooth" : "auto",
        block: "start",
      });
      pendingScroll.current = false;
      if (stateId) {
        navigate({ pathname: "/", hash: stateId }, { replace: true, state: null });
      }
    }, stateId ? 80 : 40);

    return () => window.clearTimeout(t);
  }, [location.key, location.hash, location.state, navigate]);

  // Sync URL hash to the section in view so refresh reopens the same place.
  useEffect(() => {
    const elements = SECTION_IDS.map((sid) => document.getElementById(sid)).filter(
      (el): el is HTMLElement => !!el,
    );
    if (!elements.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (pendingScroll.current) return;

        const best = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (!best?.target.id) return;

        const sid = best.target.id;
        const home = toPlatformPath("/");
        const next = sid === "hero" ? home : `${home}#${sid}`;
        const current =
          window.location.pathname + (window.location.hash || "");

        if (current === next || (sid === "hero" && !window.location.hash && window.location.pathname === home)) {
          return;
        }

        window.history.replaceState(null, "", next);
      },
      {
        root: null,
        rootMargin: "-35% 0px -45% 0px",
        threshold: [0.1, 0.25, 0.5, 0.75],
      },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-screen bg-[#FBFAFF]">
      <LandingHeader />
      <HeroSection />
      <div className="bg-[#FBFAFF]">
        <SocialProof />
        <StatsSection />
        <HowItWorks />
        <FeatureSpotlight />
        <DemoChat />
        <PricingSection />
        <Testimonials />
        <CTASection />
      </div>
      <Footer />
    </div>
  );
};

export default Index;
