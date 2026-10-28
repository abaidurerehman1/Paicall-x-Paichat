import { useReducedMotion } from "framer-motion";
import { useScrollReveal, getRevealStyle } from "@/hooks/useScrollReveal";
import { Mic, Phone, Globe, Database, Webhook } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ComponentType } from "react";

interface OrbitNode {
  key: string;
  icon: ComponentType<{ className?: string }>;
  x: number; // % of container width
  y: number; // % of container height
  iconColor: string;
  badgeBg: string;
}

// These four must stay in step with what actually ships. This section previously
// advertised chat, SMS, email and WhatsApp as live channels: chat and SMS have no
// implementation at all, and email/WhatsApp exist only as flow nodes that require the
// optional `plugins/messaging` package, which is not part of this build. Everything
// listed below is backed by shipping code:
//   phone    -> server/routes.ts:1639-1641 (inbound + outbound Twilio/Plivo webhooks)
//   widget   -> client/public/widget/embed.js (browser mic, embeddable)
//   crm      -> client/src/pages/CRMPage.tsx + server/engines/crm/lead-processor.service.ts
//   webhooks -> webhookSubscriptions (server/storage.ts:2033+)
const ORBIT_NODES: OrbitNode[] = [
  { key: "phone", icon: Phone, x: 18, y: 22, iconColor: "text-brand-blue", badgeBg: "bg-white/80" },
  { key: "widget", icon: Globe, x: 82, y: 22, iconColor: "text-brand-teal", badgeBg: "bg-white/80" },
  { key: "crm", icon: Database, x: 18, y: 78, iconColor: "text-brand-blue", badgeBg: "bg-white/80" },
  { key: "webhooks", icon: Webhook, x: 82, y: 78, iconColor: "text-brand-teal", badgeBg: "bg-white/80" },
];

export function OmniChannelSection() {
  const { ref: headerRef, isVisible: headerVisible } = useScrollReveal();
  const { ref: diagramRef, isVisible: diagramVisible } = useScrollReveal({ threshold: 0.15 });
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion() ?? false;

  return (
    <section
      className="relative overflow-hidden bg-transparent py-20 md:py-32"
      data-testid="omnichannel-section"
    >
      <div className="pointer-events-none absolute top-0 left-1/2 h-[500px] w-[500px] -translate-x-1/2 rounded-full bg-brand-blue/[0.04] blur-[120px]" />

      <div className="relative mx-auto max-w-[1320px] px-5 sm:px-6 lg:px-8">
        <div className="mb-14 text-center md:mb-20" ref={headerRef}>
          <p
            className="font-body mb-4 text-xs font-semibold tracking-[0.2em] text-brand-teal uppercase"
            style={getRevealStyle(headerVisible, "fade-up", 0)}
          >
            {t("landing.omniChannel.label")}
          </p>
          <h2
            className="font-heading text-hero-foreground text-balance text-2xl font-normal sm:text-3xl md:text-4xl lg:text-5xl"
            style={getRevealStyle(headerVisible, "clip-up", 100)}
          >
            {t("landing.omniChannel.title")}
          </h2>
          <p
            className="font-body text-hero-muted mx-auto mt-5 max-w-xl text-sm sm:text-base"
            style={getRevealStyle(headerVisible, "fade-up", 200)}
          >
            {t("landing.omniChannel.subtitle")}
          </p>
        </div>

        {/* Radial diagram */}
        <div
          className="relative mx-auto aspect-square w-full max-w-[520px]"
          ref={diagramRef}
          style={getRevealStyle(diagramVisible, "scale-up", 0)}
        >
          {/* Concentric rings */}
          <div className="absolute inset-[6%] rounded-full border border-white/10" />
          <div className="absolute inset-[22%] rounded-full border border-white/10" />

          {/* Center: Voice */}
          <div
            className="absolute left-1/2 top-1/2 flex h-[22%] w-[22%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-1.5 rounded-[22%] bg-gradient-to-br from-blue-500 via-teal-500 to-blue-600 shadow-lg shadow-blue-500/25"
            data-testid="omnichannel-node-voice"
          >
            {!reducedMotion && (
              <div className="absolute inset-0 -z-10 animate-ping rounded-[22%] bg-blue-400/20 [animation-duration:2.5s]" />
            )}
            <Mic className="h-[26%] w-[26%] text-white" />
            <span className="font-body text-[11px] font-bold uppercase tracking-wider text-white sm:text-xs">
              {t("landing.omniChannel.voice")}
            </span>
          </div>

          {/* Orbit nodes */}
          {ORBIT_NODES.map((node, i) => {
            const Icon = node.icon;
            return (
              // Positioning wrapper only: left/top + the -50%/-50% centering transform.
              // The reveal animation below sets its own inline `transform` (via
              // getRevealStyle) — putting that on this same element would overwrite the
              // centering transform (inline styles win over the Tailwind translate classes),
              // pushing every node down-and-right from where it should sit and letting
              // wide labels like "WhatsApp" spill outside the diagram's edge.
              <div
                key={node.key}
                className="absolute w-[19%] -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${node.x}%`, top: `${node.y}%` }}
                data-testid={`omnichannel-node-${node.key}`}
              >
                <div
                  className="flex flex-col items-center gap-2 transition-transform duration-500 hover:-translate-y-1"
                  style={getRevealStyle(diagramVisible, "scale-up", 150 + i * 100)}
                >
                  <div
                    className={`flex aspect-square w-full items-center justify-center rounded-2xl border border-white/15 shadow-sm ${node.badgeBg} backdrop-blur-sm`}
                  >
                    <Icon className={`h-[38%] w-[38%] ${node.iconColor}`} />
                  </div>
                  <span className="font-body text-hero-foreground w-full break-words text-center text-[10px] font-semibold uppercase tracking-wider sm:text-xs">
                    {t(`landing.omniChannel.${node.key}`)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Channel descriptions */}
        <div className="mx-auto mt-16 flex max-w-4xl flex-wrap justify-center gap-x-8 gap-y-8 md:mt-20 lg:flex-nowrap lg:gap-6">
          {[{ key: "voice" }, ...ORBIT_NODES].map((node, i) => (
            <div
              key={node.key}
              className="w-[calc(50%-1rem)] text-center sm:w-[calc(33.333%-1.5rem)] lg:w-0 lg:flex-1 lg:text-left"
              style={getRevealStyle(diagramVisible, "fade-up", 400 + i * 80)}
            >
              <p className="font-heading text-hero-foreground mb-1 text-sm font-semibold">
                {t(`landing.omniChannel.${node.key}`)}
              </p>
              <p className="font-body text-hero-muted text-xs leading-relaxed">
                {t(`landing.omniChannel.${node.key}Desc`)}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export default OmniChannelSection;
