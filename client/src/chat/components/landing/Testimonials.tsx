import { useLayoutEffect, useRef } from "react";
import { Star } from "lucide-react";
import { Swiper, SwiperSlide } from "swiper/react";
import type { Swiper as SwiperType } from "swiper";
import { Autoplay, Pagination } from "swiper/modules";
import "swiper/css";
import "swiper/css/pagination";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const testimonials = [
  {
    name: "Tom Williams",
    company: "TechGadgets Pro",
    role: "CEO",
    initials: "TW",
    feedback:
      "The lead capture alone paid for itself. We collect 50+ qualified leads per week directly from chatbot conversations.",
  },
  {
    name: "Elena Rodriguez",
    company: "Bloom & Co.",
    role: "Marketing Lead",
    initials: "ER",
    feedback:
      "Setup took minutes, not weeks. The knowledge base training means it actually knows our products cold — no more generic answers.",
  },
  {
    name: "David Okafor",
    company: "PulseWear",
    role: "Founder",
    initials: "DO",
    feedback:
      "Support tickets dropped 40% the month we launched. Customers get instant answers instead of waiting on email.",
  },
  {
    name: "Sarah Chen",
    company: "Luxe Beauty Co.",
    role: "Store Owner",
    initials: "SC",
    feedback:
      "Our conversion rate jumped 35% in the first week. The AI agent recommends products better than our human team — and it never sleeps.",
  },
  {
    name: "Marcus Johnson",
    company: "UrbanFit Gear",
    role: "E-Commerce Manager",
    initials: "MJ",
    feedback:
      "The voice agent is incredible. Customers actually talk to it and buy products. We've never seen engagement like this before.",
  },
  {
    name: "Priya Sharma",
    company: "Organic Roots",
    role: "Founder",
    initials: "PS",
    feedback:
      "I uploaded my product catalog and in 5 minutes I had a sales agent on my Shopify store. It handles 80% of customer questions automatically.",
  },
];

const Testimonials = () => {
  const sectionRef = useRef<HTMLElement>(null);
  const swiperRef = useRef<SwiperType | null>(null);
  const resumeTimer = useRef<number | null>(null);

  const clearResumeTimer = () => {
    if (resumeTimer.current) {
      window.clearTimeout(resumeTimer.current);
      resumeTimer.current = null;
    }
  };

  const stopAutoplay = () => {
    clearResumeTimer();
    swiperRef.current?.autoplay?.stop();
  };

  const startAutoplay = () => {
    clearResumeTimer();
    swiperRef.current?.autoplay?.start();
  };

  const scheduleResume = () => {
    clearResumeTimer();
    resumeTimer.current = window.setTimeout(() => {
      startAutoplay();
    }, 2500);
  };

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) return;

      gsap.fromTo(
        "[data-stories-heading] > *",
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

      gsap.fromTo(
        "[data-stories-carousel]",
        { opacity: 0, y: 14 },
        {
          opacity: 1,
          y: 0,
          duration: 0.7,
          ease: "power3.out",
          immediateRender: false,
          scrollTrigger: {
            trigger: "[data-stories-carousel]",
            start: "top 85%",
            toggleActions: "play none none none",
            once: true,
          },
        },
      );
    }, sectionRef);

    return () => {
      clearResumeTimer();
      ctx.revert();
    };
  }, []);

  return (
    <section
      id="testimonials"
      ref={sectionRef}
      className="relative overflow-hidden pt-8 sm:pt-12 pb-14 sm:pb-20 scroll-mt-20"
    >
      <div className="container relative px-4 sm:px-6">
        <div data-stories-heading className="mx-auto mb-10 sm:mb-12 max-w-3xl text-center">
          <p className="mb-4 font-hero-body text-sm font-semibold tracking-wide text-[#595EE5]">
            Success Stories
          </p>
          <h2 className="font-hero-display text-3xl sm:text-4xl md:text-5xl font-semibold tracking-[-0.03em] text-[#141C25] leading-[1.15]">
            Store owners love <span className="text-[#595EE5]">PaiChat</span>
          </h2>
        </div>

        <div
          data-stories-carousel
          onMouseLeave={startAutoplay}
          onTouchEnd={scheduleResume}
        >
          <Swiper
            modules={[Autoplay, Pagination]}
            className="testimonials-swiper !pb-14"
            spaceBetween={20}
            loop
            autoplay={{
              delay: 4000,
              disableOnInteraction: false,
              pauseOnMouseEnter: false,
            }}
            pagination={{ clickable: true }}
            breakpoints={{
              0: { slidesPerView: 1 },
              640: { slidesPerView: 2 },
              1024: { slidesPerView: 3 },
            }}
            onSwiper={(swiper) => {
              swiperRef.current = swiper;
            }}
            onClick={() => stopAutoplay()}
            onTouchStart={() => stopAutoplay()}
          >
            {testimonials.map((t) => (
              <SwiperSlide key={t.name} className="h-auto pb-1">
                <article
                  className="h-full flex flex-col rounded-2xl border border-[#E0DCF2] bg-white/70 p-6 backdrop-blur-sm transition-all duration-300 hover:border-[#C5C2F7] hover:bg-white"
                  onClick={() => stopAutoplay()}
                >
                  <div className="flex gap-0.5 mb-4">
                    {Array.from({ length: 5 }).map((_, j) => (
                      <Star key={j} className="h-4 w-4 fill-[#595EE5] text-[#595EE5]" />
                    ))}
                  </div>
                  <p className="font-hero-body text-sm text-[#141C25]/55 leading-relaxed flex-1 mb-6">
                    "{t.feedback}"
                  </p>
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-full bg-[#595EE5] flex items-center justify-center text-white text-xs font-semibold">
                      {t.initials}
                    </div>
                    <div>
                      <p className="font-hero-display text-sm font-semibold text-[#141C25]">
                        {t.name}
                      </p>
                      <p className="font-hero-body text-xs text-[#141C25]/45">
                        {t.role}, {t.company}
                      </p>
                    </div>
                  </div>
                </article>
              </SwiperSlide>
            ))}
          </Swiper>
        </div>
      </div>

      <style>{`
        .testimonials-swiper .swiper-pagination-bullet {
          background: #595EE5;
          opacity: 0.25;
        }
        .testimonials-swiper .swiper-pagination-bullet-active {
          opacity: 1;
        }
      `}</style>
    </section>
  );
};

export default Testimonials;
