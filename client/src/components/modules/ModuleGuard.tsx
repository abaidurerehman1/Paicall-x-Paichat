/**
 * PLT-04: shows an explanation instead of a page whose module is off for the account
 * (not in the plan → upgrade; switched off → Settings → Business; admin → support).
 */
import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Lock, Power } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/layout/EmptyState";
import { useModules } from "@/hooks/use-modules";
import { TeamAuth } from "@/lib/team-auth";
import { MODULE_BY_ID } from "@shared/modules";

export function ModuleGuard({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { blockedRoute } = useModules();
  const blocked = blockedRoute(location);
  if (!blocked) return <>{children}</>;
  const label = MODULE_BY_ID[blocked.id].label;
  const isMember = TeamAuth.isAuthenticated();

  return (
    <div className="py-16" data-testid={`module-off-${blocked.id}`}>
      {blocked.reason === "plan" ? (
        <EmptyState
          icon={Lock}
          title={`${label} is not in your plan`}
          description={isMember ? "Ask the account owner to upgrade the plan." : "Upgrade your plan to use it."}
          action={isMember ? undefined : <Button asChild><Link href="/app/billing?tab=plans">See plans</Link></Button>}
        />
      ) : blocked.reason === "owner" ? (
        <EmptyState
          icon={Power}
          title={`${label} is switched off`}
          description={isMember ? "The account owner switched this off." : "It was switched off for this account in Settings → Business."}
          action={isMember ? undefined : <Button asChild><Link href="/app/settings?tab=business">Turn it on</Link></Button>}
        />
      ) : (
        <EmptyState icon={Lock} title={`${label} is not available`} description="It was switched off for this account by the platform. Contact support." />
      )}
    </div>
  );
}
