import { useEffect, useState, useRef, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { useTranslation } from "react-i18next";
import { AuthStorage } from "@/lib/auth-storage";
import { TextLoop } from "@/components/landing/TextLoop";
import { cn } from "@/lib/utils";
import heroOrb from "@/assets/hero-orb.png";

const STAR_COUNT = 72;

function HeroStarfield({ reduced }: { reduced: boolean }) {
  const stars = useMemo(
    () =>
      Array.from({ length: STAR_COUNT }, (_, i) => {
        const seed = i * 7919;
        return {
          left: `${(seed % 97) + 1}%`,
          top: `${((seed * 7) % 93) + 3}%`,
          opacity: 0.12 + (i % 7) * 0.1,
          size: i % 4 === 0 ? 2 : 1,
          delay: (i % 12) * 0.4,
        };
      }),
    []
  );

  if (reduced) return null;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {stars.map((s, i) => (
        <div
          key={i}
          className="absolute rounded-full bg-white"
          style={{
            left: s.left,
            top: s.top,
            width: s.size,
            height: s.size,
            opacity: s.opacity,
            animation: `float ${8 + (i % 5)}s ease-in-out infinite ${s.delay}s`,
          }}
        />
      ))}
    </div>
  );
}

const WaveformBar = ({ delay, reduced }: { delay: number; reduced: boolean }) => (
  <div
    className="origin-bottom w-[3px] rounded-full bg-gradient-to-t from-blue-400/50 to-blue-200/90"
    style={
      reduced
        ? { height: "16px" }
        : {
            animation: `waveform 1.2s ease-in-out ${delay}ms infinite alternate`,
            height: "16px",
          }
    }
  />
);

