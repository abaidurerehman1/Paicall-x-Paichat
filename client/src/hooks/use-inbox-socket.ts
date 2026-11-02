/**
 * CHT-05: live inbox updates over WebSocket (/ws/inbox). Uses the same login token as the API;
 * reconnects with backoff. Events only say what changed; callers re-read through the API.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthStorage } from "@/lib/auth-storage";

export type InboxEvent =
  | { type: "event"; kind: "message" | "message_update" | "conversation" | "handover"; conversationId: string; messageId: string | null; reason?: string }
  | { type: "typing"; conversationId: string; name: string }
  | { type: "resync" }
  | { type: "ready" };

export function useInboxSocket(onEvent: (e: InboxEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const socket = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let closed = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const token = AuthStorage.getAuthHeader()?.replace(/^Bearer\s+/i, "");
      if (!token) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${window.location.host}/ws/inbox?token=${encodeURIComponent(token)}`);
      socket.current = ws;
      ws.onmessage = (m) => {
        try {
          const e = JSON.parse(m.data) as InboxEvent;
          if (e.type === "ready") { attempt = 0; setConnected(true); }
          handler.current(e);
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (closed) return;
        // After a drop, refresh once connected again (events may have been missed).
        const delay = Math.min(30_000, 1000 * 2 ** attempt++);
        timer = setTimeout(() => { connect(); handler.current({ type: "resync" }); }, delay);
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      socket.current?.close();
    };
  }, []);

  const lastTyping = useRef(0);
  /** Tell other staff you are typing in a conversation (at most every 3 s). */
  const sendTyping = useCallback((conversationId: string) => {
    if (Date.now() - lastTyping.current < 3000) return;
    lastTyping.current = Date.now();
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: "typing", conversationId }));
  }, []);

  return { connected, sendTyping };
}
