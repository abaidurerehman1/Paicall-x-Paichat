import { useEffect, useState } from "react";
import { api } from "@/chat/lib/api";
import { useAuth } from "@/chat/contexts/AuthContext";

export function useRole() {
  const { user } = useAuth();
  const [state, setState] = useState({
    isAdmin: false,
    isSuperAdmin: false,
    isModerator: false,
    loading: true,
    roles: [] as string[],
  });

  useEffect(() => {
    if (!user) {
      setState({
        isAdmin: false,
        isSuperAdmin: false,
        isModerator: false,
        loading: false,
        roles: [],
      });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await api<{
          isAdmin: boolean;
          isSuperAdmin: boolean;
          isModerator: boolean;
          roles: string[];
        }>("/api/auth/roles");
        if (!cancelled) {
          setState({
            isAdmin: data.isAdmin,
            isSuperAdmin: data.isSuperAdmin,
            isModerator: data.isModerator,
            roles: data.roles || [],
            loading: false,
          });
        }
      } catch {
        if (!cancelled) setState((s) => ({ ...s, loading: false }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  return state;
}
