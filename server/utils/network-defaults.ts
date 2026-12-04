/**
 * Outgoing connections (fetch, the Twilio / OpenAI SDKs, WebSockets) for this process only: IPv4 first, one address
 * at a time.
 *
 * Why: providers publish IPv6 addresses, but a host without IPv6 can't reach them. Node then races IPv6 and IPv4 and
 * gives each attempt only 250 ms ("happy eyeballs"). On a busy host the IPv4 connection takes longer than that, so
 * every outside call failed with "fetch failed" (cause ETIMEDOUT after ~400 ms) while curl on the same host worked:
 * WhatsApp replies, emails, OpenAI and ElevenLabs calls failed on and off. With IPv4 first and no race the
 * connection gets the system's normal connect timeout. Hosts with IPv6 still connect (over IPv4).
 *
 * NETWORK_FAMILY=auto keeps Node's defaults. Imported first by server/index.ts.
 */
import dns from "node:dns";
import net from "node:net";

export function applyNetworkDefaults(env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.NETWORK_FAMILY ?? "").trim().toLowerCase() === "auto") return false;
  dns.setDefaultResultOrder("ipv4first");
  net.setDefaultAutoSelectFamily(false);
  return true;
}

applyNetworkDefaults();
