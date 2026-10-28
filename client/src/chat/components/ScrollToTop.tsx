import { useEffect } from "react";
import { useLocation } from "@/chat/lib/router";

type LocState = { scrollTo?: string } | null;

/** Scroll to top on pathname change (section links handle their own scroll). */
const ScrollToTop = () => {
  const { pathname, hash, state } = useLocation();

  useEffect(() => {
    if ((state as LocState)?.scrollTo) return;
    if (pathname === "/" && hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
};

export default ScrollToTop;
