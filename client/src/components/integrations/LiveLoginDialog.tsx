/**
 * The live sign-in window for browser-session providers (server/integrations/browser): the provider's own sign-in
 * page runs in a browser on the server; this shows its picture and sends the owner's clicks, typing and scrolling
 * to it. The owner completes every sign-in step and check themselves, then presses "I'm signed in" and the server
 * stores the signed-in session (encrypted). Closing the dialog closes the window and stores nothing.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type WheelEvent, type ClipboardEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useToast } from "@/hooks/use-toast";

const KEY = "/api/integrations";
/** The keys the server accepts besides plain typing (server/integrations/browser/live-login.ts KEYS). */
const KEYS = new Set(["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);
const TYPE_CHUNK = 200;
/** Keystrokes are sent together after this pause (one round trip for a word, not one per letter). */
const TYPE_BATCH_MS = 60;

type Frame = { data: string; width: number; height: number };
type ServerMessage = { type: "frame"; data: string; width: number; height: number } | { type: "notice"; message: string } | { type: "closed"; reason: string };

const CLOSED: Record<string, string> = {
  timeout: "The sign-in window closed after 10 minutes. Start again when you're ready.",
  error: "The sign-in window stopped. Please start again.",
  cancelled: "The sign-in window was closed.",
};

function errorText(e: unknown) {
  return (e instanceof Error ? e.message : "Something went wrong").replace(/^\d+:\s*/, "");
}

export function LiveLoginDialog({ provider, onClose }: { provider: { id: string; name: string; instructions?: string | null }; onClose: () => void }) {
  const { toast } = useToast();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [closedReason, setClosedReason] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  const session = useRef<string | null>(null);
  const done = useRef(false); // finished or closed: nothing left to cancel
  const screen = useRef<HTMLDivElement | null>(null);
  const typed = useRef("");
  const typedTimer = useRef<number | null>(null);

  // Open the window, then its socket; close both when the dialog goes away.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await (await apiRequest("POST", `${KEY}/${provider.id}/live-login`)).json();
        const id: string = r.data.sessionId;
        session.current = id;
        if (!alive) return void apiRequest("DELETE", `${KEY}/live-login/${id}`).catch(() => {});
        setSessionId(id);
        // A real Chrome window opened on this computer: the owner signs in there, nothing is streamed.
        if (r.data.mode === "desktop") return void setDesktop(true);
        const token = AuthStorage.getAuthHeader()?.replace(/^Bearer\s+/i, "") ?? "";
        const proto = window.location.protocol === "https:" ? "wss" : "ws";
        const ws = new WebSocket(`${proto}://${window.location.host}/ws/integrations/live-login?token=${encodeURIComponent(token)}&session=${encodeURIComponent(id)}`);
        socket.current = ws;
        ws.onmessage = (ev) => {
          let m: ServerMessage;
          try { m = JSON.parse(String(ev.data)); } catch { return; }
          if (m.type === "frame") setFrame({ data: m.data, width: m.width, height: m.height });
          else if (m.type === "notice") setNotice(m.message);
          else if (m.type === "closed" && m.reason !== "finished") {
            done.current = true;
            setClosedReason(m.reason);
          }
        };
        ws.onclose = () => { if (alive && !done.current) setClosedReason((r) => r ?? "error"); };
        screen.current?.focus();
      } catch (e) {
        if (alive) setFailure(errorText(e));
      }
    })();
    return () => {
      alive = false;
      if (typedTimer.current) window.clearTimeout(typedTimer.current);
      socket.current?.close();
      if (session.current && !done.current) apiRequest("DELETE", `${KEY}/live-login/${session.current}`).catch(() => {});
    };
  }, [provider.id]);

  const send = (m: Record<string, unknown>) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify(m));
    if (m.type !== "scroll") setNotice(null); // the owner is acting on the last notice
  };
  /** Sends the keystrokes typed so far; called before any other input so everything arrives in order. */
  const flushTyped = () => {
    if (typedTimer.current) window.clearTimeout(typedTimer.current);
    typedTimer.current = null;
    const text = typed.current;
    typed.current = "";
    for (let i = 0; i < text.length; i += TYPE_CHUNK) send({ type: "type", text: text.slice(i, i + TYPE_CHUNK) });
  };
  const typeText = (text: string) => {
    typed.current += text;
    typedTimer.current ??= window.setTimeout(flushTyped, TYPE_BATCH_MS);
  };

  const onClick = (e: MouseEvent<HTMLImageElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    flushTyped();
    send({ type: "click", x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) });
    screen.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // shortcuts stay with this page (paste arrives as onPaste)
    if (KEYS.has(e.key)) {
      flushTyped();
      send({ type: "key", key: e.key });
    } else if (e.key.length === 1) {
      typeText(e.key);
    } else {
      return;
    }
    e.preventDefault();
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const text = e.clipboardData.getData("text");
    if (text) typeText(text);
    e.preventDefault();
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    flushTyped();
    send({ type: "scroll", dy: Math.round(e.deltaY) });
  };

  const finish = async () => {
    if (!sessionId) return;
    flushTyped();
    setFinishing(true);
    setNotice(null);
    try {
      const r = await (await apiRequest("POST", `${KEY}/live-login/${sessionId}/finish`)).json();
      if (r.data.connected) {
        done.current = true;
        queryClient.invalidateQueries({ queryKey: [KEY] });
        toast({ title: `${provider.name} connected`, description: "The signed-in session is stored encrypted; the first check starts within a minute." });
        onClose();
      } else {
        setNotice(r.data.message);
      }
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setFinishing(false);
    }
  };

  const stopped = failure ?? (closedReason ? CLOSED[closedReason] ?? CLOSED.error : null);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[95vh] overflow-y-auto sm:max-w-4xl" data-testid="dialog-live-login">
        <DialogHeader>
          <DialogTitle>Connect {provider.name}</DialogTitle>
          <DialogDescription>
            {desktop
              ? `A Chrome window opened with ${provider.name}'s sign-in page. Sign in there (including any code ${provider.name} sends you), then come back and press "I'm signed in". Keep the Chrome window open until then.`
              : <>{provider.instructions || `Sign in to ${provider.name} below, then press "I'm signed in".`} Click the page to type into it.</>}
          </DialogDescription>
        </DialogHeader>

        {stopped ? (
          <p className="rounded-md border border-destructive/60 bg-destructive/5 p-3 text-sm text-destructive" data-testid="text-live-login-stopped">{stopped}</p>
        ) : desktop ? (
          <p className="rounded-md border bg-muted p-4 text-sm" data-testid="text-live-login-desktop">
            Signing in in the Chrome window… Google and Apple sign-in work there too. Closing this dialog closes that window and stores nothing.
          </p>
        ) : (
          <div
            ref={screen}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onWheel={onWheel}
            className="relative overflow-hidden rounded-md border bg-muted outline-none focus:ring-2 focus:ring-primary"
            style={{ aspectRatio: frame ? `${frame.width} / ${frame.height}` : "16 / 10" }}
            aria-label={`${provider.name} sign-in page`}
            data-testid="live-login-screen"
          >
            {frame ? (
              <img
                src={`data:image/jpeg;base64,${frame.data}`}
                alt={`${provider.name} sign-in page`}
                className="h-full w-full cursor-pointer select-none"
                draggable={false}
                onClick={onClick}
                data-testid="img-live-login"
              />
            ) : (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />Opening {provider.name}…
              </div>
            )}
          </div>
        )}

        {notice && !stopped && <p className="text-sm text-amber-600 dark:text-amber-400" data-testid="text-live-login-notice">{notice}</p>}
        <p className="text-xs text-muted-foreground">
          Your password goes only to {provider.name}'s own page and is never stored.{!desktop && " Pop-up sign-ins (Google, Apple, Facebook) can't open here."}
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid="button-live-login-cancel">{stopped ? "Close" : "Cancel"}</Button>
          {!stopped && (
            <Button onClick={finish} disabled={!sessionId || (!frame && !desktop) || finishing} data-testid="button-live-login-finish">
              {finishing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}I'm signed in
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
