import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

export type RevealAnimation = "fade-up" | "clip-up" | "fade-left" | "fade-right" | "scale-up";

/**
 * Animates from 0 to `target` over `durationMs` when `isActive` becomes true.
 */
export function useCountUp(target: number, isActive: boolean, durationMs: number) {
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (!isActive || target <= 0) return;
    let start: number | null = null;
    let frame = 0;

    const tick = (ts: number) => {
      if (start === null) start = ts;
      const t = Math.min(1, (ts - start) / durationMs);
      setValue(Math.round(target * t));
      if (t < 1) frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isActive, target, durationMs]);

  return value;
}

export function useScrollReveal(options?: { threshold?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setIsVisible(true);
      },
      { threshold: options?.threshold ?? 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [options?.threshold]);

  return { ref, isVisible };
}

export function getRevealStyle(
  visible: boolean,
  animation: RevealAnimation,
  delayMs: number,
  /** Legacy fourth argument from older call sites; ignored (duration is fixed in CSS). */
  _durationMs?: number,
): CSSProperties {
  const delay = `${delayMs}ms`;
  const easing = "cubic-bezier(0.16, 1, 0.3, 1)";
  const transition = `opacity 0.65s ${easing} ${delay}, transform 0.65s ${easing} ${delay}, clip-path 0.65s ${easing} ${delay}`;

  if (visible) {
    return {
      opacity: 1,
      transform: "translate(0, 0) scale(1)",
      clipPath: "inset(0 0 0 0)",
      transition,
    };
  }

  switch (animation) {
    case "clip-up":
      return {
        opacity: 0,
        transform: "translateY(20px)",
        clipPath: "inset(0 0 100% 0)",
        transition,
      };
    case "fade-left":
      return {
        opacity: 0,
        transform: "translateX(-20px)",
        transition: `opacity 0.65s ${easing} ${delay}, transform 0.65s ${easing} ${delay}`,
      };
    case "fade-right":
      return {
        opacity: 0,
        transform: "translateX(20px)",
        transition: `opacity 0.65s ${easing} ${delay}, transform 0.65s ${easing} ${delay}`,
      };
    case "scale-up":
      return {
        opacity: 0,
        transform: "scale(0.94)",
        transition: `opacity 0.65s ${easing} ${delay}, transform 0.65s ${easing} ${delay}`,
      };
    case "fade-up":
    default:
      return {
        opacity: 0,
        transform: "translateY(20px)",
        transition: `opacity 0.65s ${easing} ${delay}, transform 0.65s ${easing} ${delay}`,
      };
  }
}
