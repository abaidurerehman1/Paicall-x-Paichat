import { useLayoutEffect, useRef } from "react";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const logos = ["Shopify Stores", "WooCommerce", "Etsy Sellers", "Amazon FBA", "BigCommerce", "Custom Stores"];

const SocialProof = () => {
  const sectionRef = useRef<HTMLElement>(null);
  const reduced = prefersReducedMotion();

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (reduced) return;
      gsap.from("[data-trust-copy]", {
        opacity: 0,
        y: 16,
        duration: 0.65,
        ease: "power3.out",
        clearProps: "transform",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top 85%",
          toggleActions: "play none none none",
        },
      });
    }, sectionRef);

    return () => ctx.revert();
  }, [reduced]);

  // Three identical groups so the loop stays seamless while scrolling
  const track = [...logos, ...logos, ...logos];

  return (
    <section ref={sectionRef} className="relative overflow-hidden pt-10 sm:pt-12 pb-4 sm:pb-6">
      <div className="container px-4 sm:px-6">
        <p
          data-trust-copy
          className="text-center font-hero-body text-sm sm:text-base text-[#141C25]/55"
        >
          Trusted by{" "}
          <span className="font-semibold text-[#595EE5]">1,000+</span>{" "}
          e-commerce businesses worldwide
        </p>
      </div>

      <div className="mt-7 sm:mt-8 overflow-hidden">
        <div
          className={`trust-marquee-track flex w-max gap-12 sm:gap-16 ${reduced ? "" : "is-running"}`}
          aria-hidden={false}
        >
          {track.map((name, i) => (
            <span
              key={`${name}-${i}`}
              className="font-hero-display text-base sm:text-lg font-semibold text-[#141C25]/65 tracking-wide select-none whitespace-nowrap"
            >
              {name}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
};

export default SocialProof;
