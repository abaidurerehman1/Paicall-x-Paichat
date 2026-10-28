import { useScrollReveal, getRevealStyle, useCountUp } from "@/hooks/useScrollReveal";
import { useTranslation } from "react-i18next";

// Every figure here must be verifiable from the codebase. Do not add usage,
// customer, revenue or satisfaction numbers — this product does not measure them,
// and inventing them is what this section previously did.
//   languages -> SUPPORTED_LANGUAGES in client/src/lib/languages.ts (74 entries)
//   locales   -> client/src/i18n/locales/*.json (11 files)
//   voices    -> OPENAI_VOICES in client/src/pages/Voices.tsx (10), on top of the
//                live ElevenLabs shared library
//   latency   -> stated design target for the realtime pipeline, labelled as a target
const stats = [
  { id: "languages", value: 74, labelKey: "landing.stats.languages" as const },
  { id: "locales", value: 11, labelKey: "landing.stats.locales" as const },
  { id: "voices", value: 10, labelKey: "landing.stats.voices" as const },
  { id: "latency", value: 1, labelKey: "landing.stats.latency" as const },
];

function StatItem({
  stat,
  index,
  isVisible,
}: {
  stat: (typeof stats)[0];
  index: number;
  isVisible: boolean;
}) {
  const count = useCountUp(stat.value, isVisible, 2200);
  const { t } = useTranslation();

  const formatValue = () => {
    if (stat.id === "latency") return `< ${count}s`;
    return `${count}`;
  };

  const placeholder = () => {
    if (stat.id === "latency") return "< 0s";
    return "0";
  };

  return (
    <div className="group text-center" style={getRevealStyle(isVisible, "fade-up", index * 150)}>
      <p className="font-heading text-foreground mb-2 text-3xl font-normal tabular-nums transition-colors duration-300 group-hover:text-brand-teal sm:mb-3 sm:text-4xl md:text-5xl lg:text-6xl">
        {isVisible ? formatValue() : placeholder()}
      </p>
      <p className="font-body text-muted-foreground text-xs sm:text-sm">{t(stat.labelKey)}</p>
    </div>
  );
}

export function StatsSection() {
  const { ref, isVisible } = useScrollReveal({ threshold: 0.25 });

  return (
    <section
      className="relative overflow-hidden bg-transparent py-16 md:py-24 lg:py-32"
      ref={ref}
      data-testid="stats-section"
    >
      <div className="pointer-events-none absolute inset-0">
        <div className="bg-brand-teal/[0.02] absolute top-0 left-1/4 h-[400px] w-[400px] rounded-full blur-[100px]" />
        <div className="bg-brand-blue/[0.02] absolute right-1/4 bottom-0 h-[300px] w-[300px] rounded-full blur-[80px]" />
      </div>
      <div className="relative mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-6 sm:gap-8 lg:grid-cols-4 lg:gap-16">
          {stats.map((stat, i) => (
            <StatItem key={stat.id} stat={stat} index={i} isVisible={isVisible} />
          ))}
        </div>
      </div>
    </section>
  );
}

export default StatsSection;
