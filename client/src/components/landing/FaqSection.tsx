import { useState } from "react";
import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const header = useScrollReveal();
  const list = useScrollReveal({ threshold: 0.1 });
  const { t } = useTranslation();

  const faqs = [
    { q: t("faq.q1"), a: t("faq.a1") },
    { q: t("faq.q2"), a: t("faq.a2") },
    { q: t("faq.q3"), a: t("faq.a3") },
    { q: t("faq.q4"), a: t("faq.a4") },
    { q: t("faq.q5"), a: t("faq.a5") },
    { q: t("faq.q6"), a: t("faq.a6") },
    { q: t("faq.q7"), a: t("faq.a7") },
  ];

  return (
    <section
      className="relative bg-transparent px-5 py-20 sm:px-6 lg:py-32"
      id="faq"
      data-testid="faq-section"
    >
      <div className="mx-auto max-w-[760px]">
        <div ref={header.ref} className="mb-12 text-center md:mb-14">
          <p
            className="font-body text-brand-teal mb-4 text-xs font-semibold tracking-[0.2em] uppercase"
            style={getRevealStyle(header.isVisible, "fade-up", 0)}
          >
            {t("faq.label")}
          </p>
          <h2
            className="font-heading text-hero-foreground text-balance text-2xl leading-[1.1] sm:text-3xl md:text-4xl lg:text-5xl"
            style={getRevealStyle(header.isVisible, "fade-up", 80)}
          >
            {t("faq.title")}
          </h2>
        </div>

        <div
          ref={list.ref}
          className="rounded-2xl border border-white/10 bg-slate-900/40 px-5 sm:px-6 md:px-8"
        >
          {faqs.map((item, i) => (
            <div
              key={i}
              className="border-b border-white/10 last:border-0"
              style={getRevealStyle(list.isVisible, "fade-up", i * 60)}
            >
              <button
                type="button"
                onClick={() => setOpenIndex(openIndex === i ? null : i)}
                className="group flex w-full items-center justify-between gap-4 py-5 text-left sm:py-6"
              >
                <span className="font-body text-[14px] leading-snug font-medium text-hero-foreground sm:text-[15px] md:text-base group-hover:text-brand-teal transition-colors duration-200">
                  {item.q}
                </span>
                <ChevronDown
                  className={`text-hero-muted h-5 w-5 shrink-0 transition-transform duration-[400ms] ${openIndex === i ? "rotate-180 text-brand-teal" : ""}`}
                  style={{
                    transitionTimingFunction: "cubic-bezier(0.16, 1, 0.3, 1)",
                  }}
                />
              </button>
              <div
                className="overflow-hidden transition-all duration-500"
                style={{
                  maxHeight: openIndex === i ? "300px" : "0",
                  opacity: openIndex === i ? 1 : 0,
                  transitionTimingFunction: "cubic-bezier(0.16, 1, 0.3, 1)",
                }}
              >
                <p className="font-body text-hero-muted pb-5 pr-8 text-xs leading-relaxed sm:pb-6 sm:pr-10 sm:text-sm">
                  {item.a}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default FaqSection;
