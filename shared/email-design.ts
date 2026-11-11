/**
 * CMP-08: email designs. A design is a list of blocks (logo, heading, text, button, image, two columns, divider,
 * spacer, footer) styled by the workspace's brand kit (logo, colours, font, footer). renderDesign() turns it into
 * HTML that holds up in the major email clients:
 *   - table layout, 600px wide, every style inline (Gmail drops <style> in some views; the <style> block only adds the
 *     mobile rules and is never needed for the layout);
 *   - mobile: columns stack and images scale below 620px;
 *   - Outlook (Word engine): a fixed-width wrapper in <!--[if mso]> conditionals and VML "bulletproof" buttons;
 *   - web-safe fonts, no flex / grid / position / background images / scripts / forms;
 *   - a hidden preheader (the inbox preview line), alt text on images, an HTML size check (Gmail clips at ~102 KB).
 * Text supports **bold**, *italic*, [links](https://…) and personalisation tokens {{contact.firstName|there}}, which
 * the sender fills per person. Pure; unit-tested in server/tests/pro05-07-cmp08-inb04.test.ts.
 */

export const FONT_STACKS: Record<string, string> = {
  Arial: "Arial, Helvetica, sans-serif",
  Helvetica: "Helvetica, Arial, sans-serif",
  Verdana: "Verdana, Geneva, sans-serif",
  Tahoma: "Tahoma, Verdana, sans-serif",
  "Trebuchet MS": "'Trebuchet MS', Arial, sans-serif",
  Georgia: "Georgia, 'Times New Roman', serif",
  "Times New Roman": "'Times New Roman', Times, serif",
};

export interface BrandKit {
  logoUrl: string;
  logoWidth: number;
  primaryColor: string;
  backgroundColor: string;
  contentColor: string;
  textColor: string;
  font: string;
  footerText: string;
  address: string;
  social: { website: string; facebook: string; instagram: string; linkedin: string; x: string };
}

export const DEFAULT_BRAND_KIT: BrandKit = {
  logoUrl: "", logoWidth: 140, primaryColor: "#4f46e5", backgroundColor: "#f4f4f5", contentColor: "#ffffff", textColor: "#1f2937",
  font: "Arial", footerText: "", address: "", social: { website: "", facebook: "", instagram: "", linkedin: "", x: "" },
};

