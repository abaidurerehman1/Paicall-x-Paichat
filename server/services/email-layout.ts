/**
 * The one layout every email the platform sends to its users is built with: table-based, inline styles,
 * 600px wide, readable without images and in dark mode, with a hidden preheader (the inbox preview line).
 *
 *   renderEmail(brand, { preheader, body, reason })   the full HTML document
 *   heading / paragraph / button / stats / keyValues / list / callout / code / dataTable / section / label
 *                                                     body blocks; plain strings passed to them are escaped
 *   html`…`                                           markup with escaped values (SafeHtml stays as is)
 *   htmlToText(html)                                  a plain-text version of a rendered email
 *   getEmailBrand()                                   app name, logo and links from Admin → Branding
 */
import { storage } from "../storage";
import { getDomain } from "../utils/domain";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes HTML-significant characters so user-controlled values can't inject markup into outgoing emails. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

/** Markup that is already safe. Helpers return it; anything else they are given is escaped. */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString() {
    return this.value;
  }
}

export type Content = SafeHtml | string | number | null | undefined | false | Content[];

const render = (c: Content): string =>
  c == null || c === false ? "" : Array.isArray(c) ? c.map(render).join("") : c instanceof SafeHtml ? c.value : escapeHtml(c);

/** Tagged template: interpolated values are escaped unless they are SafeHtml (or arrays of it). */
export function html(strings: TemplateStringsArray, ...values: Content[]): SafeHtml {
  return new SafeHtml(strings.reduce((out, s, i) => out + s + (i < values.length ? render(values[i]) : ""), ""));
}

/** Plain text whose line breaks are kept (escaped, new lines become <br>). */
export const multiline = (text: unknown) => new SafeHtml(escapeHtml(text).replace(/\r?\n/g, "<br>"));

