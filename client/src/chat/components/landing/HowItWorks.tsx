import { useLayoutEffect, useRef } from "react";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";
import { SvgIcon, howIconSrc } from "@/chat/components/landing/SvgIcon";

const steps = [
  {
    icon: howIconSrc.upload,
    title: "Upload Products & Docs",
    desc: "Add your product catalog, upload training documents, and paste your website URLs.",
  },
  {
    icon: howIconSrc.customize,
    title: "Customize Your Agent",
    desc: "Set your brand colors, avatar, welcome message, and sales personality.",
  },
  {
    icon: howIconSrc.voice,
    title: "Enable Voice & Products",
    desc: "Turn on voice chat, add quick replies, and configure product recommendations.",
  },
  {
    icon: howIconSrc.embed,
    title: "Embed & Start Selling",
    desc: "Copy one line of code into your store. Your AI agent starts selling immediately.",
  },
];

const HowItWorks = () => {
  const sectionRef = useRef<HTMLElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) {
        gsap.set(lineRef.current, { scaleX: 1 });
        return;
      }

      gsap.set(lineRef.current, { scaleX: 0, transformOrigin: "left center" });

      gsap.to(lineRef.current, {
        scaleX: 1,
        ease: "none",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top 70%",
          end: "bottom 55%",
          scrub: 0.6,
        },
      });

      gsap.from("[data-how-heading] > *", {
        opacity: 0,
        y: 12,
        duration: 0.7,
        stagger: 0.1,
        ease: "power3.out",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top 75%",
          toggleActions: "play none none none",
        },
      });

      gsap.from(".how-step", {
        opacity: 0,
        y: 16,
        duration: 0.65,
        stagger: 0.14,
        ease: "power3.out",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top 65%",
          toggleActions: "play none none none",
        },
      });
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      id="how-it-works"
      ref={sectionRef}
      className="relative overflow-hidden pt-8 sm:pt-12 pb-14 sm:pb-20 scroll-mt-20"
    >
      <div className="container relative px-4 sm:px-6">
        <div data-how-heading className="text-center max-w-2xl mx-auto mb-10 sm:mb-14">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#595EE5]/20 bg-[#595EE5]/5 px-3 py-1 text-xs font-semibold text-[#595EE5] uppercase tracking-wider mb-4">
            How It Works
          </div>
          <h2 className="font-hero-display text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-[-0.03em] text-[#141C25] mb-5 leading-[1.15]">
            Live on your store in{" "}
            <span className="text-[#595EE5]">4 simple steps</span>
          </h2>
          <p className="font-hero-body text-[#141C25]/55 text-base sm:text-lg leading-relaxed">
            From zero to a live AI sales agent in under 5 minutes. No developers needed.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-8 md:gap-6 relative">
          <div className="hidden md:block absolute top-[4.25rem] left-[12.5%] right-[12.5%] h-px bg-[#E0DCF2]" />
          <div
            ref={lineRef}
            className="hidden md:block absolute top-[4.25rem] left-[12.5%] right-[12.5%] h-px bg-gradient-to-r from-[#595EE5]/80 via-[#8B87F2]/70 to-[#595EE5]/80"
          />

          {steps.map((s, i) => (
            <div key={s.title} className="how-step text-center relative">
              <div className="flex flex-col items-center">
                <div className="relative z-10 mb-5">
                  <div
                    className="flex h-[4.5rem] w-[4.5rem] items-center justify-center text-[#595EE5]"
                    style={{
                      borderRadius:
                        i % 2 === 0
                          ? "42% 58% 50% 50% / 48% 42% 58% 52%"
                          : "55% 45% 48% 52% / 50% 55% 45% 50%",
                      background: "linear-gradient(145deg, #F4F1FF 0%, #E9E4FA 100%)",
                      border: "1.5px solid #D6D0F0",
                      boxShadow: "0 1px 0 #fff inset, 0 8px 20px -14px rgba(20,28,37,0.28)",
                      transform: i % 2 === 0 ? "rotate(-1.5deg)" : "rotate(1.25deg)",
                    }}
                  >
                    <SvgIcon src={s.icon} className="h-9 w-9" />
                  </div>
                  <span className="absolute -top-1.5 -right-1.5 h-6 w-6 rounded-full bg-[#FBFAFF] border border-[#C9C3E8] flex items-center justify-center text-[11px] font-bold text-[#595EE5] shadow-sm">
                    {i + 1}
                  </span>
                </div>
                <h3 className="font-hero-display font-semibold text-base text-[#141C25] mb-2">
                  {s.title}
                </h3>
                <p className="font-hero-body text-sm text-[#141C25]/50 max-w-[220px] leading-relaxed">
                  {s.desc}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default HowItWorks;
