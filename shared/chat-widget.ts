/**
 * CHT-08: how a chatbot's website widget behaves — the proactive message (after some time on the page, on exit intent,
 * only on chosen pages), visitor uploads, the consent notice with the privacy link, and the language. Pure: the owner's
 * settings form, the public settings endpoint, the widget's checks and the tests share it.
 */

export const URL_RULE_TYPES = ["contains", "starts_with", "equals"] as const;
export type UrlRuleType = (typeof URL_RULE_TYPES)[number];
export interface UrlRule { type: UrlRuleType; value: string }

export const WIDGET_LANGUAGES = ["auto", "en", "ar"] as const;
export type WidgetLanguage = (typeof WIDGET_LANGUAGES)[number];

export interface WidgetSettings {
  proactive: {
    enabled: boolean;
    message: string;
    /** Shown after this many seconds on the page (0 = only on exit intent, when that is on). */
    delaySeconds: number;
    /** Also shown when the mouse leaves towards the browser bar (desktop). */
    exitIntent: boolean;
    /** Only on pages matching one of these (none = every page). */
    urlRules: UrlRule[];
  };
  uploads: { enabled: boolean };
  consent: { enabled: boolean; text: string; privacyUrl: string | null };
  /** "auto": the visitor's browser language (English or Arabic UI; the AI replies in the visitor's language). */
  language: WidgetLanguage;
}

export const DEFAULT_WIDGET: WidgetSettings = {
  proactive: { enabled: false, message: "Hi! Can I help you find what you're looking for?", delaySeconds: 20, exitIntent: false, urlRules: [] },
  uploads: { enabled: true },
  consent: { enabled: false, text: "By chatting, you agree that we process your messages to answer you.", privacyUrl: null },
  language: "auto",
};

export class WidgetInputError extends Error {}

const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** A privacy link must be a web address (http/https), never javascript: or data:. */
export function safeUrl(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let u: URL;
  try { u = new URL(s); } catch { throw new WidgetInputError("The privacy link must be a full web address (https://…)"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new WidgetInputError("The privacy link must start with https://");
  return u.toString().slice(0, 500);
}

export function normalizeWidget(raw: unknown, base: WidgetSettings = DEFAULT_WIDGET): WidgetSettings {
  const r = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  const p = r.proactive && typeof r.proactive === "object" ? r.proactive : {};
  const delay = p.delaySeconds === undefined ? base.proactive.delaySeconds : Number(p.delaySeconds);
  if (!Number.isFinite(delay) || delay < 0 || delay > 600) throw new WidgetInputError("Show the message after 0–600 seconds");
  const rules = p.urlRules === undefined ? base.proactive.urlRules : Array.isArray(p.urlRules) ? p.urlRules : [];
  const urlRules: UrlRule[] = rules.slice(0, 20).map((x: any) => {
    const type = (URL_RULE_TYPES as readonly string[]).includes(x?.type) ? x.type : "contains";
    const value = text(x?.value, 300);
    if (!value) throw new WidgetInputError("A page rule needs a page address or part of it");
    return { type, value };
  });
  const message = p.message === undefined ? base.proactive.message : text(p.message, 300);
  const enabled = typeof p.enabled === "boolean" ? p.enabled : base.proactive.enabled;
  if (enabled && !message) throw new WidgetInputError("Write the proactive message");
  const c = r.consent && typeof r.consent === "object" ? r.consent : {};
  const consentText = c.text === undefined ? base.consent.text : text(c.text, 500);
  const consentOn = typeof c.enabled === "boolean" ? c.enabled : base.consent.enabled;
  if (consentOn && !consentText) throw new WidgetInputError("Write the consent notice");
  const language = r.language === undefined ? base.language : r.language;
  if (!(WIDGET_LANGUAGES as readonly string[]).includes(language)) throw new WidgetInputError("Language: auto, English or Arabic");
  return {
    proactive: { enabled, message, delaySeconds: Math.round(delay), exitIntent: typeof p.exitIntent === "boolean" ? p.exitIntent : base.proactive.exitIntent, urlRules },
    uploads: { enabled: typeof r.uploads?.enabled === "boolean" ? r.uploads.enabled : base.uploads.enabled },
    consent: { enabled: consentOn, text: consentText, privacyUrl: c.privacyUrl === undefined ? base.consent.privacyUrl : safeUrl(c.privacyUrl) },
    language,
  };
}

/** Stored settings, tolerant of old or partial values (never throws). */
export function widgetOf(raw: unknown): WidgetSettings {
  try { return normalizeWidget(raw); } catch { return DEFAULT_WIDGET; }
}

/** Whether a page address matches the rules (none = every page). Case-insensitive; the widget runs the same logic. */
export function matchesUrl(rules: UrlRule[], href: string): boolean {
  if (!rules.length) return true;
  const url = href.toLowerCase();
  return rules.some((r) => {
    const v = r.value.toLowerCase();
    return r.type === "equals" ? url.replace(/\/$/, "") === v.replace(/\/$/, "") : r.type === "starts_with" ? url.startsWith(v) : url.includes(v);
  });
}

/** The widget's language from the setting and the browser's (navigator.language). */
export function widgetLanguage(setting: WidgetLanguage, browser: string | null | undefined): "en" | "ar" {
  if (setting !== "auto") return setting;
  return /^ar\b/i.test(String(browser ?? "")) ? "ar" : "en";
}

/** What the file really is, from its first bytes (a visitor's upload is never trusted by its name or claimed type). */
export function sniffMime(head: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | null {
  const b = (i: number) => head[i];
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "image/png";
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return "image/webp";
  if (b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46) return "application/pdf";
  return null;
}

/** The text colour (black or white) readable on a background colour (WCAG contrast). */
export function readableOn(hex: string): "#000000" | "#ffffff" {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#ffffff";
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? "#000000" : "#ffffff";
}