export function HeroSection() {
  const [scrollY, setScrollY] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const { t } = useTranslation();

  const isAuthenticated = AuthStorage.isAuthenticated();
  const isAdmin = AuthStorage.isAdmin();
  const signUpHref = isAuthenticated ? (isAdmin ? "/admin" : "/app") : "/register";

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduceMotion(mq.matches);
    const onChange = () => setReduceMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (reduceMotion) return;
    const onScroll = () => setScrollY(window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [reduceMotion]);

  const parallaxOrb = reduceMotion ? 0 : scrollY * 0.12;
  const orbOpacity = reduceMotion ? 1 : Math.max(1 - scrollY / 900, 0);

  const headlineLines = t("hero.headline").split("\n").filter(Boolean);

  return (
    <div data-testid="hero-section" className="dark">
      <section
        ref={sectionRef}
        className={cn(
          "hero-app-bg relative flex min-h-[82vh] flex-col overflow-hidden pt-[72px] sm:min-h-[80vh]",
          reduceMotion && "hero-marketing-pause"
        )}
      >
        <HeroStarfield reduced={reduceMotion} />

        {!reduceMotion &&
          [...Array(5)].map((_, i) => (
            <div
              key={i}
              className="absolute hidden h-1 w-1 rounded-full bg-blue-300/40 sm:block"
              style={{
                top: `${18 + i * 14}%`,
                left: `${12 + i * 17}%`,
                animation: `float ${7 + i * 0.9}s ease-in-out infinite ${i * 0.35}s`,
              }}
              aria-hidden
            />
          ))}

        <div className="relative z-10 flex min-h-0 flex-1 flex-col">
          <div className="flex flex-1 flex-col items-center justify-center px-5 pb-5 pt-4 text-center sm:px-6 sm:pb-6 sm:pt-6 md:px-8 md:pb-8 md:pt-8">
            <div
              className="mb-4 inline-flex items-center rounded-full border border-blue-400/35 bg-slate-950/50 px-4 py-1.5 shadow-[0_0_24px_rgba(59,130,246,0.12)] backdrop-blur-md sm:mb-5 sm:py-2"
              style={
                reduceMotion
                  ? undefined
                  : { animation: "fade-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) 0.1s both" }
              }
            >
              <span className="font-body text-[10px] font-semibold uppercase tracking-[0.14em] text-blue-200 sm:text-[11px] sm:tracking-[0.16em]">
                {t("hero.badge")}
              </span>
            </div>

            <h1
              className="font-heading mx-auto mb-3 max-w-[920px] text-[clamp(1.875rem,4.8vw,3.35rem)] font-normal leading-[1.12] tracking-[-0.02em] text-balance text-white sm:mb-4"
              data-testid="hero-headline"
            >
              {headlineLines.map((line, i) => (
                <span
                  key={`headline-${i}`}
                  className="block"
                  style={
                    reduceMotion
                      ? undefined
                      : {
                          animation: `fade-up 0.65s cubic-bezier(0.16, 1, 0.3, 1) ${0.15 + i * 0.12}s both`,
                        }
                  }
                >
                  {line}
                </span>
              ))}
            </h1>

            <p
              className="font-body mx-auto mb-5 max-w-[640px] text-[0.9375rem] leading-relaxed text-pretty text-slate-400 sm:mb-6 sm:text-base md:text-lg"
              data-testid="hero-subheadline"
              style={
                reduceMotion
                  ? undefined
                  : { animation: "fade-up 1s cubic-bezier(0.16, 1, 0.3, 1) 0.4s both" }
              }
            >
              {t("hero.subheadline")}
            </p>

            <div
              className="mb-6 flex h-8 items-center justify-center gap-[3px] sm:mb-7"
              style={
                reduceMotion
                  ? undefined
                  : { animation: "fade-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) 0.55s both" }
              }
              aria-hidden
            >
              {[...Array(28)].map((_, i) => (
                <WaveformBar key={i} delay={i * 55} reduced={reduceMotion} />
              ))}
            </div>

            <div
              className="flex w-full max-w-md flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row sm:gap-4"
              style={
                reduceMotion
                  ? undefined
                  : { animation: "fade-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) 0.65s both" }
              }
            >
              <Button
                size="xl"
                className="min-h-12 rounded-full border-0 bg-gradient-to-r from-blue-600 via-blue-500 to-blue-600 px-8 font-semibold text-white shadow-lg shadow-blue-500/25 hover:from-blue-500 hover:via-blue-400 hover:to-blue-500 sm:min-w-[200px]"
                asChild
              >
                <Link href={signUpHref} data-testid="button-hero-signup">
                  {t("hero.cta")}
                </Link>
              </Button>
              <Button
                variant="outline"
                size="xl"
                className="min-h-12 rounded-full border-2 border-white/75 bg-transparent px-8 font-semibold text-white hover:bg-white/10 sm:min-w-[200px]"
                asChild
              >
                <Link href="/contact-sales" data-testid="button-hero-contact-sales">
                  {t("hero.ctaSecondary")}
                </Link>
              </Button>
            </div>
          </div>

          <div
            className="relative mx-auto mt-auto flex w-full max-w-[380px] flex-col items-center px-4 pb-4 sm:max-w-[440px] sm:pb-5 md:max-w-[480px] lg:max-w-[520px]"
            style={
              reduceMotion
                ? undefined
                : {
                    animation: "fade-up 1.2s cubic-bezier(0.16, 1, 0.3, 1) 0.85s both",
                    transform: `translateY(${-parallaxOrb}px)`,
                    opacity: orbOpacity,
                  }
            }
          >
            <div
              className="pointer-events-none absolute bottom-[6%] left-1/2 h-[min(38%,160px)] w-[min(110%,400px)] -translate-x-1/2 rounded-full bg-gradient-to-t from-blue-500/35 via-blue-500/15 to-transparent blur-3xl"
              aria-hidden
            />
            <div className="glow-orb relative z-10 w-full max-w-[340px]">
              <img
                src={heroOrb}
                alt=""
                className="relative z-10 mx-auto h-auto w-full max-w-[260px] drop-shadow-[0_16px_60px_rgba(59,130,246,0.4)] sm:max-w-[300px] lg:max-w-[320px]"
                style={reduceMotion ? undefined : { animation: "float 8s ease-in-out infinite" }}
                loading="eager"
                width={320}
                height={320}
                draggable={false}
              />
            </div>
          </div>

          <div
            className="relative z-10 hidden flex-col items-center gap-1.5 pb-3 sm:flex"
            style={
              reduceMotion
                ? undefined
                : { animation: "fade-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) 1.2s both", opacity: orbOpacity }
            }
          >
            <span className="font-body text-xs uppercase tracking-[0.2em] text-slate-500">{t("hero.scroll")}</span>
            <div className="flex h-8 w-5 items-start justify-center rounded-full border border-white/20 p-1.5">
              <div
                className="h-2 w-1 rounded-full bg-white/45"
                style={reduceMotion ? undefined : { animation: "float 2s ease-in-out infinite" }}
              />
            </div>
          </div>
        </div>
      </section>

      <section
        className="hero-gradient-subtle relative w-full overflow-hidden border-t border-white/[0.06] [mask-image:linear-gradient(to_right,transparent,black_32%,black_68%,transparent)]"
        style={{ height: 96 }}
        data-testid="text-loop-strip"
        aria-hidden
      >
        <div className="absolute left-0 top-1/2 w-full -translate-y-1/2">
          <TextLoop
            text="AI-Powered Calling Platform"
            shape="wave"
            curviness={16}
            speed={70}
            separator="✦"
            fontSize={22}
            fontWeight={700}
            letterSpacing={3}
            uppercase
            color="hsl(215 20% 65%)"
            ribbon={false}
            pauseOnHover
            style={{ width: "100%" }}
          />
        </div>
      </section>
    </div>
  );
}

export default HeroSection;
