import { useLayoutEffect, useRef } from "react";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const HeroAtmosphere = () => {
  const rootRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) return;

      gsap.utils.toArray<HTMLElement>("[data-hero-wash]").forEach((el, i) => {
        gsap.to(el, {
          x: i === 0 ? 28 : -24,
          y: i === 0 ? -16 : 18,
          duration: 18 + i * 4,
          repeat: -1,
          yoyo: true,
          ease: "sine.inOut",
        });
      });

      gsap.from(rootRef.current, {
        opacity: 0,
        duration: 1.2,
        ease: "power1.out",
      });
    }, rootRef);

    return () => ctx.revert();
  }, []);

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 -z-10 overflow-hidden pointer-events-none select-none"
      aria-hidden
    >
      <div className="absolute inset-0 bg-[#EDEAF8]" />

      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 80% 55% at 50% -8%, #E0DBF5 0%, transparent 58%), radial-gradient(ellipse 45% 40% at 88% 18%, #D2CBF0 0%, transparent 55%)",
        }}
      />

      <div
        className="absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage: "radial-gradient(#B8B3E8 0.7px, transparent 0.7px)",
          backgroundSize: "24px 24px",
          maskImage: "linear-gradient(to bottom, black 0%, black 42%, transparent 88%)",
          WebkitMaskImage: "linear-gradient(to bottom, black 0%, black 42%, transparent 88%)",
        }}
      />

      <div
        data-hero-wash
        className="absolute -top-24 left-[8%] h-[440px] w-[440px] rounded-full blur-[110px] opacity-55"
        style={{ background: "radial-gradient(circle, #D4CEF0 0%, transparent 70%)" }}
      />
      <div
        data-hero-wash
        className="absolute top-[6%] right-[4%] h-[380px] w-[380px] rounded-full blur-[100px] opacity-45"
        style={{ background: "radial-gradient(circle, #C4BEEC 0%, transparent 70%)" }}
      />

      <div className="absolute inset-x-0 bottom-0 h-[28%] bg-gradient-to-t from-[#FBFAFF] via-[#EDEAF8]/50 to-transparent" />
    </div>
  );
};

export default HeroAtmosphere;