export const BLOCK_TYPES = ["logo", "heading", "text", "button", "image", "columns", "divider", "spacer", "footer"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export type Align = "left" | "center" | "right";

export interface Block {
  id: string;
  type: BlockType;
  text?: string; // heading, text
  level?: 1 | 2; // heading
  align?: Align;
  label?: string; // button
  url?: string; // button, image link
  src?: string; // image
  alt?: string; // image
  width?: number; // image (px, ≤ 560)
  left?: string; // columns
  right?: string; // columns
  height?: number; // spacer
}

export interface EmailDesign { preheader: string; blocks: Block[] }

export class DesignInputError extends Error {}

const HEX = /^#[0-9a-f]{6}$/i;
const str = (v: unknown, max: number) => (v === undefined || v === null ? "" : String(v)).slice(0, max);
const TOKEN_URL = /^\{\{\s*[a-zA-Z0-9_.]+\s*(\|[^{}]*)?\}\}$/;

/** An http(s) / mailto / tel URL, or a personalisation token; anything else (javascript:, data:) is refused. */
export function safeUrl(raw: unknown): string {
  const v = str(raw, 2000).trim();
  if (!v) return "";
  if (TOKEN_URL.test(v)) return v;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(v)) return v.replace(/"/g, "%22").replace(/\s/g, "%20");
  return "";
}

export function normalizeBrandKit(raw: any, base: BrandKit = DEFAULT_BRAND_KIT): BrandKit {
  const r = raw && typeof raw === "object" ? raw : {};
  const color = (v: unknown, d: string) => (typeof v === "string" && HEX.test(v.trim()) ? v.trim().toLowerCase() : d);
  const s = r.social ?? {};
  const url = (v: unknown, d: string) => (v === undefined ? d : /^https:\/\//i.test(String(v ?? "")) ? safeUrl(v) : "");
  return {
    logoUrl: r.logoUrl === undefined ? base.logoUrl : /^https?:\/\//i.test(String(r.logoUrl ?? "")) || String(r.logoUrl ?? "").startsWith("/") ? str(r.logoUrl, 1000) : "",
    logoWidth: r.logoWidth === undefined ? base.logoWidth : Math.max(40, Math.min(400, Math.round(Number(r.logoWidth) || base.logoWidth))),
    primaryColor: r.primaryColor === undefined ? base.primaryColor : color(r.primaryColor, base.primaryColor),
    backgroundColor: r.backgroundColor === undefined ? base.backgroundColor : color(r.backgroundColor, base.backgroundColor),
    contentColor: r.contentColor === undefined ? base.contentColor : color(r.contentColor, base.contentColor),
    textColor: r.textColor === undefined ? base.textColor : color(r.textColor, base.textColor),
    font: r.font === undefined ? base.font : FONT_STACKS[r.font] ? r.font : base.font,
    footerText: r.footerText === undefined ? base.footerText : str(r.footerText, 1000),
    address: r.address === undefined ? base.address : str(r.address, 300),
    social: {
      website: url(s.website, base.social.website), facebook: url(s.facebook, base.social.facebook), instagram: url(s.instagram, base.social.instagram),
      linkedin: url(s.linkedin, base.social.linkedin), x: url(s.x, base.social.x),
    },
  };
}

export const MAX_BLOCKS = 40;

export function normalizeDesign(raw: any): EmailDesign {
  const r = raw && typeof raw === "object" ? raw : {};
  if (!Array.isArray(r.blocks)) throw new DesignInputError("The design needs a list of blocks");
  if (r.blocks.length > MAX_BLOCKS) throw new DesignInputError(`At most ${MAX_BLOCKS} blocks`);
  const seen = new Set<string>();
  const align = (v: unknown): Align => (v === "center" || v === "right" ? v : "left");
  const blocks = r.blocks.map((b: any, i: number): Block => {
    if (!(BLOCK_TYPES as readonly string[]).includes(b?.type)) throw new DesignInputError(`Block ${i + 1}: unknown type`);
    const id = /^[a-z0-9_-]{1,40}$/i.test(String(b.id ?? "")) && !seen.has(b.id) ? String(b.id) : `b${i + 1}`;
    seen.add(id);
    const out: Block = { id, type: b.type };
    switch (b.type as BlockType) {
      case "heading": out.text = str(b.text, 300); out.level = b.level === 2 ? 2 : 1; out.align = align(b.align); break;
      case "text": out.text = str(b.text, 5000); out.align = align(b.align); break;
      case "button":
        out.label = str(b.label, 80) || "Learn more"; out.url = safeUrl(b.url); out.align = b.align === undefined ? "center" : align(b.align);
        break;
      case "image":
        out.src = /^https?:\/\//i.test(String(b.src ?? "")) || String(b.src ?? "").startsWith("/") ? str(b.src, 1000) : "";
        out.alt = str(b.alt, 200); out.url = safeUrl(b.url); out.width = Math.max(40, Math.min(560, Math.round(Number(b.width) || 560))); out.align = b.align === undefined ? "center" : align(b.align);
        break;
      case "columns": out.left = str(b.left, 3000); out.right = str(b.right, 3000); break;
      case "spacer": out.height = Math.max(4, Math.min(80, Math.round(Number(b.height) || 24))); break;
      case "logo": out.align = b.align === undefined ? "center" : align(b.align); break;
      default: break;
    }
    return out;
  });
  return { preheader: str(r.preheader, 200), blocks };
}

// ── Rendering ────────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Escaped text with **bold**, *italic*, [label](url) and line breaks; tokens stay as written. */
export function inlineMarkup(text: string, linkColor: string): string {
  let h = esc(text);
  h = h.replace(/\[([^\]]{1,200})\]\(([^)\s]{1,2000})\)/g, (_m, label, url) => {
    const u = safeUrl(url.replace(/&amp;/g, "&"));
    return u ? `<a href="${esc(u)}" style="color:${linkColor};text-decoration:underline;">${label}</a>` : label;
  });
  h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  return h;
}

