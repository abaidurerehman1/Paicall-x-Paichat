/**
 * Live notifications over WebSocket (/ws/notifications, server/notifications/realtime.ts): when the account's
 * notifications change, the bell and banner queries are refreshed at once. One connection is shared by every
 * component that uses the hook; it reconnects with backoff, and while it is down useLiveNotifications() returns
 * false so callers fall back to polling.
 */
import { useEffect, useSyncExternalStore } from "react";
import { AuthStorage } from "@/lib/auth-storage";
import { queryClient } from "@/lib/queryClient";

/** The queries a notification change affects. */
const NOTIFICATION_QUERIES = ["/api/notifications", "/api/notifications/unread-count", "/api/notifications/banner"];

let socket: WebSocket | null = null;
let users = 0;
let connected = false;
let attempt = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function setConnected(value: boolean) {
  if (connected === value) return;
  connected = value;
  for (const notify of listeners) notify();
}

function refresh() {
  for (const key of NOTIFICATION_QUERIES) queryClient.invalidateQueries({ queryKey: [key] });
}

function connect() {
  const token = AuthStorage.getAuthHeader()?.replace(/^Bearer\s+/i, "");
  if (!token) return;
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${window.location.host}/ws/notifications?token=${encodeURIComponent(token)}`);
  socket = ws;
  ws.onmessage = (m) => {
    try {
      const e = JSON.parse(m.data) as { type: string };
      if (e.type === "ready") { attempt = 0; setConnected(true); }
      else if (e.type === "changed" || e.type === "resync") refresh();
    } catch {
      // ignore malformed messages
    }
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    setConnected(false);
    if (users === 0) return;
    // Reconnect with backoff, then re-read: changes may have been missed meanwhile.
    const delay = Math.min(30_000, 1000 * 2 ** attempt++);
    retryTimer = setTimeout(() => { retryTimer = null; connect(); refresh(); }, delay);
  };
  ws.onerror = () => ws.close();
}

function start() {
  if (users++ === 0) connect();
}

function stop() {
  if (--users > 0) return;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  socket?.close();
  socket = null;
  attempt = 0;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Keeps the live connection open while mounted; true while it is connected (no need to poll). */
export function useLiveNotifications(): boolean {
  useEffect(() => {
    start();
    return stop;
  }, []);
  return useSyncExternalStore(subscribe, () => connected);
}
