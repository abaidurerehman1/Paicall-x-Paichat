import { Mic } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";

interface HeroOrbProps {
  onTalkClick?: () => void;
  /** When set, overrides `useReducedMotion()` (e.g. parent already queried). */
  reducedMotion?: boolean;
}

export function HeroOrb({ onTalkClick, reducedMotion: reducedMotionProp }: HeroOrbProps) {
  const { t } = useTranslation();
  const fromHook = useReducedMotion();
  const reducedMotion = reducedMotionProp ?? !!fromHook;

  return (
    <div className="relative mx-auto flex w-full max-w-[440px] items-center justify-center lg:max-w-none">
      <motion.div
        className="pointer-events-none absolute left-1/2 top-1/2 h-[min(460px,82vw)] w-[min(460px,82vw)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-indigo-300/20 via-violet-300/18 to-sky-300/15 blur-3xl dark:from-indigo-500/12 dark:via-violet-500/10 dark:to-sky-600/8"
        aria-hidden
        animate={
          reducedMotion
            ? undefined
            : {
                scale: [1, 1.04, 1],
                opacity: [0.75, 0.95, 0.75],
              }
        }
        transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
      />

      <motion.div
        className="relative aspect-square w-full max-w-[380px]"
        initial={reducedMotion ? false : { opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: reducedMotion ? 0 : 0.55, ease: [0.25, 0.4, 0.25, 1] }}
      >
        <motion.div
          className="absolute inset-0"
          animate={
            reducedMotion
              ? undefined
              : { y: [0, -6, 0], rotate: [0, 0.8, 0] }
          }
          transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
        >
          <div className="absolute inset-0 rounded-full bg-gradient-to-br from-indigo-400 via-violet-500 to-blue-600 p-[2px] shadow-[0_24px_80px_-12px_rgba(79,70,229,0.35),0_0_0_1px_rgba(255,255,255,0.06)_inset] dark:shadow-[0_28px_90px_-16px_rgba(79,70,229,0.25)]">
            <div className="relative h-full w-full overflow-hidden rounded-full bg-gradient-to-br from-slate-950 via-[#151028] to-indigo-950">
              <div
                className="absolute inset-0 opacity-[0.65] mix-blend-screen"
                style={{
                  background: `
                  radial-gradient(ellipse 78% 48% at 32% 38%, rgba(129, 140, 248, 0.38), transparent 58%),
                  radial-gradient(ellipse 58% 42% at 72% 58%, rgba(59, 130, 246, 0.32), transparent 52%),
                  radial-gradient(ellipse 48% 36% at 50% 28%, rgba(99, 102, 241, 0.28), transparent 48%)
                `,
                }}
              />
              <svg
                className="absolute inset-0 h-full w-full opacity-[0.55]"
                viewBox="0 0 200 200"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden
              >
                {[
                  "M20 100 Q60 20 100 60 T180 100",
                  "M30 120 Q80 40 120 80 T170 110",
                  "M40 80 Q90 140 130 90 T175 70",
                  "M25 140 Q70 60 110 100 T165 130",
                  "M50 50 Q100 100 150 50 T190 90",
                  "M60 160 Q100 80 140 120 T180 150",
                  "M15 60 Q55 100 95 70 T155 55",
                  "M70 30 Q110 90 150 40 T185 75",
                  "M10 150 Q50 90 90 130 T170 165",
                  "M100 15 Q120 80 80 120 T40 180",
                ].map((d, i) => (
                  <path
                    key={i}
                    d={d}
                    fill="none"
                    stroke={`rgba(${110 + (i % 5) * 22}, ${95 + (i % 3) * 25}, ${195 + (i % 4) * 12}, ${0.28 + (i % 3) * 0.12})`}
                    strokeWidth="1.1"
                    strokeLinecap="round"
                  />
                ))}
              </svg>
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-violet-950/25" />
            </div>
          </div>
        </motion.div>

        <div className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2">
          <motion.button
            type="button"
            onClick={onTalkClick}
            className="flex items-center gap-2.5 rounded-full border border-white/20 bg-white/12 px-5 py-3 text-sm font-semibold text-white shadow-[0_12px_40px_-8px_rgba(15,23,42,0.45)] ring-1 ring-white/10 backdrop-blur-md transition hover:border-white/30 hover:bg-white/18"
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: reducedMotion ? 0 : 0.35, duration: reducedMotion ? 0 : 0.4 }}
            whileHover={reducedMotion ? undefined : { scale: 1.03 }}
            whileTap={reducedMotion ? undefined : { scale: 0.98 }}
          >
            <Mic className="h-4 w-4 text-sky-100" strokeWidth={2} />
            {t("landing.hero.trilletOrbCta")}
          </motion.button>
        </div>
      </motion.div>
    </div>
  );
}
