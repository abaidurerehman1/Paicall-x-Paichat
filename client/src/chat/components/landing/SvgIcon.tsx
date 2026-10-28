import { cn } from "@/chat/lib/utils";

/**
 * Solar Bold Duotone SVGs with professional two-tone brand colors
 * (#595EE5 primary + #A8ACF5 secondary). Static assets under /public/icons.
 */
export function SvgIcon({
  src,
  className,
  title,
}: {
  src: string;
  className?: string;
  title?: string;
}) {
  return (
    <img
      src={src}
      alt={title || ""}
      aria-hidden={title ? undefined : true}
      draggable={false}
      className={cn("inline-block shrink-0 object-contain select-none", className)}
    />
  );
}

export const featureIconSrc = {
  catalog: "/chat-assets/icons/features/catalog.svg",
  voice: "/chat-assets/icons/features/voice.svg",
  knowledge: "/chat-assets/icons/features/knowledge.svg",
  leads: "/chat-assets/icons/features/leads.svg",
  analytics: "/chat-assets/icons/features/analytics.svg",
  embed: "/chat-assets/icons/features/embed.svg",
  customize: "/chat-assets/icons/features/customize.svg",
  security: "/chat-assets/icons/features/security.svg",
  zap: "/chat-assets/icons/features/zap.svg",
  multibot: "/chat-assets/icons/features/multibot.svg",
  api: "/chat-assets/icons/features/api.svg",
  webhook: "/chat-assets/icons/features/webhook.svg",
} as const;

export const howIconSrc = {
  upload: "/chat-assets/icons/how/upload.svg",
  customize: "/chat-assets/icons/how/customize.svg",
  voice: "/chat-assets/icons/how/voice.svg",
  embed: "/chat-assets/icons/how/embed.svg",
} as const;
