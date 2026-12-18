import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ChapterLoadError } from '@/content';
import {
  beginStaleReload,
  isStaleChunkError,
  navigateToFreshBuild,
  withoutStaleReloadParam,
  type PageNavigation,
} from '@/app/stale-build';

describe('a chunk of the running build is gone', () => {
  it('recognises the failure each browser reports for a missing lazy import', () => {
    for (const message of [
      'Failed to fetch dynamically imported module: https://zacharlan.github.io/witness/assets/road-to-jericho-abc.js',
      'error loading dynamically imported module: https://example.test/assets/mount-world-abc.js',
      'Importing a module script failed.',
      "Unexpected token '<'",
    ])
      expect(isStaleChunkError(new TypeError(message)), message).toBe(true);
    expect(isStaleChunkError(new SyntaxError("Unexpected token '<'"))).toBe(true);
  });

  it('leaves a chapter that failed its own checks, and any other error, alone', () => {
    expect(isStaleChunkError(new ChapterLoadError('Chapter content failed', ['x']))).toBe(false);
    expect(isStaleChunkError(new TypeError('graphics unavailable'))).toBe(false);
    expect(isStaleChunkError(new Error('Failed to fetch dynamically imported module'))).toBe(false);
    expect(isStaleChunkError('Failed to fetch dynamically imported module')).toBe(false);
  });

  it('navigates once, and records that on the document before the service worker reloads it', async () => {
    let href = 'https://zacharlan.github.io/witness/';
    const order: string[] = [];
    const nav: PageNavigation = {
      href: () => href,
      replace: (url) => order.push(`replace ${url}`),
      reload: () => order.push('reload'),
    };
    const history = {
      state: { screen: 'chapters' },
      replaceState: (_data: unknown, _unused: string, url?: string | null) => {
        order.push(`history ${url}`);
        href = new URL(url ?? '', href).href;
      },
    };
    const applyUpdate = vi.fn(() => {
      order.push('apply');
      return Promise.resolve();
    });

    expect(navigateToFreshBuild(applyUpdate, nav, history)).toBe(true);
    // The flag is on the document before the worker's own reload, which keeps the query string.
    expect(order[0]).toBe('history /witness/?reloaded=1');
    expect(href).toBe('https://zacharlan.github.io/witness/?reloaded=1');
    await vi.waitFor(() =>
      expect(order).toContain('replace https://zacharlan.github.io/witness/?reloaded=1'),
    );
    expect(order.indexOf('apply')).toBeLessThan(
      order.indexOf('replace https://zacharlan.github.io/witness/?reloaded=1'),
    );

    // This document already recovered: a second miss must not navigate again.
    expect(beginStaleReload(href)).toBeNull();
    expect(withoutStaleReloadParam(href)).toBe('/witness/');
    expect(withoutStaleReloadParam('https://zacharlan.github.io/witness/')).toBeNull();
    expect(navigateToFreshBuild(applyUpdate, nav, history)).toBe(false);
    expect(order.filter((step) => step.startsWith('replace'))).toHaveLength(1);
  });

  it('keeps the service worker from deleting the old precache without reloading the page', () => {
    // skipWaiting stays off, so a new worker waits out a chapter. clientsClaim
    // is on so that, when the player accepts it, the open page reloads. With
    // the claim off, accepting the update deleted the running build's chunks
    // and the next chapter showed "Couldn't start" (ZT-23).
    const config = readFileSync(join(__dirname, '../../../vite.config.ts'), 'utf8');
    const workbox = config.slice(config.indexOf('workbox:'), config.indexOf('devOptions:'));
    expect(workbox).toContain('clientsClaim: true');
    expect(workbox).toContain('skipWaiting: false');
    expect(workbox).not.toContain('clientsClaim: false');
  });
});
