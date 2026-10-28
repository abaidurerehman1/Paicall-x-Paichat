import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { Button } from "@/components/ui/button";
import { Check, Sparkles } from "lucide-react";
import { Link } from "wouter";
import { useTranslation } from "react-i18next";

const asList = (value: unknown): string[] => (Array.isArray(value) ? value : []);

export function PricingSection() {
  const header = useScrollReveal();
  const cards = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();

  // Chat platform allowances (merged from PaiChat), appended to each plan's voice features.
  const freeChatFeatures = [
    t("landing.pricingSection.freeChatFeature", "1 chatbot · 500 chat messages/mo (test in your dashboard)"),
  ];
  const proChatFeatures = [
    t("landing.pricingSection.proChatFeature", "5 chatbots · 15,000 chat messages/mo"),
    t("landing.pricingSection.proChatEmbedFeature", "Chatbot on your website, public link & chat API"),
  ];
  const freeFeatures = [...asList(t("landing.pricingSection.freeFeatures", { returnObjects: true })), ...freeChatFeatures];
  const proFeatures = [...asList(t("landing.pricingSection.proFeatures", { returnObjects: true })), ...proChatFeatures];

  const plans = [
    {
      name: t("landing.pricingSection.freeName"),
      price: t("landing.pricingSection.freePriceLabel"),
      unit: "",
      desc: t("landing.pricingSection.freeDesc"),
      features: freeFeatures,
      cta: t("landing.pricingSection.freeCta"),
      href: "/register",
      highlight: false,
    },
    {
      name: t("landing.pricingSection.proName"),
      price: t("landing.pricingSection.proPrice"),
      unit: t("landing.pricingSection.proPeriod"),
      desc: t("landing.pricingSection.proDesc"),
      features: proFeatures,
      cta: t("landing.pricingSection.proCta"),
      href: "/register",
      highlight: true,
    },
  ];

  return (
    <section
      id="pricing"
      className="relative border-y border-white/10 bg-transparent px-5 py-20 sm:px-6 lg:py-32"
      data-testid="pricing-section"
    >
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent" />

      <div className="mx-auto max-w-[1100px]">
        <div ref={header.ref} className="mb-12 text-center md:mb-16">
          <p
            className="font-body mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-brand-teal"
            style={getRevealStyle(header.isVisible, "fade-up", 0)}
          >
            {t("landing.pricingSection.label")}
          </p>
          <h2
            className="font-heading mb-4 text-balance text-2xl leading-[1.1] text-hero-foreground sm:text-3xl md:text-4xl lg:text-5xl"
            style={getRevealStyle(header.isVisible, "fade-up", 80)}
          >
            {t("landing.pricingSection.title")}
          </h2>
          <p
            className="font-body mx-auto max-w-[480px] text-base text-hero-muted sm:text-lg"
            style={getRevealStyle(header.isVisible, "fade-up", 150)}
          >
            {t("landing.pricingSection.subtitle")}
          </p>
        </div>

        <div
          ref={cards.ref}
          className="grid grid-cols-1 items-stretch gap-5 sm:gap-6 lg:grid-cols-2 lg:gap-8"
        >
          {plans.map((plan, i) => (
            <div
              key={plan.name}
              className={`relative flex flex-col rounded-2xl border transition-all duration-300 ${
                plan.highlight
                  ? "border-blue-400/40 bg-gradient-to-b from-blue-500/10 to-slate-900/60 shadow-[0_8px_60px_rgba(59,130,246,0.1),0_0_0_1px_rgba(59,130,246,0.08)_inset] lg:scale-[1.02]"
                  : "border-white/10 bg-slate-900/40 hover:border-white/20 hover:bg-slate-900/60"
              }`}
              style={getRevealStyle(cards.isVisible, "fade-up", i * 120)}
            >
              <div className="flex flex-1 flex-col p-6 sm:p-8">
                <div className="mb-1 flex flex-wrap items-center gap-2 sm:gap-2.5">
                  <h3 className="font-body text-lg font-semibold text-hero-foreground sm:text-xl">{plan.name}</h3>
                  {plan.highlight ? (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-blue-400/30 bg-[linear-gradient(135deg,rgba(59,130,246,0.18),rgba(59,130,246,0.1))] px-2.5 py-1 font-body text-[10px] font-semibold uppercase tracking-[0.12em] text-blue-100 shadow-[0_0_20px_rgba(59,130,246,0.12)]"
                      data-testid="badge-most-popular"
                    >
                      <Sparkles className="h-3 w-3 shrink-0 text-blue-300" strokeWidth={2} aria-hidden />
                      {t("landing.pricingSection.mostPopular")}
                    </span>
                  ) : null}
                </div>
                <p className="mb-5 font-body text-xs text-hero-muted sm:mb-6 sm:text-sm">{plan.desc}</p>
                <div className="mb-6 flex items-baseline gap-1 sm:mb-8">
                  <span className="font-heading text-3xl text-hero-foreground sm:text-4xl lg:text-[2.75rem]">
                    {plan.price}
                  </span>
                  {plan.unit ? (
                    <span className="font-body text-xs text-hero-muted sm:text-sm">{plan.unit}</span>
                  ) : null}
                </div>
                <Button variant={plan.highlight ? "hero" : "hero-outline"} className="mb-6 w-full rounded-full sm:mb-8" asChild>
                  <Link href={plan.href} data-testid={plan.highlight ? "button-pricing-pro" : "button-pricing-free"}>
                    {plan.cta}
                  </Link>
                </Button>
                <ul className="mt-auto space-y-2.5 sm:space-y-3">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5 font-body text-xs text-hero-muted sm:text-sm">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-teal" />
                      {f}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default PricingSection;
