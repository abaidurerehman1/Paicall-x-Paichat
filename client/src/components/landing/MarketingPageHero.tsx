type MarketingPageHeroProps = {
  eyebrow?: string;
  title: string;
  subtitle: string;
};

export function MarketingPageHero({ eyebrow, title, subtitle }: MarketingPageHeroProps) {
  return (
    <div className="relative px-5 pb-14 pt-[88px] sm:px-6 md:pb-20 md:pt-[96px]">
      <div className="mx-auto max-w-3xl text-center">
        {eyebrow ? (
          <p className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal">{eyebrow}</p>
        ) : null}
        <h1 className="font-heading text-balance text-3xl leading-[1.15] text-hero-foreground sm:text-4xl md:text-5xl">{title}</h1>
        <p className="font-body mt-4 text-base text-hero-muted sm:text-lg">{subtitle}</p>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-white/[0.06] to-transparent" />
    </div>
  );
}
