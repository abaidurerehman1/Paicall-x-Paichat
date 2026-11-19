import { useRef } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import { useReducedMotion } from "framer-motion";
import Ribbons from "@/components/landing/Ribbons";
import ScrollReveal from "@/components/landing/ScrollReveal";
import TargetCursor from "@/components/landing/TargetCursor";
import { AuthStorage } from "@/lib/auth-storage";
import { useBranding } from "@/components/BrandingProvider";

export function MissionSection() {
  const sectionRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion() ?? false;
  const isAuthenticated = AuthStorage.isAuthenticated();
  const isAdmin = AuthStorage.isAdmin();
  const dashboardHref = isAuthenticated ? (isAdmin ? "/admin" : "/app") : "/register";
  const { branding } = useBranding();
  const appName = branding.app_name || "Atlas AI";

  return (
    <section
      ref={sectionRef}
      className="relative isolate overflow-hidden bg-brand-navy py-24 md:py-36"
      data-testid="mission-section"
    >
      {!reducedMotion && (
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <Ribbons
            colors={["#3b82f6", "#14b8a6", "#60a5fa"]}
            baseThickness={26}
            speedMultiplier={0.45}
            maxAge={450}
            enableFade
            enableShaderEffect={false}
          />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-brand-navy via-transparent to-brand-navy/40" />

      <div className="relative mx-auto max-w-4xl px-5 text-center sm:px-6 lg:px-8">
        <p className="font-body mb-6 text-xs font-semibold tracking-[0.2em] text-brand-teal uppercase">
          Our Mission
        </p>

        <ScrollReveal
          containerClassName="mb-10"
          textClassName="font-heading text-2xl font-normal text-white sm:text-3xl md:text-4xl"
          baseOpacity={0.15}
          baseRotation={0}
          enableBlur
          blurStrength={3}
        >
          {`Every call a business misses is a customer somewhere else. We built ${appName} so no call goes unanswered, no lead goes cold, and no conversation is ever left to chance.`}
        </ScrollReveal>

        <div className="flex flex-wrap items-center justify-center gap-4">
          <Button
            variant="hero"
            size="xl"
            className="cursor-target rounded-full"
            asChild
          >
            <Link href={dashboardHref} data-testid="button-mission-cta">
              Start Building Free
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button
            variant="outline"
            size="xl"
            className="cursor-target rounded-full border-white/20 bg-transparent text-white hover:bg-white/10"
            asChild
          >
            <Link href="/contact-sales" data-testid="button-mission-contact">
              Talk to Sales
            </Link>
          </Button>
        </div>
      </div>

      {!reducedMotion && <TargetCursor containerRef={sectionRef} cursorColor="#ffffff" cursorColorOnTarget="#14b8a6" spinDuration={2.5} />}
    </section>
  );
}

export default MissionSection;
