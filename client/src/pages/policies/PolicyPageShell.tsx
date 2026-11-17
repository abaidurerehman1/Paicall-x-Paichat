import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Mic2 } from "lucide-react";
import { useLocation } from "wouter";
import { useBranding } from "@/components/BrandingProvider";

/**
 * The platform's public contact address for privacy questions: Admin → Branding → "Admin Email", which the
 * public /api/branding endpoint already serves. Null when it is not configured.
 */
export function usePolicyContactEmail(): string | null {
  const { data } = useQuery<{ admin_email?: string | null }>({ queryKey: ["/api/branding"], staleTime: 1000 * 60 * 5 });
  const email = typeof data?.admin_email === "string" ? data.admin_email.trim() : "";
  return email || null;
}

/** Shared frame of the public policy pages: logo header with a way back home, then the readable content column. */
export function PolicyPageShell({ children }: { children: ReactNode }) {
  const [, setLocation] = useLocation();
  const { branding, currentLogo } = useBranding();

  return (
    <div className="min-h-screen bg-background">
      <nav className="border-b bg-background sticky top-0 z-50 backdrop-blur-md bg-background/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-20">
            <div className="flex items-center gap-2 cursor-pointer" onClick={() => setLocation("/")}>
              {currentLogo ? (
                <img
                  src={currentLogo}
                  alt={branding.app_name}
                  className="h-10 w-auto max-w-[180px] object-contain"
                  data-testid="img-policy-logo"
                />
              ) : (
                <>
                  <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-brand-blue to-brand-teal flex items-center justify-center">
                    <Mic2 className="h-6 w-6 text-foreground" />
                  </div>
                  <span className="text-2xl font-bold bg-gradient-to-r from-slate-900 to-slate-700 dark:from-white dark:to-slate-300 bg-clip-text text-transparent">
                    {branding.app_name}
                  </span>
                </>
              )}
            </div>
            <Button variant="ghost" onClick={() => setLocation("/")} data-testid="button-back-home">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Home
            </Button>
          </div>
        </div>
      </nav>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="prose prose-slate dark:prose-invert max-w-none">{children}</div>
      </div>
    </div>
  );
}
