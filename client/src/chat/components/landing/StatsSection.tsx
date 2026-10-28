import { useLayoutEffect, useRef } from "react";
import Odometer from "react-odometerjs";
import "@/chat/styles/odometer-minimal.css";
import { MessageSquare, Building2, Smile, Clock } from "lucide-react";
import { useInView } from "@/chat/hooks/use-in-view";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const stats = [
  { icon: MessageSquare, value: 2400000, format: "(,ddd)", suffix: "+", label: "Conversations Handled" },
  { icon: Building2, value: 1000, format: "(,ddd)", suffix: "+", label: "Businesses Onboarded" },
  { icon: Smile, value: 98, format: "d", suffix: "%", label: "Customer Satisfaction" },
  { icon: Clock, value: 24, format: "d", suffix: "/7", label: "Always-On Coverage" },
];

const StatsSection = () => {
  const { ref, inView } = useInView<HTMLDivElement>();
  const sectionRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) return;

      gsap.from("[data-stats-panel]", {
        opacity: 0,
        y: 16,
        duration: 0.85,
        ease: "power3.out",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top 82%",
          toggleActions: "play none none none",
        },
      });

      gsap.from("[data-stat-item]", {
        opacity: 0,
        y: 20,
        duration: 0.6,
        stagger: 0.1,
        ease: "power2.out",
        scrollTrigger: {
          trigger: "[data-stats-panel]",
          start: "top 85%",
          toggleActions: "play none none none",
        },
      });
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      ref={sectionRef}
      className="relative overflow-hidden pt-2 sm:pt-3 pb-8 sm:pb-10"
    >
      <div className="container relative px-4 sm:px-6">
        <div
          ref={ref}
          data-stats-panel
          className="grid grid-cols-2 lg:grid-cols-4 gap-y-10 gap-x-4 sm:gap-x-6 rounded-2xl border border-[#E0DCF2] bg-white/70 px-4 py-10 sm:px-8 sm:py-12 backdrop-blur-sm"
        >
          {stats.map((s) => (
            <div key={s.label} data-stat-item className="text-center">
              <div className="mx-auto mb-4 flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-xl bg-[#595EE5]/10 text-[#595EE5]">
                <s.icon className="h-4 w-4 sm:h-5 sm:w-5" />
              </div>
              <div className="flex items-center justify-center gap-0.5 font-hero-display font-semibold text-3xl sm:text-4xl lg:text-5xl text-[#141C25] tabular-nums tracking-tight">
                <Odometer value={inView ? s.value : 0} format={s.format} theme="minimal" duration={2200} />
                <span>{s.suffix}</span>
              </div>
              <p className="font-hero-body text-xs sm:text-sm text-[#141C25]/50 mt-2">{s.label}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default StatsSection;
