import { useLayoutEffect, useMemo, useRef } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "@/chat/lib/router";
import { Button } from "@/chat/components/ui/button";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

/** Deterministic star field so SSR/CSR and re-renders stay stable. */
const STAR_LAYOUT = [
  { top: "8%", left: "6%", size: 11, delay: "0s", duration: "3.2s", glow: true, glyph: "✦" },
  { top: "14%", left: "22%", size: 8, delay: "0.4s", duration: "2.6s", glow: false, glyph: "✧" },
  { top: "10%", left: "48%", size: 10, delay: "0.8s", duration: "3.8s", glow: true, glyph: "✦" },
  { top: "18%", left: "72%", size: 7, delay: "1.1s", duration: "2.9s", glow: false, glyph: "·" },
  { top: "12%", left: "88%", size: 12, delay: "0.2s", duration: "3.4s", glow: true, glyph: "✦" },
  { top: "28%", left: "12%", size: 9, delay: "1.5s", duration: "3.1s", glow: false, glyph: "✧" },
  { top: "32%", left: "35%", size: 6, delay: "0.6s", duration: "2.4s", glow: false, glyph: "·" },
  { top: "26%", left: "58%", size: 11, delay: "1.8s", duration: "3.6s", glow: true, glyph: "✦" },
  { top: "36%", left: "82%", size: 8, delay: "0.9s", duration: "2.8s", glow: false, glyph: "✧" },
  { top: "48%", left: "8%", size: 7, delay: "1.3s", duration: "3s", glow: false, glyph: "·" },
  { top: "52%", left: "28%", size: 10, delay: "0.3s", duration: "3.5s", glow: true, glyph: "✦" },
  { top: "46%", left: "62%", size: 6, delay: "2s", duration: "2.5s", glow: false, glyph: "·" },
  { top: "54%", left: "90%", size: 9, delay: "1.6s", duration: "3.2s", glow: false, glyph: "✧" },
  { top: "68%", left: "16%", size: 11, delay: "0.7s", duration: "3.7s", glow: true, glyph: "✦" },
  { top: "72%", left: "42%", size: 8, delay: "1.4s", duration: "2.7s", glow: false, glyph: "✧" },
  { top: "66%", left: "68%", size: 7, delay: "0.5s", duration: "3.1s", glow: false, glyph: "·" },
  { top: "78%", left: "84%", size: 12, delay: "1.9s", duration: "3.9s", glow: true, glyph: "✦" },
  { top: "86%", left: "10%", size: 8, delay: "1.2s", duration: "2.8s", glow: false, glyph: "✧" },
  { top: "88%", left: "38%", size: 10, delay: "0.1s", duration: "3.3s", glow: true, glyph: "✦" },
  { top: "84%", left: "58%", size: 6, delay: "2.2s", duration: "2.6s", glow: false, glyph: "·" },
  { top: "90%", left: "76%", size: 9, delay: "0.95s", duration: "3.4s", glow: false, glyph: "✧" },
  { top: "40%", left: "94%", size: 7, delay: "1.7s", duration: "2.9s", glow: false, glyph: "·" },
  { top: "60%", left: "4%", size: 8, delay: "2.1s", duration: "3.2s", glow: false, glyph: "✧" },
  { top: "22%", left: "50%", size: 5, delay: "1s", duration: "2.3s", glow: false, glyph: "·" },
] as const;

const CTASection = () => {
  const sectionRef = useRef<HTMLElement>(null);
  const stars = useMemo(() => STAR_LAYOUT, []);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) return;
      gsap.fromTo(
        "[data-cta-card]",
        { opacity: 0, y: 18, scale: 0.99 },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.9,
          ease: "power3.out",
          immediateRender: false,
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 80%",
            once: true,
          },
        },
      );
      gsap.fromTo(
        "[data-cta-inner] > *",
        { opacity: 0, y: 18 },
        {
          opacity: 1,
          y: 0,
          duration: 0.65,
          stagger: 0.1,
          ease: "power3.out",
          delay: 0.15,
          immediateRender: false,
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 80%",
            once: true,
          },
        },
      );
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  return (
    <section ref={sectionRef} className="relative overflow-hidden pt-8 sm:pt-12 pb-14 sm:pb-20">
      <div className="container relative px-4 sm:px-6">
        <div
          data-cta-card
          className="relative overflow-hidden rounded-[1.75rem] sm:rounded-[2rem] border border-[#C5C2F7]/50 shadow-[0_40px_100px_-48px_rgba(89,94,229,0.55)]"
        >
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(135deg, #595EE5 0%, #6B72F0 42%, #8B87F2 78%, #A19FF4 100%)",
            }}
          />
          <div
            className="pointer-events-none absolute inset-0 opacity-30"
            style={{
              backgroundImage:
                "radial-gradient(circle at 20% 20%, rgba(255,255,255,0.35), transparent 40%), radial-gradient(circle at 85% 75%, rgba(255,255,255,0.2), transparent 35%)",
            }}
          />
          <div className="pointer-events-none absolute -top-24 -right-16 h-64 w-64 rounded-full bg-white/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-28 -left-10 h-72 w-72 rounded-full bg-[#3D45C8]/35 blur-3xl" />

          <div className="cta-stars" aria-hidden>
            {stars.map((star, i) => (
              <span
                key={i}
                className={`cta-star${star.glow ? " cta-star--glow" : ""}`}
                style={{
                  top: star.top,
                  left: star.left,
                  fontSize: star.size,
                  animationDuration: `${star.duration}, ${Number.parseFloat(star.duration) * 1.35}s`,
                  animationDelay: `${star.delay}, ${star.delay}`,
                }}
              >
                {star.glyph}
              </span>
            ))}
          </div>

          <div
            data-cta-inner
            className="relative z-[1] px-6 py-16 sm:px-12 sm:py-20 md:py-24 text-center"
          >
            <span className="inline-flex items-center rounded-full border border-white/25 bg-white/15 px-3.5 py-1 font-hero-body text-xs font-semibold tracking-wide text-white backdrop-blur-sm">
              Start Selling Smarter
            </span>

            <h2 className="mx-auto mt-6 max-w-3xl font-hero-display text-3xl sm:text-4xl md:text-5xl font-semibold tracking-[-0.03em] text-white leading-[1.15]">
              Your Store Deserves an AI Sales Agent
            </h2>

            <p className="mx-auto mt-5 max-w-xl font-hero-body text-base sm:text-lg leading-relaxed text-white/75">
              Join 1,000+ e-commerce stores using PaiChat to boost sales, capture leads, and
              delight customers — 24/7.
            </p>

            <div className="mt-9 flex flex-row flex-wrap items-center justify-center gap-3">
              <Link to="/signup">
                <Button className="rounded-md bg-white text-[#595EE5] hover:bg-white/90 h-11 px-6 text-[15px] font-semibold gap-2 shadow-[0_12px_30px_-12px_rgba(20,28,37,0.35)] transition-transform duration-200 hover:-translate-y-0.5">
                  Create Account
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <a href="#demo">
                <Button
                  variant="outline"
                  className="rounded-md border-white/35 bg-transparent text-white hover:bg-white/10 hover:text-white h-11 px-6 text-[15px] font-semibold transition-transform duration-200 hover:-translate-y-0.5"
                >
                  Try Demo First
                </Button>
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default CTASection;