/** Only web, mail and phone links (or relative ones) end up in an href. */
function safeUrl(url: string): string {
  const u = String(url ?? "").trim();
  return escapeHtml(/^(https?:|mailto:|tel:|\/|#)/i.test(u) ? u : "#");
}

// ── Brand ────────────────────────────────────────────────────────────────────────────

export interface EmailBrand {
  appName: string;
  logoUrl?: string | null;
  /** Absolute app address without a trailing slash; relative links and logos are resolved against it. */
  baseUrl?: string;
  supportUrl?: string;
  privacyUrl?: string;
  termsUrl?: string;
}

/** Admin → Branding (app name, logo) and the app's links, for emails sent outside EmailService's own templates. */
export async function getEmailBrand(): Promise<EmailBrand> {
  const domain = getDomain().replace(/\/+$/, "");
  const baseUrl = /^https?:\/\/[^/]+/.test(domain) ? domain : ""; // nothing usable configured: links stay relative
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let appName = "";
  let logoUrl: string | null = null;
  try {
    const [name, logo] = await Promise.all([storage.getGlobalSetting("app_name"), storage.getGlobalSetting("logo_url")]);
    appName = text(name?.value);
    logoUrl = text(logo?.value) || null;
  } catch {
    // Branding is decoration: an email still goes out without it.
  }
  return {
    appName: appName || process.env.SMTP_FROM_NAME?.trim() || "",
    logoUrl,
    baseUrl,
    supportUrl: `${baseUrl}/contact`,
    privacyUrl: `${baseUrl}/privacy`,
    termsUrl: `${baseUrl}/terms`,
  };
}

// ── Look ─────────────────────────────────────────────────────────────────────────────

// Unquoted names: these strings go inside style="…" attributes. Longhand properties, as Outlook ignores the font shorthand.
const FONT = "-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif";
const MONO = "SFMono-Regular,Menlo,Consolas,Liberation Mono,monospace";
const font = (weight: number, size: string, lineHeight: string, family = FONT) =>
  `font-family:${family};font-size:${size};font-weight:${weight};line-height:${lineHeight}`;
const C = {
  primary: "#2563eb", // the app's --primary
  text: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  border: "#e2e8f0",
  page: "#f1f5f9",
  card: "#ffffff",
  tile: "#f8fafc",
};
export type Tone = "info" | "success" | "warning" | "danger";
const TONES: Record<Tone, { bg: string; border: string; text: string; strong: string }> = {
  info: { bg: "#eff6ff", border: "#bfdbfe", text: "#1e3a8a", strong: "#2563eb" },
  success: { bg: "#f0fdf4", border: "#bbf7d0", text: "#14532d", strong: "#16a34a" },
  warning: { bg: "#fffbeb", border: "#fde68a", text: "#78350f", strong: "#d97706" },
  danger: { bg: "#fef2f2", border: "#fecaca", text: "#7f1d1d", strong: "#dc2626" },
};

// ── Blocks ───────────────────────────────────────────────────────────────────────────

export const heading = (text: Content) =>
  html`<h1 class="em-text em-h1" style="margin:0 0 16px;${font(700, "24px", "1.3")};color:${C.text};letter-spacing:-0.3px">${text}</h1>`;

/** A small upper-case label above a group of rows. */
export const label = (text: Content) =>
  html`<p class="em-muted" style="margin:20px 0 8px;${font(600, "12px", "1.4")};color:${C.muted};text-transform:uppercase;letter-spacing:0.6px">${text}</p>`;

export function paragraph(content: Content, opts: { muted?: boolean; small?: boolean } = {}) {
  const color = opts.muted ? C.muted : C.body;
  const type = opts.small ? font(400, "13px", "1.6") : font(400, "15px", "1.65");
  return html`<p class="${opts.muted ? "em-muted" : "em-text"}" style="margin:0 0 16px;${type};color:${color}">${content}</p>`;
}

/** Inline grey text, for secondary detail inside a paragraph or list item. */
export const muted = (text: Content) => html`<span class="em-muted" style="color:${C.muted}">${text}</span>`;

/** Inline coloured emphasis (e.g. "Not assigned"). */
export const emphasis = (text: Content, tone: Tone = "danger") => html`<strong style="color:${TONES[tone].strong}">${text}</strong>`;

export function button(text: Content, url: string, opts: { secondary?: boolean } = {}) {
  const bg = opts.secondary ? C.card : C.primary;
  const fg = opts.secondary ? C.primary : "#ffffff";
  const border = opts.secondary ? `border:1px solid ${C.border};` : "";
  return html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0">
  <tr><td bgcolor="${bg}" style="background:${bg};${border}border-radius:8px;mso-padding-alt:12px 24px">
    <a href="${new SafeHtml(safeUrl(url))}" target="_blank" style="display:inline-block;padding:12px 24px;${font(600, "15px", "1.2")};color:${fg};text-decoration:none;border-radius:8px">${text}</a>
  </td></tr></table>`;
}

export const link = (text: Content, url: string) =>
  html`<a href="${new SafeHtml(safeUrl(url))}" target="_blank" style="color:${C.primary};text-decoration:underline">${text}</a>`;

export interface Stat {
  label: Content;
  value: Content;
  /** A short line under the label, e.g. "2 not assigned". */
  hint?: Content;
  tone?: Tone;
}

/** Number tiles, up to four in a row (stacked on phones). */
export function stats(items: Stat[]) {
  if (!items.length) return html``;
  const perRow = items.length === 4 || items.length > 6 ? 4 : Math.min(items.length, 3);
  const rows: Stat[][] = [];
  for (let i = 0; i < items.length; i += perRow) rows.push(items.slice(i, i + perRow));
  const width = `${Math.floor(100 / perRow)}%`;
  const tile = (s: Stat, i: number, n: number) => {
    const pad = `4px ${i < n - 1 ? 5 : 0}px 4px ${i > 0 ? 5 : 0}px`;
    const valueColor = s.tone ? TONES[s.tone].strong : C.text;
    return html`<td class="em-stack" width="${width}" valign="top" style="padding:${pad}">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-tile" bgcolor="${C.tile}" style="background:${C.tile};border:1px solid ${C.border};border-radius:10px">
        <tr><td style="padding:14px 14px 12px">
          <div class="${s.tone ? "" : "em-text"}" style="${font(700, "26px", "1.15")};color:${valueColor}">${s.value}</div>
          <div class="em-muted" style="margin-top:4px;${font(500, "12px", "1.4")};color:${C.muted}">${s.label}</div>
          ${s.hint != null && s.hint !== "" ? html`<div style="margin-top:2px;${font(500, "12px", "1.4")};color:${s.tone ? TONES[s.tone].strong : C.muted}">${s.hint}</div>` : ""}
        </td></tr>
      </table>
    </td>`;
  };
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px">
    ${rows.map((r) => {
      const gap = new SafeHtml(`<td width="${width}"></td>`.repeat(perRow - r.length)); // keeps a short last row aligned
      return html`<tr>${r.map((s, i) => tile(s, i, perRow))}${gap}</tr>`;
    })}
  </table>`;
}

/** Label / value rows, e.g. an invoice summary. */
export function keyValues(rows: Array<[Content, Content]>) {
  if (!rows.length) return html``;
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px">
    ${rows.map(([k, v], i) => html`<tr>
      <td class="em-muted em-line" style="padding:10px 12px 10px 0;${font(400, "14px", "1.5")};color:${C.muted};${i < rows.length - 1 ? `border-bottom:1px solid ${C.border}` : ""}">${k}</td>
      <td class="em-text em-line" align="right" style="padding:10px 0;${font(600, "14px", "1.5")};color:${C.text};${i < rows.length - 1 ? `border-bottom:1px solid ${C.border}` : ""}">${v}</td>
    </tr>`)}
  </table>`;
}

/** A bulleted list built from table rows (Outlook mangles <ul> spacing). */
export function list(items: Content[], opts: { more?: number } = {}) {
  if (!items.length) return html``;
  const row = (item: Content, bullet = true) => html`<tr>
    <td valign="top" width="18" style="padding:4px 0;${font(700, "15px", "1.6")};color:${C.primary}">${bullet ? "•" : ""}</td>
    <td class="em-text" style="padding:4px 0;${font(400, "14px", "1.6")};color:${C.body}">${item}</td>
  </tr>`;
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">
    ${items.map((it) => row(it))}
    ${opts.more ? row(muted(`and ${opts.more} more`), false) : ""}
  </table>`;
}

/** A coloured box for a status or a warning. */
export function callout(content: Content, tone: Tone = "info") {
  const t = TONES[tone];
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px">
    <tr><td bgcolor="${t.bg}" style="background:${t.bg};border:1px solid ${t.border};border-left:4px solid ${t.strong};border-radius:8px;padding:14px 16px;${font(400, "14px", "1.6")};color:${t.text}">${content}</td></tr>
  </table>`;
}

/** A large one-time code with a caption above and a note below. */
export function code(value: Content, caption: Content, note?: Content) {
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px">
    <tr><td class="em-tile" align="center" bgcolor="${C.tile}" style="background:${C.tile};border:1px dashed #cbd5e1;border-radius:12px;padding:22px 16px">
      <div class="em-muted" style="${font(500, "13px", "1.4")};color:${C.muted}">${caption}</div>
      <div class="em-text" style="margin:10px 0 6px;${font(700, "36px", "1.2", MONO)};letter-spacing:8px;color:${C.text}">${value}</div>
      ${note ? html`<div class="em-muted" style="${font(400, "12px", "1.4")};color:${C.muted}">${note}</div>` : ""}
    </td></tr>
  </table>`;
}

/** A compact table: the first column on the left, the rest right-aligned (numbers). */
export function dataTable(headers: Content[], rows: Content[][], opts: { empty?: Content } = {}) {
  const cell = (c: Content, i: number, head: boolean) => html`<td class="${head ? "em-muted" : "em-text"} em-line" align="${i === 0 ? "left" : "right"}" style="padding:${head ? "0 8px 8px" : "10px 8px"};${i === 0 ? "padding-left:0;" : ""}${head ? `${font(600, "11px", "1.4")};text-transform:uppercase;letter-spacing:0.5px;color:${C.muted}` : `${font(i === 0 ? 600 : 400, "14px", "1.4")};color:${C.text}`};border-bottom:1px solid ${C.border}">${c}</td>`;
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px">
    <tr>${headers.map((h, i) => cell(h, i, true))}</tr>
    ${rows.length ? rows.map((r) => html`<tr>${r.map((c, i) => cell(c, i, false))}</tr>`) : html`<tr><td colspan="${headers.length}" class="em-muted" style="padding:12px 0;${font(400, "14px", "1.5")};color:${C.muted}">${opts.empty ?? "Nothing to show."}</td></tr>`}
  </table>`;
}

/** A titled part of a longer email (the briefing's sections), separated by a rule. */
export function section(title: Content, ...content: Content[]) {
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0">
    <tr><td class="em-line" style="border-top:1px solid ${C.border};padding-top:24px">
      <h2 class="em-text" style="margin:0 0 8px;${font(700, "18px", "1.3")};color:${C.text}">${title}</h2>
      ${content}
    </td></tr>
  </table>`;
}

// ── Document ─────────────────────────────────────────────────────────────────────────

export interface EmailOptions {
  /** The inbox preview line (hidden in the email itself). */
  preheader: string;
  body: Content;
  /** Why the recipient gets this email, shown in the footer: "You get this because …". */
  reason?: Content;
}

/** Absolute http(s) address of the logo, or null (relative logos need a base URL; other schemes don't load in mail). */
function logoSrc(brand: EmailBrand): string | null {
  const url = brand.logoUrl?.trim();
  if (!url) return null;
  const absolute = url.startsWith("/") && brand.baseUrl ? `${brand.baseUrl}${url}` : url;
  return /^https?:\/\//i.test(absolute) ? absolute : null;
}

function header(brand: EmailBrand) {
  const home = brand.baseUrl || "";
  const src = logoSrc(brand);
  const mark = src
    ? html`<img src="${src}" alt="${brand.appName}" height="36" style="display:block;height:36px;max-width:200px;border:0;${font(700, "20px", "36px")};color:${C.text}">`
    : brand.appName
      ? html`<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td class="em-mark" width="32" height="32" align="center" bgcolor="${C.primary}" style="background:${C.primary};border-radius:8px;${font(700, "16px", "32px")};color:#ffffff">${brand.appName.trim().charAt(0).toUpperCase()}</td>
          <td class="em-text" style="padding-left:10px;${font(700, "19px", "32px")};color:${C.text};letter-spacing:-0.2px">${brand.appName}</td>
        </tr></table>`
      : "";
  if (!mark) return html``;
  return home ? html`<a href="${new SafeHtml(safeUrl(home))}" target="_blank" style="text-decoration:none">${mark}</a>` : mark;
}

function footer(brand: EmailBrand, reason: Content) {
  const links = [
    brand.baseUrl ? link(brand.appName ? `Open ${brand.appName}` : "Open the app", brand.baseUrl) : null,
    brand.supportUrl ? link("Support", brand.supportUrl) : null,
    brand.privacyUrl ? link("Privacy", brand.privacyUrl) : null,
    brand.termsUrl ? link("Terms", brand.termsUrl) : null,
  ].filter((l): l is SafeHtml => l !== null);
  const style = `margin:0 0 8px;${font(400, "12px", "1.6")};color:${C.muted}`;
  return html`
    ${reason ? html`<p class="em-muted" style="${style}">You get this email because ${reason}</p>` : ""}
    ${links.length ? html`<p class="em-muted" style="${style}">${links.map((l, i) => (i ? html` &nbsp;·&nbsp; ${l}` : l))}</p>` : ""}
    ${brand.appName ? html`<p class="em-muted" style="${style}">© ${new Date().getFullYear()} ${brand.appName}</p>` : ""}`;
}

/** The full email: preheader, brand header, white card with the body, footer. */
export function renderEmail(brand: EmailBrand, opts: EmailOptions): string {
  // Padding after the preheader keeps clients from pulling body text into the preview line.
  const filler = "&#847;&zwnj;&nbsp;".repeat(80);
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(opts.preheader || brand.appName)}</title>
<style>
  body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; mso-table-lspace:0; mso-table-rspace:0; }
  img { border:0; outline:none; text-decoration:none; -ms-interpolation-mode:bicubic; }
  @media (max-width:620px) {
    .em-card { padding:28px 20px !important; }
    .em-h1 { font-size:21px !important; }
    .em-stack { display:block !important; float:left; width:50% !important; padding:4px !important; box-sizing:border-box; }
    .em-stack:nth-child(odd) { clear:left; }
  }
  @media (prefers-color-scheme: dark) {
    .em-page { background:#0b1220 !important; }
    .em-card { background:#111827 !important; border-color:#1f2937 !important; }
    .em-tile { background:#1f2937 !important; border-color:#374151 !important; }
    .em-text { color:#e5e7eb !important; }
    .em-muted { color:#9ca3af !important; }
    .em-line { border-color:#374151 !important; }
  }
</style>
<!--[if mso]><style>table, td, div, p, a, h1, h2 { font-family: Arial, sans-serif !important; }</style><![endif]-->
</head>
<body class="em-page" style="margin:0;padding:0;background:${C.page}">
<div class="em-preheader" style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.page}">${escapeHtml(opts.preheader)}${filler}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-page" bgcolor="${C.page}" style="background:${C.page}">
<tr><td align="center" style="padding:32px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td style="padding:0 4px 20px">${header(brand).value}</td></tr>
<tr><td class="em-card" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.border};border-top:4px solid ${C.primary};border-radius:12px;padding:36px 40px">
${render(opts.body)}
</td></tr>
<tr><td style="padding:24px 4px 8px">${footer(brand, opts.reason).value}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

// ── Plain text ───────────────────────────────────────────────────────────────────────

const TEXT_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", zwnj: "", "#847": "" };

/** A readable plain-text version of an email built with renderEmail (links become "label (url)"). */
export function htmlToText(markup: string): string {
  return markup
    .replace(/<(head|style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<div class="em-preheader"[\s\S]*?<\/div>/i, "")
    .replace(/<td class="em-mark"[\s\S]*?<\/td>/i, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ") // source line breaks mean nothing; block tags below make the lines
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, "").trim();
      const url = href.replace(/&amp;/g, "&");
      return !text || text === url || url.startsWith("mailto:") || url.startsWith("tel:") ? text || url : `${text} (${url})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|tr|table)>/gi, "\n")
    .replace(/<\/td>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp|zwnj|#847);/g, (_m, e: string) => TEXT_ENTITIES[e])
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