function paragraphs(text: string, style: string, linkColor: string): string {
  return text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px 0;${style}">${inlineMarkup(p, linkColor).replace(/\n/g, "<br>")}</p>`).join("");
}

/** A button that keeps its shape in Outlook (VML) and everywhere else (a padded link in a table cell). */
function button(label: string, url: string, color: string, font: string, align: Align): string {
  const href = esc(url || "#");
  const w = Math.min(520, Math.max(140, label.length * 9 + 48));
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" align="${align}" style="margin:0 ${align === "center" ? "auto" : "0"};"><tr><td align="center" bgcolor="${color}" style="border-radius:6px;">`
    + `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:44px;v-text-anchor:middle;width:${w}px;" arcsize="14%" stroke="f" fillcolor="${color}"><w:anchorlock/><center style="color:#ffffff;font-family:${font};font-size:16px;font-weight:bold;">${esc(label)}</center></v:roundrect><![endif]-->`
    + `<!--[if !mso]><!--><a href="${href}" target="_blank" style="display:inline-block;padding:12px 24px;font-family:${font};font-size:16px;font-weight:bold;line-height:20px;color:#ffffff;text-decoration:none;border-radius:6px;background-color:${color};mso-hide:all;">${esc(label)}</a><!--<![endif]-->`
    + `</td></tr></table>`;
}

/** A row of the email. Long words and links wrap (no sideways scrolling on phones); side padding shrinks on phones. */
const row = (inner: string, pad = "8px 32px") => `<tr><td class="pad" style="padding:${pad};word-break:break-word;overflow-wrap:break-word;">${inner}</td></tr>`;

/** Text that is readable on a background colour (black or white). */
export function contrastOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? "#111827" : "#ffffff";
}

export function renderBlock(b: Block, k: BrandKit): string {
  const font = FONT_STACKS[k.font] ?? FONT_STACKS.Arial;
  const base = `font-family:${font};color:${k.textColor};font-size:16px;line-height:24px;`;
  switch (b.type) {
    case "logo":
      return k.logoUrl ? row(`<div style="text-align:${b.align ?? "center"};"><img src="${esc(k.logoUrl)}" width="${k.logoWidth}" alt="Logo" style="display:inline-block;width:${k.logoWidth}px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;"></div>`, "24px 32px 8px 32px") : "";
    case "heading": {
      const size = b.level === 2 ? 20 : 26;
      return row(`<h${b.level ?? 1} style="margin:0;font-family:${font};font-size:${size}px;line-height:${size + 8}px;font-weight:bold;color:${k.textColor};text-align:${b.align ?? "left"};">${inlineMarkup(b.text ?? "", k.primaryColor)}</h${b.level ?? 1}>`);
    }
    case "text":
      return row(paragraphs(b.text ?? "", `${base}text-align:${b.align ?? "left"};`, k.primaryColor));
    case "button":
      return row(button(b.label ?? "Learn more", b.url ?? "", k.primaryColor, font, b.align ?? "center"), "12px 32px");
    case "image": {
      if (!b.src) return "";
      const img = `<img src="${esc(b.src)}" width="${b.width ?? 560}" alt="${esc(b.alt ?? "")}" class="fluid" style="display:block;width:100%;max-width:${b.width ?? 560}px;height:auto;border:0;outline:none;text-decoration:none;margin:0 ${b.align === "center" ? "auto" : "0"};">`;
      return row(b.url ? `<a href="${esc(b.url)}" target="_blank">${img}</a>` : img);
    }
    case "columns":
      return `<tr><td style="padding:8px 24px;">`
        + `<!--[if mso]><table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td width="268" valign="top"><![endif]-->`
        + `<div class="col" style="display:inline-block;width:100%;max-width:268px;vertical-align:top;"><table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td style="padding:0 8px;">${paragraphs(b.left ?? "", base, k.primaryColor)}</td></tr></table></div>`
        + `<!--[if mso]></td><td width="268" valign="top"><![endif]-->`
        + `<div class="col" style="display:inline-block;width:100%;max-width:268px;vertical-align:top;"><table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td style="padding:0 8px;">${paragraphs(b.right ?? "", base, k.primaryColor)}</td></tr></table></div>`
        + `<!--[if mso]></td></tr></table><![endif]-->`
        + `</td></tr>`;
    case "divider":
      return row(`<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid #e5e7eb;font-size:0;line-height:0;">&nbsp;</td></tr></table>`, "16px 32px");
    case "spacer":
      return `<tr><td style="height:${b.height ?? 24}px;font-size:0;line-height:0;">&nbsp;</td></tr>`;
    case "footer": {
      const links = Object.entries(k.social).filter(([, u]) => u)
        .map(([name, u]) => `<a href="${esc(u)}" target="_blank" style="color:${k.primaryColor};text-decoration:underline;">${name === "x" ? "X" : name[0].toUpperCase() + name.slice(1)}</a>`).join(" &nbsp;·&nbsp; ");
      const small = `font-family:${font};font-size:12px;line-height:18px;color:#6b7280;text-align:center;`;
      return row([k.footerText && `<p style="margin:0 0 6px 0;${small}">${inlineMarkup(k.footerText, k.primaryColor).replace(/\n/g, "<br>")}</p>`,
        k.address && `<p style="margin:0 0 6px 0;${small}">${esc(k.address)}</p>`, links && `<p style="margin:0;${small}">${links}</p>`].filter(Boolean).join(""), "24px 32px");
    }
  }
}

