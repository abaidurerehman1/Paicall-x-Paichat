import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { gsap } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";
import { SvgIcon, featureIconSrc } from "@/chat/components/landing/SvgIcon";

const INTERVAL_MS = 4200;

const features: Array<{ icon: string; title: string; desc: string; accent: string }> = [
  {
    icon: featureIconSrc.catalog,
    title: "Product Catalog AI",
    desc: "Upload your products and let AI recommend, upsell, and close sales automatically in every conversation.",
    accent: "From catalog to cart",
  },
  {
    icon: featureIconSrc.voice,
    title: "Voice Sales Agent",
    desc: "Customers can talk to your AI agent by voice — it listens, understands, and responds instantly like a real salesperson.",
    accent: "Talk. Shop. Convert.",
  },
  {
    icon: featureIconSrc.knowledge,
    title: "Knowledge Base Training",
    desc: "Train on PDFs, docs, URLs, and FAQs. Your chatbot becomes an expert on your brand, policies, and products.",
    accent: "Answers from your data",
  },
  {
    icon: featureIconSrc.leads,
    title: "Lead Capture & CRM",
    desc: "Automatically collect customer names and emails during conversations. Export leads anytime.",
    accent: "Leads while you sleep",
  },
  {
    icon: featureIconSrc.analytics,
    title: "Real-Time Analytics",
    desc: "Track conversations, conversion rates, popular products, and customer satisfaction in a live dashboard.",
    accent: "See what converts",
  },
  {
    icon: featureIconSrc.embed,
    title: "Embed Anywhere",
    desc: "Add to your Shopify, WordPress, or any website with a single line of code. Widget or full-page chat.",
    accent: "One line to go live",
  },
  {
    icon: featureIconSrc.customize,
    title: "Full Customization",
    desc: "Match your brand — custom colors, fonts, avatars, welcome messages, quick replies, and bubble styles.",
    accent: "Your brand, your voice",
  },
  {
    icon: featureIconSrc.security,
    title: "Enterprise Security",
    desc: "Row-level data isolation, encrypted storage, and domain whitelisting to keep your data safe.",
    accent: "Built for trust",
  },
  {
    icon: featureIconSrc.zap,
    title: "Instant Responses",
    desc: "Streaming AI responses appear in real-time — no waiting. Customers get answers in milliseconds.",
    accent: "Zero lag replies",
  },
  {
    icon: featureIconSrc.multibot,
    title: "Multi-Chatbot Management",
    desc: "Create separate chatbots for different stores, brands, or departments — all from one dashboard.",
    accent: "Many bots, one hub",
  },
  {
    icon: featureIconSrc.api,
    title: "API & Developer Access",
    desc: "Full REST API with API key management for developers to integrate chatbot into any custom workflow.",
    accent: "Ship your own stack",
  },
  {
    icon: featureIconSrc.webhook,
    title: "Webhooks & Notifications",
    desc: "Get notified via email when new conversations start. Integrate with your existing tools and CRM.",
    accent: "Stay in the loop",
  },
];

