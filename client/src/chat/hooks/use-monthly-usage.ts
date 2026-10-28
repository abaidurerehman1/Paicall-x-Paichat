import { useEffect, useState } from "react";
import { api } from "@/chat/lib/api";
import { useAuth } from "@/chat/contexts/AuthContext";
import { useSubscription } from "@/chat/hooks/use-subscription";

export function useMonthlyUsage() {
  const { user } = useAuth();
  const { limits } = useSubscription();
  const [used, setUsed] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setUsed(0);
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await api<{ monthly_messages: number }>("/api/analytics");
        if (!cancelled) setUsed(data.monthly_messages || 0);
      } catch {
        if (!cancelled) setUsed(0);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  return {
    used,
    messagesUsed: used,
    limit: limits.messagesPerMonth,
    loading,
  };
}