/** The whole email: a complete HTML document (the unsubscribe footer is added when it is sent). */
export function renderDesign(design: EmailDesign, kit: BrandKit, opts: { title?: string } = {}): string {
  const k = normalizeBrandKit(kit);
  const font = FONT_STACKS[k.font] ?? FONT_STACKS.Arial;
  const body = design.blocks.map((b) => renderBlock(b, k)).join("");
  const pre = design.preheader
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${esc(design.preheader)}${"&#847; &zwnj; &nbsp; ".repeat(20)}</div>`
    : "";
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${esc(opts.title ?? "")}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style type="text/css">
body{margin:0;padding:0;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table,td{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}
img{-ms-interpolation-mode:bicubic;}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;}
@media only screen and (max-width:620px){.container{width:100%!important;}.col{max-width:100%!important;display:block!important;}.fluid{max-width:100%!important;height:auto!important;}.pad{padding-left:16px!important;padding-right:16px!important;}}
</style>
</head>
<body style="margin:0;padding:0;background-color:${k.backgroundColor};">
${pre}
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color:${k.backgroundColor};"><tr><td align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="600" border="0" cellpadding="0" cellspacing="0" align="center"><tr><td><![endif]-->
<table role="presentation" class="container" width="600" border="0" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background-color:${k.contentColor};border-radius:8px;font-family:${font};">
${body}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
}

// ── Checks (what breaks in email clients) ────────────────────────────────────────────

export interface DesignIssue { level: "error" | "warning"; message: string }

/** Checks a design and its HTML for what email clients don't handle. */
export function checkDesign(design: EmailDesign, html: string): DesignIssue[] {
  const out: DesignIssue[] = [];
  const bytes = new TextEncoder().encode(html).length;
  if (bytes > 102_000) out.push({ level: "error", message: `The email is ${Math.round(bytes / 1024)} KB: Gmail cuts emails over 102 KB ("Message clipped"). Remove blocks or shorten text.` });
  else if (bytes > 80_000) out.push({ level: "warning", message: `The email is ${Math.round(bytes / 1024)} KB, close to Gmail's 102 KB limit.` });
  if (/display\s*:\s*(flex|grid)|position\s*:\s*(absolute|fixed)|<script|<form|<iframe|<video/i.test(html)) out.push({ level: "error", message: "Layout uses features email clients don't support (flex / grid / position / script / form)." });
  for (const b of design.blocks) {
    if (b.type === "image" && !b.src) out.push({ level: "error", message: "An image block has no image." });
    if (b.type === "image" && b.src && !b.alt) out.push({ level: "warning", message: "Add alt text to every image (shown when images are blocked, read by screen readers)." });
    if (b.type === "image" && b.src?.startsWith("/")) out.push({ level: "warning", message: "An image uses a relative address; it becomes the app's address when sent." });
    if (b.type === "button" && !b.url) out.push({ level: "error", message: `The button "${b.label}" has no link.` });
    if ((b.type === "text" || b.type === "heading") && !(b.text ?? "").trim()) out.push({ level: "warning", message: "An empty text block." });
  }
  if (!design.blocks.some((b) => b.type === "text" || b.type === "heading" || b.type === "columns")) out.push({ level: "error", message: "The email has no text (image-only emails land in spam)." });
  const images = design.blocks.filter((b) => b.type === "image").length;
  const words = design.blocks.map((b) => `${b.text ?? ""} ${b.left ?? ""} ${b.right ?? ""}`).join(" ").split(/\s+/).filter(Boolean).length;
  if (images > 0 && words < 40 * images) out.push({ level: "warning", message: "Little text for the number of images; spam filters prefer about 60% text." });
  if (!design.preheader) out.push({ level: "warning", message: "Add a preview line (shown after the subject in the inbox)." });
  return out;
}

