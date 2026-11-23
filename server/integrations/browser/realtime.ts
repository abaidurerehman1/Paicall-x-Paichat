/**
 * The live sign-in window's socket: ws://<host>/ws/integrations/live-login?token=<access token>&session=<id>.
 *   server → browser  {type:"frame", data (base64 JPEG), width, height} · {type:"notice", message} · {type:"closed", reason}
 *   browser → server  {type:"click", x, y} (fractions of the frame) · {type:"type", text} · {type:"key", key} · {type:"scroll", dy}
 * Same token as the API; the window must belong to the signed-in account (./live-login.ts).
 */
import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";
import { JWT_SECRET } from "../../utils/jwt-secret";
import { applyLiveInput, parseLiveInput, watchLiveLogin, type LiveMessage } from "./live-login";

const PATH = "/ws/integrations/live-login";

function userOf(token: string): string | null {
  try {
    const d = jwt.verify(token, JWT_SECRET) as { userId?: string };
    return typeof d?.userId === "string" ? d.userId : null;
  } catch {
    return null;
  }
}

export function setupLiveLoginRealtime(httpServer: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  httpServer.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== PATH) return; // other handlers own other paths
    const userId = userOf(url.searchParams.get("token") ?? "");
    const sessionId = url.searchParams.get("session") ?? "";
    if (!userId || !sessionId) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      const send = (m: LiveMessage) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
        if (m.type === "closed") ws.close();
      };
      let stop: () => void;
      try {
        stop = watchLiveLogin(sessionId, userId, send);
      } catch {
        send({ type: "closed", reason: "error" });
        return;
      }
      ws.on("message", (raw) => {
        let input = null;
        try { input = parseLiveInput(JSON.parse(String(raw))); } catch { /* not JSON */ }
        if (input) void applyLiveInput(sessionId, userId, input).catch(() => {});
      });
      ws.on("close", () => stop());
    });
  });
}
