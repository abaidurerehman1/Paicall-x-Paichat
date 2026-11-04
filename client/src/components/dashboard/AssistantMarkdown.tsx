/**
 * DSH-02: renders the assistant's answers — paragraphs, bullet and numbered lists, **bold**, `code` and
 * [links](...). Builds React elements (never HTML), so model output cannot inject markup. Only app paths
 * (/app/…) become links: text in the business's data could steer the model towards a phishing site, so any
 * other link is shown as plain text with its address visible, never as a clickable link.
 */
import { Fragment, type ReactNode } from "react";
import { Link } from "wouter";
import { toAppPath } from "@shared/app-links";

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string, onNavigate?: () => void): ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, i) => {
    // Bold can hold a link ("**[Hana](/app/contacts/1)**"): render what is inside too.
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{inline(part.slice(2, -2), onNavigate)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const [, label, href] = link;
      // Also older answers where the model wrote an app link as a full URL ("https://app/…", this site's domain).
      const path = toAppPath(href, [window.location.origin]);
      if (path) {
        return <Link key={i} href={path} onClick={onNavigate} className="font-medium text-primary underline underline-offset-2">{label}</Link>;
      }
      return <Fragment key={i}>{label} ({href})</Fragment>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function AssistantMarkdown({ text, onNavigate }: { text: string; onNavigate?: () => void }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const items: ReactNode[] = [];
      while (i < lines.length && (ordered ? numbered : bullet).test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(ordered ? numbered : bullet, ""), onNavigate)}</li>);
        i++;
      }
      blocks.push(ordered
        ? <ol key={`b${i}`} className="ml-5 list-decimal space-y-0.5">{items}</ol>
        : <ul key={`b${i}`} className="ml-5 list-disc space-y-0.5">{items}</ul>);
      continue;
    }
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(<p key={`h${i}`} className="font-semibold">{inline(heading[1], onNavigate)}</p>);
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !bullet.test(lines[i]) && !numbered.test(lines[i]) && !/^#{1,4}\s/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={`p${i}`}>{para.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, onNavigate)}</Fragment>)}</p>);
  }
  return <div className="space-y-2 break-words">{blocks}</div>;
}
