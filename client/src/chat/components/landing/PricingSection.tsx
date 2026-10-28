import { useLayoutEffect, useRef } from "react";
import { Check } from "lucide-react";
import { Link } from "@/chat/lib/router";
import { Button } from "@/chat/components/ui/button";
import { formatPlanPeriod } from "@/chat/lib/planPricing";
import { PLAN_DESCRIPTIONS, PLAN_FEATURES, PLAN_LIMITS, PLAN_ORDER } from "@/chat/lib/plans";
import { gsap, ScrollTrigger } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const plans = PLAN_ORDER.map((key) => {
  const meta = PLAN_LIMITS[key];
  return {
    key,
    name: meta.name,
    price: `$${meta.priceUsd}`,
    period: "/month",
    desc: PLAN_DESCRIPTIONS[key],
    features: PLAN_FEATURES[key],
    cta: key === "free" ? "Start free" : key === "pro" ? "Start Pro" : `Choose ${meta.name}`,
    highlighted: key === "pro",
  };
});

/** `standalone={false}` hides the heading when the page supplies its own. */
const PricingSection = ({ standalone = true }: { standalone?: boolean }) => {
  const sectionRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) return;

      const headingKids = gsap.utils.toArray<HTMLElement>("[data-pricing-heading] > *");
      const cards = gsap.utils.toArray<HTMLElement>("[data-pricing-card]");

      if (headingKids.length) {
        gsap.fromTo(
          headingKids,
          { opacity: 0, y: 12 },
          {
            opacity: 1,
            y: 0,
            duration: 0.65,
            stagger: 0.08,
            ease: "power3.out",
            immediateRender: false,
            scrollTrigger: {
              trigger: sectionRef.current,
              start: "top 80%",
              toggleActions: "play none none none",
              once: true,
            },
          },
        );
      }

      ScrollTrigger.batch(cards, {
        start: "top 90%",
        once: true,
        onEnter: (batch) => {
          gsap.fromTo(
            batch,
            { opacity: 0, y: 14 },
            {
              opacity: 1,
              y: 0,
              duration: 0.55,
              stagger: 0.06,
              ease: "power2.out",
              overwrite: true,
            },
          );
        },
      });

      gsap.fromTo(
        "[data-pricing-note]",
        { opacity: 0, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.55,
          ease: "power2.out",
          immediateRender: false,
          scrollTrigger: {
            trigger: "[data-pricing-note]",
            start: "top 95%",
            toggleActions: "play none none none",
            once: true,
          },
        },
      );
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      id="pricing"
      ref={sectionRef}
      className="relative overflow-hidden pt-8 sm:pt-12 pb-14 sm:pb-20 scroll-mt-20"
    >
      <div className="container relative px-4 sm:px-6">
        {standalone && (
          <div data-pricing-heading className="mx-auto mb-12 sm:mb-16 max-w-3xl text-center">
            <p className="mb-4 font-hero-body text-sm font-semibold tracking-wide text-[#595EE5]">
              Pricing
            </p>
            <h2 className="font-hero-display text-3xl sm:text-4xl md:text-5xl font-semibold tracking-[-0.03em] text-[#141C25] leading-[1.15]">
              Simple, <span className="text-[#595EE5]">transparent</span> pricing
            </h2>
            <p className="mx-auto mt-5 max-w-2xl font-hero-body text-base sm:text-lg leading-relaxed text-[#141C25]/55">
              Start free with one chatbot. Upgrade to publish it to your website and unlock more
              bots and messages.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 items-stretch gap-5 sm:gap-6 max-w-7xl mx-auto">
          {plans.map((plan) => (
            <div
              key={plan.key}
              data-pricing-card
              data-highlighted={plan.highlighted ? "true" : "false"}
              className={`group relative flex h-full flex-col rounded-2xl border p-6 sm:p-7 transition-[transform,box-shadow,border-color,background-color] duration-300 ease-out motion-safe:hover:-translate-y-2 motion-safe:hover:scale-[1.03] motion-safe:hover:z-20 motion-safe:hover:border-[#595EE5]/50 motion-safe:hover:bg-white motion-safe:hover:shadow-[0_28px_56px_-22px_rgba(89,94,229,0.42)] ${
                plan.highlighted
                  ? "z-10 border-[#595EE5]/45 bg-white shadow-[0_24px_50px_-28px_rgba(89,94,229,0.4)] lg:scale-[1.02] motion-safe:hover:scale-[1.05]"
                  : "border-[#E0DCF2] bg-white/70"
              }`}
            >
              {plan.highlighted && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#595EE5] text-white text-xs font-semibold px-3.5 py-1 rounded-full whitespace-nowrap">
                  Most Popular
                </span>
              )}

              <div className="mb-5 min-h-[4.25rem]">
                <h3 className="font-hero-display font-semibold text-lg text-[#141C25] mb-1">
                  {plan.name}
                </h3>
                <p className="font-hero-body text-sm text-[#141C25]/50">{plan.desc}</p>
              </div>

              <div className="mb-6 flex flex-wrap items-baseline gap-x-2">
                <span className="text-4xl xl:text-5xl font-hero-display font-semibold text-[#141C25] tabular-nums tracking-tight">
                  {plan.price}
                </span>
                <span className="text-[#141C25]/45 text-sm font-medium whitespace-nowrap">
                  {formatPlanPeriod(plan.period)}
                </span>
              </div>

              <ul className="space-y-3 mb-8 flex-1">
                {plan.features.map((f) => (
                  <li
                    key={f}
                    className="flex items-start gap-2.5 text-sm font-hero-body text-[#141C25]/55"
                  >
                    <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#595EE5]/10">
                      <Check className="h-3 w-3 text-[#595EE5]" />
                    </div>
                    <span className="leading-relaxed">{f}</span>
                  </li>
                ))}
              </ul>

              <Button
                className={`w-full rounded-md h-11 font-semibold transition-transform duration-300 motion-safe:group-hover:-translate-y-0.5 ${
                  plan.highlighted
                    ? "bg-[#595EE5] text-white hover:bg-[#4a4fd4]"
                    : "border border-[#C5C2F7] bg-white text-[#141C25] hover:bg-[#F2F0FF] motion-safe:group-hover:border-[#595EE5]/50 motion-safe:group-hover:bg-[#F2F0FF]"
                }`}
                variant={plan.highlighted ? "default" : "outline"}
                size="lg"
                asChild
              >
                <Link to="/signup">{plan.cta}</Link>
              </Button>
            </div>
          ))}
        </div>

        <p
          data-pricing-note
          className="text-center text-sm font-hero-body text-[#141C25]/45 mt-10"
        >
          All plans include document training and the chat widget. Cancel anytime.
        </p>
      </div>
    </section>
  );
};

export default PricingSection;
