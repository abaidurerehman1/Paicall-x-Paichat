import { useLayoutEffect, useRef } from "react";
import {
  ShoppingBag,
  Mic,
  BarChart3,
  Globe,
  MessageSquare,
  Brain,
  Palette,
  Shield,
  Zap,
  Users,
  FileText,
  Code2,
} from "lucide-react";
import { gsap, ScrollTrigger } from "@/chat/lib/gsap";
import { prefersReducedMotion } from "@/chat/lib/landing-motion";

const features = [
  {
    icon: ShoppingBag,
    title: "Product Catalog AI",
    desc: "Upload your products and let AI recommend, upsell, and close sales automatically in every conversation.",
  },
  {
    icon: Mic,
    title: "Voice Sales Agent",
    desc: "Customers can talk to your AI agent by voice — it listens, understands, and responds instantly like a real salesperson.",
  },
  {
    icon: Brain,
    title: "Knowledge Base Training",
    desc: "Train on PDFs, docs, URLs, and FAQs. Your chatbot becomes an expert on your brand, policies, and products.",
  },
  {
    icon: MessageSquare,
    title: "Lead Capture & CRM",
    desc: "Automatically collect customer names and emails during conversations. Export leads anytime.",
  },
  {
    icon: BarChart3,
    title: "Real-Time Analytics",
    desc: "Track conversations, conversion rates, popular products, and customer satisfaction in a live dashboard.",
  },
  {
    icon: Globe,
    title: "Embed Anywhere",
    desc: "Add to your Shopify, WordPress, or any website with a single line of code. Widget or full-page chat.",
  },
  {
    icon: Palette,
    title: "Full Customization",
    desc: "Match your brand — custom colors, fonts, avatars, welcome messages, quick replies, and bubble styles.",
  },
  {
    icon: Shield,
    title: "Enterprise Security",
    desc: "Row-level data isolation, encrypted storage, and domain whitelisting to keep your data safe.",
  },
  {
    icon: Zap,
    title: "Instant Responses",
    desc: "Streaming AI responses appear in real-time — no waiting. Customers get answers in milliseconds.",
  },
  {
    icon: Users,
    title: "Multi-Chatbot Management",
    desc: "Create separate chatbots for different stores, brands, or departments — all from one dashboard.",
  },
  {
    icon: FileText,
    title: "API & Developer Access",
    desc: "Full REST API with API key management for developers to integrate chatbot into any custom workflow.",
  },
  {
    icon: Code2,
    title: "Webhooks & Notifications",
    desc: "Get notified via email when new conversations start. Integrate with your existing tools and CRM.",
  },
];

const FeaturesSection = () => {
  const sectionRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      const cards = gsap.utils.toArray<HTMLElement>("[data-feature-card]");
      const headingKids = gsap.utils.toArray<HTMLElement>("[data-features-heading] > *");

      // Always keep content visible if motion is reduced or animation fails
      gsap.set([...headingKids, ...cards], { clearProps: "opacity,transform" });

      if (prefersReducedMotion()) return;

      gsap.fromTo(
        headingKids,
        { opacity: 0, y: 22 },
        {
          opacity: 1,
          y: 0,
          duration: 0.7,
          stagger: 0.1,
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

      ScrollTrigger.batch(cards, {
        start: "top 92%",
        once: true,
        onEnter: (batch) => {
          gsap.fromTo(
            batch,
            { opacity: 0, y: 24 },
            {
              opacity: 1,
              y: 0,
              duration: 0.55,
              stagger: 0.05,
              ease: "power2.out",
              overwrite: true,
            },
          );
        },
      });
    }, sectionRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      id="features"
      ref={sectionRef}
      className="relative pt-10 sm:pt-14 pb-20 sm:pb-28"
    >
      <div
        className="pointer-events-none absolute inset-0"
        aria-hidden
        style={{
          background:
            "radial-gradient(ellipse 70% 40% at 50% 0%, #EDEAF8 0%, transparent 60%)",
        }}
      />

      <div className="container relative px-4 sm:px-6">
        <div data-features-heading className="mx-auto mb-12 sm:mb-16 max-w-3xl text-center">
          <p className="mb-4 font-hero-body text-sm font-semibold tracking-wide text-[#595EE5]">
            All Features
          </p>
          <h2 className="font-hero-display text-3xl sm:text-4xl md:text-5xl font-semibold tracking-[-0.03em] text-[#141C25] leading-[1.15]">
            Everything your store needs to{" "}
            <span className="text-[#595EE5]">sell more</span>
          </h2>
          <p className="mx-auto mt-5 max-w-2xl font-hero-body text-base sm:text-lg leading-relaxed text-[#141C25]/55">
            A complete AI sales platform built for e-commerce — from product recommendations to
            lead capture and analytics.
          </p>
        </div>

        <div
          data-features-grid
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5"
        >
          {features.map((f) => (
            <article
              key={f.title}
              data-feature-card
              className="group flex h-full flex-col rounded-2xl border border-[#E0DCF2] bg-white/70 p-5 sm:p-6 backdrop-blur-sm transition-all duration-300 hover:border-[#C5C2F7] hover:bg-white hover:-translate-y-1"
            >
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-[#595EE5]/10 text-[#595EE5] transition-transform duration-300 group-hover:scale-105">
                <f.icon className="h-5 w-5" strokeWidth={2} />
              </div>
              <h3 className="font-hero-display text-base sm:text-lg font-semibold tracking-tight text-[#141C25]">
                {f.title}
              </h3>
              <p className="mt-2 font-hero-body text-sm leading-relaxed text-[#141C25]/55">
                {f.desc}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
};

export default FeaturesSection;
