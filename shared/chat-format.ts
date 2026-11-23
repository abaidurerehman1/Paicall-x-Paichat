/**
 * AI replies are written in Markdown (**bold**, ### headings, [text](link)), which chat apps show as raw symbols.
 * Before a reply goes out it is turned into what the channel displays:
 *   whatsapp  WhatsApp's own formatting: *bold*, _italic_, ~strike~; headings bold, links as "text: url"
 *   plain     everything else (SMS, Messenger, Instagram, email, guest messages): plain text, the markers removed
 * Lists, numbers, emails, URLs and snake_case words are left as they are.
 */
export type ReplyFormat = "whatsapp" | "plain";

const BOLD = /\*\*(?=\S)([^*\n]*?\S)\*\*|__(?=\S)([^_\n]*?\S)__/g;
// A single * or _ around words (Markdown italic); not inside words (snake_case, a_b@mail.com) or list bullets.
const ITALIC = /(^|[^\w*])[*_](?=[^\s*_])([^*_\n]*?[^\s*_])[*_](?![\w*])/g;
const STRIKE = /~~(?=\S)([^~\n]*?\S)~~/g;
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;
const CODE = /`([^`\n]+)`/g;

export function formatReply(text: string, format: ReplyFormat): string {
  const wa = format === "whatsapp";
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter((l) => !/^\s*```/.test(l) && !/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(l));
  const out = lines.map((line) => {
    let l = line
      .replace(/^(\s*)>\s?/, "$1") // quote
      .replace(/^(\s*)[*+]\s+/, "$1- "); // bullets as "- " (a "*" bullet would read as bold on WhatsApp)
    const heading = /^\s*#{1,6}\s+(.*?)\s*#*\s*$/.exec(l);
    if (heading) l = heading[1].replace(BOLD, "$1$2");
    l = l
      .replace(LINK, (_m, label: string, url: string) => (label.trim() === url ? url : `${label.trim()}: ${url}`))
      .replace(CODE, "$1")
      .replace(ITALIC, (_m, before: string, inner: string) => `${before}${wa ? `_${inner}_` : inner}`)
      .replace(BOLD, (_m, a?: string, b?: string) => (wa ? `*${a ?? b}*` : (a ?? b)!))
      .replace(STRIKE, (_m, inner: string) => (wa ? `~${inner}~` : inner));
    return heading && wa && l.trim() ? `*${l.trim()}*` : l;
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
