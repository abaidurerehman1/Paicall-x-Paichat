import { useScrollReveal, getRevealStyle, useCountUp } from "@/hooks/useScrollReveal";
import { useTranslation } from "react-i18next";

// Every figure here must be verifiable from the codebase. Do not add usage,
// customer, revenue or satisfaction numbers — this product does not measure them,
// and inventing them is what this section previously did.
//   modules    -> live modules in shared/modules.ts (9)
//   channels   -> EMPLOYEE_CHANNELS in shared/ai-employees.ts (6)
//   industries -> industry packs in shared/industry-packs.ts (4, besides the generic one)
//   languages  -> SUPPORTED_LANGUAGES in client/src/lib/languages.ts (74 entries)
const stats = [
  { id: "modules", value: 9, labelKey: "landing.stats.modules" as const },
  { id: "channels", value: 6, labelKey: "landing.stats.channels" as const },
  { id: "industries", value: 4, labelKey: "landing.stats.industries" as const },
  { id: "languages", value: 74, labelKey: "landing.stats.languages" as const },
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

  return (
    <div className="group text-center" style={getRevealStyle(isVisible, "fade-up", index * 150)}>
      <p className="font-heading text-foreground mb-2 text-3xl font-normal tabular-nums transition-colors duration-300 group-hover:text-brand-teal sm:mb-3 sm:text-4xl md:text-5xl lg:text-6xl">
        {isVisible ? count : 0}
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
