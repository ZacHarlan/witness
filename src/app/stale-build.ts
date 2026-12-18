/**
 * A deploy replaces every hashed chunk. The service worker that is still
 * controlling the page can be left running the previous bundle after the new
 * worker's precache drops those chunks (ADR-0006). The next lazy import — the
 * chapter, when a game starts — then fails. One navigation loads the build the
 * active worker can serve. A chapter that fails its own checks is not this.
 */

const CHUNK_GONE = new RegExp(
  [
    'Failed to fetch dynamically imported module',
    'error loading dynamically imported module',
    'Importing a module script failed',
    // A service worker answered the chunk request with index.html.
    "Unexpected token '<'",
  ].join('|'),
);

/** This load was already a recovery navigation, so a second failure must not loop. */
export const STALE_RELOAD_PARAM = 'reloaded';

export function isStaleChunkError(error: unknown): boolean {
  return (
    (error instanceof TypeError || error instanceof SyntaxError) && CHUNK_GONE.test(error.message)
  );
}

export interface PageNavigation {
  href: () => string;
  replace: (url: string) => void;
  reload: () => void;
}

export const pageNavigation: PageNavigation = {
  href: () => window.location.href,
  replace: (url) => window.location.replace(url),
  reload: () => window.location.reload(),
};

/** The URL to load once, or null when this document was already that reload. */
export function beginStaleReload(href: string): string | null {
  const url = new URL(href);
  if (url.searchParams.has(STALE_RELOAD_PARAM)) return null;
  url.searchParams.set(STALE_RELOAD_PARAM, '1');
  return url.toString();
}

/**
 * The same URL without the recovery flag, or null when it was not set.
 * Drop it once a chapter has actually started, so a working build does not
 * keep the flag in the address bar. Dropping it earlier would let a still-broken
 * build reload forever.
 */
export function withoutStaleReloadParam(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has(STALE_RELOAD_PARAM)) return null;
  url.searchParams.delete(STALE_RELOAD_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

interface HistoryLike {
  readonly state: unknown;
  replaceState: (data: unknown, unused: string, url?: string | null) => void;
}

/**
 * Leave the running bundle. The flag is written onto this document first, so a
 * service-worker reload (which keeps the query string) cannot start a loop.
 * Returns false when this document already recovered once: the caller shows a
 * Reload button instead of navigating again.
 */
export function navigateToFreshBuild(
  applyUpdate: (() => Promise<void>) | null,
  nav: PageNavigation = pageNavigation,
  history: HistoryLike = window.history,
): boolean {
  const next = beginStaleReload(nav.href());
  if (!next) return false;
  const marked = new URL(next);
  history.replaceState(history.state, '', `${marked.pathname}${marked.search}${marked.hash}`);
  const go = (): void => nav.replace(next);
  if (applyUpdate) void applyUpdate().then(go, go);
  else go();
  return true;
}
