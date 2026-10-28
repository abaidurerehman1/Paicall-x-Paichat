import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { X, Zap, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/components/BrandingProvider";

const DISMISS_STORAGE_KEY = "mcp_announcement_dismissed_at";
const DISMISS_TTL_MS = 1000 * 60 * 60 * 24 * 14; // re-show after 14 days

export function McpAnnouncementPopup() {
  const [isOpen, setIsOpen] = useState(false);
  const [, setLocation] = useLocation();
  const { branding } = useBranding();

  useEffect(() => {
    try {
      const dismissedAt = localStorage.getItem(DISMISS_STORAGE_KEY);
      if (dismissedAt && Date.now() - Number(dismissedAt) < DISMISS_TTL_MS) {
        return;
      }
    } catch {
      // localStorage unavailable — show the popup anyway
    }

    const timer = setTimeout(() => setIsOpen(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  const dismiss = () => {
    setIsOpen(false);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore
    }
  };

  const handleLearnMore = () => {
    dismiss();
    setLocation("/login");
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={dismiss}
            data-testid="mcp-announcement-overlay"
          />

          {/*
            This wrapper does ONLY static centering (fixed + inset-0 + flex center).
            Framer Motion takes over the `transform` CSS property entirely once you
            animate `scale`/`y` on a motion.div, which would silently wipe out
            Tailwind's -translate-x-1/2 -translate-y-1/2 centering classes if they
            lived on the same element the animation runs on. Keeping the animated
            motion.div nested *inside* a plain centering wrapper avoids that clash.
          */}
          <div className="fixed inset-0 z-[101] flex items-center justify-center p-4 pointer-events-none">
            <motion.div
              className="w-full max-w-md pointer-events-auto"
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              transition={{ type: "spring", duration: 0.5 }}
              data-testid="mcp-announcement-popup"
            >
              <div className="relative bg-[#0d1a2d] rounded-2xl p-6 md:p-8 border border-gray-700/50 shadow-2xl">
                <button
                  onClick={dismiss}
                  className="absolute top-4 right-4 text-gray-400 hover:text-white transition-colors"
                  data-testid="button-mcp-announcement-close"
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>

                <div className="flex items-center gap-2 mb-4">
                  <Zap className="h-5 w-5 text-teal-400" />
                  <span className="text-teal-400 font-semibold text-sm tracking-wide">
                    NEW
                  </span>
                </div>

                <h2 className="text-2xl md:text-3xl font-bold text-white mb-3">
                  MCP is here
                </h2>

                <p className="text-gray-400 mb-6">
                  Connect {branding.app_name || "your account"} directly to Claude, ChatGPT, and
                  other MCP-compatible AI agents. Create and manage voice agents, campaigns, and
                  calls in plain English — no dashboard required.
                </p>

                <Button
                  onClick={handleLearnMore}
                  className="w-full h-12 bg-gradient-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-semibold rounded-full text-base mb-4"
                  data-testid="button-mcp-announcement-cta"
                >
                  Get Started
                  <ArrowRight className="ml-2 h-5 w-5" />
                </Button>

                <button
                  onClick={dismiss}
                  className="w-full text-center text-gray-500 hover:text-gray-300 text-sm transition-colors"
                  data-testid="button-mcp-announcement-dismiss"
                >
                  Maybe later
                </button>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
