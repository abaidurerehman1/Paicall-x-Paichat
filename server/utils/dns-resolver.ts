/**
 * Atlas's own address lookups (this process only; nothing on the server changes).
 *
 * The host's resolver is unreliable: looking up graph.facebook.com hung for 10 s or failed outright, and it hands out
 * IPv6 addresses although the host has no IPv6 route. Every call to Meta, Twilio or OpenAI could then end in "fetch
 * failed": AI replies not sent, a campaign call never placed, WhatsApp tests and syncs failing.
 *
 * Public names are looked up over IPv4 through Cloudflare and Google DNS, with a short cache. Anything else (an IP
 * address, localhost, single-label or .local / .internal names, an IPv6-only request) and any failure go to the
 * system lookup as before. ATLAS_DNS=system turns this off.
 */
import dns from "node:dns";

const SERVERS = ["1.1.1.1", "8.8.8.8", "1.0.0.1", "8.8.4.4"];
const MIN_TTL_S = 30;
const MAX_TTL_S = 300;

type Resolve4 = (hostname: string) => Promise<Array<{ address: string; ttl: number }>>;
type LookupCallback = (err: NodeJS.ErrnoException | null, address?: any, family?: number) => void;

const LOCAL_SUFFIXES = [".local", ".internal", ".localhost", ".lan", ".home.arpa"];

/** Names the public resolvers can answer: dotted, not an IP address, not a local / private name. */
export function isPublicName(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (!h.includes(".") || h === "localhost") return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":")) return false;
  return !LOCAL_SUFFIXES.some((s) => h.endsWith(s));
}

/** A dns.lookup replacement: public names over IPv4 via `resolve4` (cached), everything else via `fallback`. */
export function createLookup(resolve4: Resolve4, fallback: typeof dns.lookup, now: () => number = Date.now) {
  const cache = new Map<string, { addresses: string[]; expires: number }>();

  function answer(addresses: string[], all: boolean, callback: LookupCallback) {
    if (all) callback(null, addresses.map((address) => ({ address, family: 4 })));
    else callback(null, addresses[0], 4);
  }

  return function lookup(hostname: string, options: any, callback?: any) {
    const cb: LookupCallback = typeof options === "function" ? options : callback;
    const opts = typeof options === "function" || options == null ? {} : typeof options === "number" ? { family: options } : options;
    const all = opts.all === true;
    const family = opts.family === "IPv6" ? 6 : opts.family === "IPv4" ? 4 : Number(opts.family ?? 0);
    const viaSystem = () => (fallback as any).call(dns, hostname, options, callback);

    if (family === 6 || !isPublicName(hostname)) return viaSystem();
    const key = hostname.toLowerCase();
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return answer(hit.addresses, all, cb);

    resolve4(key).then(
      (records) => {
        if (!records.length) return viaSystem();
        const ttl = Math.min(Math.max(Math.min(...records.map((r) => r.ttl)), MIN_TTL_S), MAX_TTL_S);
        const addresses = records.map((r) => r.address);
        cache.set(key, { addresses, expires: now() + ttl * 1000 });
        answer(addresses, all, cb);
      },
      () => viaSystem(),
    );
  };
}

let installed = false;

/** Puts Atlas's lookup in place for every outgoing connection of this process (fetch, https, WebSockets). */
export function installDnsResolver(): void {
  if (installed || process.env.ATLAS_DNS === "system") return;
  installed = true;
  const resolver = new dns.promises.Resolver({ timeout: 2500, tries: 2 });
  resolver.setServers(SERVERS);
  // IPv4 first for anything that still goes to the system lookup: the host has no IPv6 route.
  dns.setDefaultResultOrder("ipv4first");
  (dns as any).lookup = createLookup((h) => resolver.resolve4(h, { ttl: true }), dns.lookup.bind(dns));
  console.log("[DNS] Atlas lookups via 1.1.1.1 / 8.8.8.8 (IPv4, cached); set ATLAS_DNS=system to use the host resolver");
}