/** The plain-text version sent with the HTML (multipart/alternative). */
export function designText(design: EmailDesign, kit: BrandKit): string {
  const strip = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*]+)\*/g, "$1").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
  const parts: string[] = [];
  for (const b of design.blocks) {
    if (b.type === "heading" || b.type === "text") parts.push(strip(b.text ?? ""));
    if (b.type === "columns") parts.push(strip(b.left ?? ""), strip(b.right ?? ""));
    if (b.type === "button" && b.url) parts.push(`${b.label}: ${b.url}`);
    if (b.type === "footer") parts.push([kit.footerText, kit.address].filter(Boolean).join("\n"));
  }
  return parts.filter((p) => p.trim()).join("\n\n");
}

// ── Starters ─────────────────────────────────────────────────────────────────────────

export const STARTER_DESIGNS: Array<{ key: string; name: string; design: EmailDesign }> = [
  {
    key: "announcement", name: "Announcement",
    design: { preheader: "Something new from us", blocks: [
      { id: "logo", type: "logo", align: "center" },
      { id: "h", type: "heading", level: 1, text: "Big news, {{contact.firstName|there}}", align: "left" },
      { id: "t", type: "text", text: "Write two or three short sentences about what's new and why it matters to the reader.\n\nKeep one clear next step.", align: "left" },
      { id: "cta", type: "button", label: "See what's new", url: "https://example.com", align: "center" },
      { id: "d", type: "divider" },
      { id: "f", type: "footer" },
    ] },
  },
  {
    key: "offer", name: "Offer with image",
    design: { preheader: "An offer for you", blocks: [
      { id: "logo", type: "logo", align: "center" },
      { id: "img", type: "image", src: "https://placehold.co/1120x560/png", alt: "Offer", width: 560, align: "center" },
      { id: "h", type: "heading", level: 1, text: "Your offer", align: "center" },
      { id: "t", type: "text", text: "Describe the offer, who it is for and until when.", align: "center" },
      { id: "cta", type: "button", label: "Claim the offer", url: "https://example.com", align: "center" },
      { id: "f", type: "footer" },
    ] },
  },
  {
    key: "newsletter", name: "Newsletter",
    design: { preheader: "This month's news", blocks: [
      { id: "logo", type: "logo", align: "left" },
      { id: "h", type: "heading", level: 1, text: "This month", align: "left" },
      { id: "t", type: "text", text: "A short introduction to this issue.", align: "left" },
      { id: "c", type: "columns", left: "**First story**\n\nA few lines about it. [Read more](https://example.com)", right: "**Second story**\n\nA few lines about it. [Read more](https://example.com)" },
      { id: "d", type: "divider" },
      { id: "f", type: "footer" },
    ] },
  },
];
