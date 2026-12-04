import { useEffect } from "react";
import { useToast } from "@/hooks/use-toast";

/**
 * On a login page opened because the session expired (?expired=1, see lib/session-expired.ts): say so once, then
 * drop the flag from the address so a reload doesn't repeat it.
 */
export function useSessionExpiredNotice() {
  const { toast } = useToast();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("expired") !== "1") return;
    toast({ title: "Session expired", description: "Please log in again to continue." });
    url.searchParams.delete("expired");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [toast]);
}
