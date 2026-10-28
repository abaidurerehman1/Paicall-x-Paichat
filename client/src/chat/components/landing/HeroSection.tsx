import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "@/chat/lib/router";
import { ArrowRight } from "lucide-react";
import { Button } from "@/chat/components/ui/button";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";
import HeroAtmosphere from "./HeroAtmosphere";
import HeroProductVisual from "./HeroProductVisual";

const BRAND = "PaiChat";
const HEADLINE =
  "AI sales agents trained on your catalog —\nready to convert every conversation.";

const TYPE_MS = 42;
const BRAND_PAUSE_MS = 280;
const HEADLINE_PAUSE_MS = 120;

const HeroSection = () => {
  const containerRef = useRef<HTMLElement>(null);
  const paraRef = useRef<HTMLParagraphElement>(null);
  const ctaRef = useRef<HTMLDivElement>(null);
  const visualRef = useRef<HTMLDivElement>(null);

  const [brandText, setBrandText] = useState("");
  const [headlineText, setHeadlineText] = useState("");
  const [phase, setPhase] = useState<"brand" | "headline" | "done">("brand");
  const reduced = prefersReducedMotion();

  // Typewriter: brand → headline, with a blinking cursor
  useEffect(() => {
    if (reduced) {
      setBrandText(BRAND);
      setHeadlineText(HEADLINE);
      setPhase("done");
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    const type = (
      full: string,
      setter: (v: string) => void,
      onDone: () => void,
      speed = TYPE_MS,
    ) => {
      let i = 0;
      const tick = () => {
        if (cancelled) return;
        i += 1;
        setter(full.slice(0, i));
        if (i < full.length) {
          timer = window.setTimeout(tick, speed);
        } else {
          onDone();
        }
      };
      timer = window.setTimeout(tick, speed);
    };

    setBrandText("");
    setHeadlineText("");
    setPhase("brand");

    type(BRAND, setBrandText, () => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        setPhase("headline");
        type(
          HEADLINE,
          setHeadlineText,
          () => {
            timer = window.setTimeout(() => {
              if (!cancelled) setPhase("done");
            }, HEADLINE_PAUSE_MS);
          },
          28,
        );
      }, BRAND_PAUSE_MS);
    }, 70);

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [reduced]);

  // Supporting content fades in on its own — not gated on the typewriter
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      const para = paraRef.current;
      const ctas = ctaRef.current ? Array.from(ctaRef.current.children) : [];
      const visual = visualRef.current;
      if (!para || !visual) return;

      if (reduced) {
        gsap.set([para, ...ctas, visual], { opacity: 1, y: 0, clearProps: "transform" });
        return;
      }

      gsap.set([para, ...ctas, visual], { opacity: 0, y: 12 });
      gsap
        .timeline({ defaults: { ease: "power3.out" } })
        .to(para, { opacity: 1, y: 0, duration: 0.5, clearProps: "transform" }, 0.15)
        .to(
          ctas,
          { opacity: 1, y: 0, duration: 0.4, stagger: 0.06, clearProps: "transform" },
          "-=0.28",
        )
        .to(visual, { opacity: 1, y: 0, duration: 0.7, clearProps: "transform" }, "-=0.22");
    }, containerRef);

    return () => ctx.revert();
  }, [reduced]);

  const showBrandCursor = phase === "brand";
  const showHeadlineCursor = phase === "headline";

  const headlineNodes = headlineText.split("\n").map((line, i, arr) => (
    <span key={i}>
      {line}
      {i < arr.length - 1 ? <br className="hidden sm:block" /> : null}
      {i < arr.length - 1 ? <span className="sm:hidden"> </span> : null}
    </span>
  ));

  return (
    <section
      id="hero"
      ref={containerRef}
      className="relative min-h-screen overflow-hidden bg-[#EDEAF8] text-[#141C25] pt-14 sm:pt-16 scroll-mt-0"
    >
      <HeroAtmosphere />

      <div className="relative flex min-h-[calc(100vh-3.5rem)] sm:min-h-[calc(100vh-4rem)] flex-col">
        <div className="container flex flex-1 flex-col justify-center px-4 sm:px-6 pt-10 pb-6 sm:pt-16 sm:pb-8">
          <div className="mx-auto w-full max-w-3xl text-center">
            <p
              className="font-hero-display text-4xl sm:text-5xl md:text-6xl font-semibold tracking-[-0.03em] text-[#141C25] min-h-[1.15em]"
              aria-label={BRAND}
            >
              {brandText}
              {showBrandCursor && (
                <span
                  className="ml-0.5 inline-block h-[0.9em] w-[3px] translate-y-[0.08em] bg-[#595EE5] align-middle animate-pulse"
                  aria-hidden
                />
              )}
            </p>

            <h1
              className="mt-5 sm:mt-6 font-hero-display text-xl sm:text-3xl md:text-[2.5rem] font-medium leading-[1.25] tracking-[-0.02em] text-[#141C25] min-h-[2.6em] sm:min-h-[2.5em]"
              aria-label={HEADLINE.replace("\n", " ")}
            >
              {headlineNodes}
              {showHeadlineCursor && (
                <span
                  className="ml-0.5 inline-block h-[0.85em] w-[2.5px] translate-y-[0.06em] bg-[#595EE5] align-middle animate-pulse"
                  aria-hidden
                />
              )}
              {phase === "done" && (
                <span
                  className="ml-0.5 inline-block h-[0.85em] w-[2.5px] translate-y-[0.06em] bg-[#595EE5]/50 align-middle animate-pulse"
                  aria-hidden
                />
              )}
            </h1>

            <p
              ref={paraRef}
              className="mx-auto mt-4 sm:mt-5 max-w-xl font-hero-body text-sm sm:text-base leading-relaxed text-[#141C25]/55 px-1"
            >
              Deploy a storefront agent that answers product questions, recommends the right
              items, and guides shoppers to purchase — around the clock.
            </p>

            <div
              ref={ctaRef}
              className="mt-7 sm:mt-9 flex flex-row flex-wrap items-center justify-center gap-3"
            >
              <Link to="/signup">
                <Button className="rounded-md bg-[#595EE5] text-white hover:bg-[#4a4fd4] px-5 sm:px-6 h-11 text-sm sm:text-[15px] font-semibold gap-2 transition-transform duration-200 hover:-translate-y-0.5">
                  Start free
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <a href="#demo">
                <Button
                  variant="outline"
                  className="rounded-md border-[#C5C2F7] bg-white/80 text-[#141C25] hover:bg-white px-5 sm:px-6 h-11 text-sm sm:text-[15px] font-semibold transition-transform duration-200 hover:-translate-y-0.5"
                >
                  See it in action
                </Button>
              </a>
            </div>
          </div>
        </div>

        <div ref={visualRef} className="w-full mt-2 sm:mt-4">
          <HeroProductVisual />
        </div>
      </div>
    </section>
  );
};

export default HeroSection;