const FeatureSpotlight = () => {
  const sectionRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const resumeTimer = useRef<number | null>(null);

  const clearResume = () => {
    if (resumeTimer.current) {
      window.clearTimeout(resumeTimer.current);
      resumeTimer.current = null;
    }
  };

  const pause = () => {
    clearResume();
    setPaused(true);
  };

  const resume = () => {
    clearResume();
    if (!showAll) setPaused(false);
  };

  const scheduleResume = () => {
    clearResume();
    resumeTimer.current = window.setTimeout(() => {
      if (!showAll) setPaused(false);
    }, 3200);
  };

  const go = (dir: -1 | 1) => {
    pause();
    setActive((i) => (i + dir + features.length) % features.length);
  };

  const centerTab = (index: number) => {
    const scroller = tabsRef.current;
    const el = scroller?.querySelector<HTMLElement>(`[data-tab="${index}"]`);
    if (!scroller || !el) return;
    const left = el.offsetLeft - scroller.clientWidth / 2 + el.offsetWidth / 2;
    scroller.scrollLeft = Math.max(0, left);
  };

  useEffect(() => {
    if (paused || showAll || prefersReducedMotion()) return;
    const id = window.setInterval(() => {
      setActive((i) => (i + 1) % features.length);
    }, INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [paused, showAll]);

  useEffect(() => () => clearResume(), []);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) return;
      gsap.fromTo(
        "[data-demo-heading] > *",
        { opacity: 0, y: 12 },
        {
          opacity: 1,
          y: 0,
          duration: 0.65,
          stagger: 0.08,
          ease: "power3.out",
          immediateRender: false,
          scrollTrigger: { trigger: sectionRef.current, start: "top 78%", once: true },
        },
      );
      gsap.fromTo(
        "[data-demo-stage]",
        { opacity: 0, y: 16 },
        {
          opacity: 1,
          y: 0,
          duration: 0.75,
          ease: "power3.out",
          immediateRender: false,
          scrollTrigger: { trigger: "[data-demo-stage]", start: "top 82%", once: true },
        },
      );
    }, sectionRef);
    return () => ctx.revert();
  }, []);

  const current = features[active];
  const iconSrc = current.icon;

  return (
    <section
      id="features"
      ref={sectionRef}
      className="relative overflow-hidden pt-8 sm:pt-12 pb-14 sm:pb-20 scroll-mt-20 [overflow-anchor:none]"
      onMouseLeave={() => {
        if (!showAll) resume();
      }}
    >
      <div className="container relative px-4 sm:px-6">
        <div data-demo-heading className="mx-auto mb-10 sm:mb-12 max-w-3xl text-center">
          <span className="mb-5 inline-flex items-center rounded-full border border-[#595EE5]/20 bg-[#595EE5]/8 px-3.5 py-1 font-hero-body text-xs font-semibold tracking-wide text-[#595EE5]">
            All Features
          </span>
          <h2 className="font-hero-display text-3xl sm:text-4xl md:text-[3.25rem] font-semibold tracking-[-0.035em] text-[#141C25] leading-[1.12]">
            Everything your store needs to{" "}
            <span className="bg-gradient-to-r from-[#595EE5] to-[#8B87F2] bg-clip-text text-transparent">
              sell more
            </span>
          </h2>
          <p className="mx-auto mt-5 max-w-2xl font-hero-body text-base sm:text-lg leading-relaxed text-[#141C25]/55">
            A complete AI sales platform built for e-commerce — from product recommendations to
            lead capture and analytics.
          </p>
        </div>

        {!showAll && (
          <div
            data-demo-stage
            className="mx-auto max-w-6xl"
            onClick={pause}
            onTouchStart={pause}
            onTouchEnd={scheduleResume}
          >
            <div className="relative">
              {/* soft glow behind card */}
              <div
                className="pointer-events-none absolute -inset-6 rounded-[2.5rem] opacity-70 blur-2xl"
                style={{
                  background:
                    "radial-gradient(circle at 30% 40%, rgba(89,94,229,0.22), transparent 55%), radial-gradient(circle at 80% 60%, rgba(139,135,242,0.18), transparent 50%)",
                }}
              />

              <div className="relative overflow-hidden rounded-[1.75rem] sm:rounded-[2rem] border border-white/80 bg-white/80 shadow-[0_40px_100px_-40px_rgba(89,94,229,0.45)] backdrop-blur-xl">
                <div className="grid lg:grid-cols-[1.05fr_0.95fr] min-h-[380px] sm:min-h-[420px]">
                  {/* Visual pane */}
                  <div className="relative overflow-hidden bg-gradient-to-br from-[#F2F0FF] via-[#FBFAFF] to-[#EDEAF8] p-6 sm:p-10">
                    <div
                      className="pointer-events-none absolute inset-0 opacity-40"
                      style={{
                        backgroundImage:
                          "radial-gradient(#C5C2F7 0.8px, transparent 0.8px)",
                        backgroundSize: "20px 20px",
                      }}
                    />
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={current.title}
                        initial={{ opacity: 0, scale: 0.94, y: 18 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 1.04, y: -12 }}
                        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                        className="relative flex h-full flex-col justify-between"
                      >
                        <div className="inline-flex w-fit items-center gap-2 rounded-full border border-[#595EE5]/15 bg-white/70 px-3 py-1 text-xs font-semibold text-[#595EE5] backdrop-blur-sm">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#595EE5] animate-pulse" />
                          {current.accent}
                        </div>

                        <div className="my-10 flex justify-center sm:my-12">
                          <div className="relative">
                            <div className="absolute -inset-8 rounded-full bg-[#595EE5]/12 blur-2xl" />
                            <div
                              className="relative flex h-28 w-28 sm:h-36 sm:w-36 items-center justify-center text-[#595EE5]"
                              style={{
                                borderRadius: "46% 54% 48% 52% / 52% 44% 56% 48%",
                                background: "linear-gradient(150deg, #F7F5FF 0%, #E8E3FA 100%)",
                                border: "1.5px solid #D2CCEF",
                                boxShadow: "0 1px 0 #fff inset, 0 18px 36px -20px rgba(20,28,37,0.3)",
                                transform: "rotate(-1.25deg)",
                              }}
                            >
                              <SvgIcon src={iconSrc} className="h-14 w-14 sm:h-16 sm:w-16" />
                            </div>
                            <motion.div
                              className="absolute -right-3 -top-3 flex h-10 w-10 items-center justify-center text-[#595EE5]"
                              style={{
                                borderRadius: "42% 58% 50% 50% / 48% 42% 58% 52%",
                                background: "#FBFAFF",
                                border: "1px solid #D9D4F0",
                                boxShadow: "0 6px 14px -8px rgba(20,28,37,0.25)",
                              }}
                              animate={{ y: [0, -6, 0] }}
                              transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
                            >
                              <SvgIcon src={featureIconSrc.zap} className="h-4 w-4" />
                            </motion.div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <p className="font-hero-body text-xs text-[#141C25]/40">
                            Feature {active + 1} of {features.length}
                          </p>
                          <div className="flex gap-1.5">
                            {features.map((_, i) => (
                              <button
                                key={i}
                                type="button"
                                aria-label={`Go to feature ${i + 1}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  pause();
                                  setActive(i);
                                }}
                                className={`h-1.5 rounded-full transition-all duration-300 ${
                                  i === active ? "w-6 bg-[#595EE5]" : "w-1.5 bg-[#C5C2F7] hover:bg-[#A9A6EF]"
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Copy pane */}
                  <div className="relative flex flex-col justify-center border-t border-[#EAE7FE] bg-white p-6 sm:p-10 lg:border-t-0 lg:border-l">
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={`copy-${current.title}`}
                        initial={{ opacity: 0, x: 16 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -12 }}
                        transition={{ duration: 0.35, ease: "easeOut" }}
                      >
                        <p className="font-hero-body text-xs font-semibold uppercase tracking-[0.16em] text-[#595EE5]">
                          Spotlight
                        </p>
                        <h3 className="mt-3 font-hero-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#141C25]">
                          {current.title}
                        </h3>
                        <p className="mt-4 font-hero-body text-sm sm:text-base leading-relaxed text-[#141C25]/55">
                          {current.desc}
                        </p>
                      </motion.div>
                    </AnimatePresence>

                    <div className="mt-8 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          go(-1);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E0DCF2] bg-[#FBFAFF] text-[#141C25] hover:border-[#595EE5]/40 hover:text-[#595EE5] transition-colors"
                        aria-label="Previous feature"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          go(1);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E0DCF2] bg-[#FBFAFF] text-[#141C25] hover:border-[#595EE5]/40 hover:text-[#595EE5] transition-colors"
                        aria-label="Next feature"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          pause();
                          setShowAll(true);
                        }}
                        className="ml-auto inline-flex items-center gap-2 rounded-full bg-[#595EE5] px-5 py-2.5 font-hero-display text-sm font-semibold text-white shadow-[0_12px_30px_-12px_rgba(89,94,229,0.7)] hover:bg-[#4a4fd4] transition-colors"
                      >
                        All Features
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {!paused && (
                  <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-[#EAE7FE]">
                    <motion.div
                      key={`bar-${active}`}
                      className="h-full bg-gradient-to-r from-[#595EE5] to-[#8B87F2]"
                      initial={{ width: "0%" }}
                      animate={{ width: "100%" }}
                      transition={{ duration: INTERVAL_MS / 1000, ease: "linear" }}
                    />
                  </div>
                )}
              </div>
            </div>

            <div
              ref={tabsRef}
              className="mt-8 flex gap-2.5 overflow-x-auto pb-1"
              style={{ scrollbarWidth: "none" }}
            >
              {features.map((item, i) => {
                const isActive = i === active;
                return (
                  <button
                    key={item.title}
                    type="button"
                    data-tab={i}
                    onClick={() => {
                      pause();
                      setActive(i);
                      centerTab(i);
                    }}
                    className={`group flex shrink-0 items-center gap-2 rounded-2xl border px-3.5 py-2.5 transition-all duration-300 ${
                      isActive
                        ? "border-[#595EE5]/35 bg-white shadow-[0_10px_28px_-16px_rgba(89,94,229,0.55)]"
                        : "border-transparent bg-white/40 hover:bg-white/80 hover:border-[#E0DCF2]"
                    }`}
                  >
                    <span
                      className={`flex h-8 w-8 items-center justify-center transition-colors ${
                        isActive ? "bg-[#595EE5]/15 text-[#595EE5]" : "bg-[#595EE5]/8 text-[#595EE5]/80"
                      }`}
                      style={{
                        borderRadius: isActive ? "40% 60% 52% 48% / 48% 42% 58% 52%" : "48% 52% 45% 55% / 52% 48% 52% 48%",
                      }}
                    >
                      <SvgIcon src={item.icon} className="h-4 w-4" />
                    </span>
                    <span
                      className={`font-hero-display text-xs sm:text-sm font-semibold whitespace-nowrap ${
                        isActive ? "text-[#141C25]" : "text-[#141C25]/40"
                      }`}
                    >
                      {item.title}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <AnimatePresence>
          {showAll && (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.4 }}
              className="mx-auto max-w-7xl"
            >
              <div className="mb-8 flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setShowAll(false);
                    setPaused(false);
                  }}
                  className="inline-flex items-center gap-2 rounded-full border border-[#E0DCF2] bg-white px-4 py-2 font-hero-display text-sm font-semibold text-[#595EE5] hover:border-[#595EE5]/35 transition-colors"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Back to showcase
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
                {features.map((f, i) => (
                  <motion.article
                    key={f.title}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.03, duration: 0.35 }}
                    className="group flex h-full flex-col rounded-2xl border border-[#E0DCF2] bg-white/80 p-5 sm:p-6 backdrop-blur-sm transition-all duration-300 hover:-translate-y-1 hover:border-[#C5C2F7] hover:shadow-[0_20px_40px_-28px_rgba(89,94,229,0.45)]"
                  >
                    <div
                      className="mb-4 flex h-11 w-11 items-center justify-center text-[#595EE5] transition-transform duration-300 group-hover:scale-105"
                      style={{
                        borderRadius: "44% 56% 50% 50% / 50% 42% 58% 50%",
                        background: "linear-gradient(145deg, #F6F4FF, #EBE6FA)",
                        border: "1px solid #D8D2F0",
                      }}
                    >
                      <SvgIcon src={f.icon} className="h-5 w-5" />
                    </div>
                    <h3 className="font-hero-display text-base sm:text-lg font-semibold text-[#141C25]">
                      {f.title}
                    </h3>
                    <p className="mt-2 font-hero-body text-sm leading-relaxed text-[#141C25]/55">
                      {f.desc}
                    </p>
                  </motion.article>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
};

export default FeatureSpotlight;
