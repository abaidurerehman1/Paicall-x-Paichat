import { gsap } from "@/chat/lib/gsap";

export const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const revealDefaults = {
  ease: "power3.out" as const,
  duration: 0.85,
};

/** Soft fade-up used across landing sections. */
export function fadeUp(
  targets: gsap.TweenTarget,
  vars: gsap.TweenVars = {},
) {
  if (prefersReducedMotion()) {
    return gsap.set(targets, { opacity: 1, clearProps: "transform" });
  }
  return gsap.from(targets, {
    opacity: 0,
    y: 14,
    ...revealDefaults,
    ...vars,
  });
}
