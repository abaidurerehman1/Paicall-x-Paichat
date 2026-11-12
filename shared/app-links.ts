/**
 * DSH-02: links in the assistant's answers. Models often write an app path as a full URL ("https://app/contacts/1",
 * "https://our-domain.com/app/crm"). These are turned back into the app path; anything else stays external
 * (and is shown as text, never clickable — see AssistantMarkdown). Pure; unit-tested.
 */

const APP_PATH = /^\/app(\/|\?|#|$)/;
/** "..", a backslash or an encoded dot / slash could climb out of /app once the browser resolves the path. */
const ESCAPES = /(^|[/\\])\.\.([/\\?#]|$)|\\|%2e|%2f|%5c/i;

/** The in-app path for `href`, or null when it is not a link into this app. `origins`: this site's own origins. */
export function toAppPath(href: string, origins: string[] = []): string | null {
  const h = href.trim();
  if (ESCAPES.test(h)) return null;
  if (APP_PATH.test(h) && !h.includes("//")) return h;
  // "app/crm", "https://app/crm", "http://app/crm" — the model dropped the leading slash or added a fake host.
  const fake = /^(?:https?:\/\/)?app(\/[^\s]*|\?[^\s]*)?$/i.exec(h);
  if (fake) return `/app${fake[1] ?? ""}`;
  for (const origin of origins) {
    const o = origin.replace(/\/+$/, "");
    if (o && h.toLowerCase().startsWith(`${o.toLowerCase()}/app`)) {
      const rest = h.slice(o.length);
      if (APP_PATH.test(rest) && !rest.includes("//")) return rest;
    }
  }
  return null;
}

/** Rewrites every markdown link in `text` whose target is really an app path to that path. */
export function normalizeAppLinks(text: string, origins: string[] = []): string {
  return text.replace(/\]\(([^)\s]+)\)/g, (whole, href: string) => {
    const path = toAppPath(href, origins);
    return path ? `](${path})` : whole;
  });
}
