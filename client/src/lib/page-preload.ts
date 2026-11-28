/**
 * Pages are code-split (React.lazy): a page's code downloads when it is first opened, which delays its data by a
 * round trip. lazyPage() also records which URL a page serves, so preloadPage() can start that download earlier,
 * when the user points at or focuses a link to it, and the page usually opens without waiting.
 */
import { lazy, type ComponentType } from "react";

type Importer = () => Promise<unknown>;

const importerByPath = new Map<string, Importer>();
const started = new Set<Importer>();

/** React.lazy() for a page that `paths` open; preloadPage(path) downloads it in advance. */
export function lazyPage<T extends ComponentType<any>>(importer: () => Promise<{ default: T }>, ...paths: string[]) {
  for (const path of paths) importerByPath.set(path, importer);
  return lazy(importer);
}

/** Link props that start downloading the page when the user points at, focuses or touches the link. */
export function preloadOnIntent(url: string) {
  const preload = () => preloadPage(url);
  return { onMouseEnter: preload, onFocus: preload, onTouchStart: preload };
}

/** Starts downloading the page `url` opens (once; a failed download is tried again next time). */
export function preloadPage(url: string) {
  const importer = importerByPath.get(url.split(/[?#]/)[0]);
  if (!importer || started.has(importer)) return;
  started.add(importer);
  importer().catch(() => started.delete(importer));
}
