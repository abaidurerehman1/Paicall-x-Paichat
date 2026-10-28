/**
 * Chat pages' auth context (merged from PaiChat), backed by PaiCall's sign-in.
 * Same shape as PaiChat's: user is the chat profile from /api/chat-platform/me.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AuthStorage } from "@/lib/auth-storage";
import { ApiError, type ApiUser, authApi } from "@/chat/lib/api";

interface AuthContextType {
  session: { access_token: string; user: ApiUser } | null;
  user: ApiUser | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  loading: true,
  signOut: async () => {},
  refreshUser: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => {
    if (!AuthStorage.isAuthenticated()) {
      setUser(null);
      return;
    }
    try {
      const { user: me } = await authApi.me();
      setUser(me);
    } catch (err) {
      // PaiCall's guards handle real sign-out; keep the last profile on network blips.
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) setUser(null);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await refreshUser();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const signOut = async () => {
    authApi.signOut();
    setUser(null);
    window.location.href = "/";
  };

  const token = AuthStorage.getToken();
  const session = token && user ? { access_token: token, user } : null;

  // PaiChat filled user from storage on the first render; hooks such as useRole read
  // "no user yet" as "signed out" and pages redirect. Hold the chat pages until the
  // profile has loaded, as PaiChat's ProtectedRoute did.
  return (
    <AuthContext.Provider value={{ session, user, loading, signOut, refreshUser }}>
      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
};
