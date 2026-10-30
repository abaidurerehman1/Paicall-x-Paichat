/**
 * PLT-04: which product modules are on for this account (shared/modules.ts).
 *
 * Fails open: while loading, on error, and for admin team sessions nothing is hidden. The
 * server enforces modules on the API anyway (server/middleware/module-gate.ts), so the
 * navigation never hides something by mistake.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AuthStorage } from "@/lib/auth-storage";
import { TeamAuth } from "@/lib/team-auth";
import { MODULE_BY_ID, moduleForRoute, type ModuleId, type ModuleState } from "@shared/modules";

export function useModules() {
  const signedIn = AuthStorage.isAuthenticated();
  const adminTeam = TeamAuth.isAdminTeamMember();
  const { data } = useQuery<{ data: ModuleState[] }>({
    queryKey: ["/api/module-access"],
    enabled: signedIn && !adminTeam,
    staleTime: 30_000,
    retry: false,
  });
  return useMemo(() => {
    const states = new Map<ModuleId, ModuleState>((data?.data ?? []).map((s) => [s.id, s]));
    const hiddenNavKeys = new Set<string>();
    for (const s of states.values()) if (!s.enabled) for (const k of MODULE_BY_ID[s.id]?.navKeys ?? []) hiddenNavKeys.add(k);
    return {
      states,
      hiddenNavKeys,
      isNavVisible: (key: string) => !hiddenNavKeys.has(key),
      /** The module state blocking this route, or null when the route is allowed. */
      blockedRoute: (path: string): ModuleState | null => {
        const id = moduleForRoute(path);
        const s = id ? states.get(id) : undefined;
        return s && !s.enabled ? s : null;
      },
    };
  }, [data]);
}
