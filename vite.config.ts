/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  ART_RUNTIME_CACHE_ENTRIES,
  CACHED_ON_FIRST_USE_PEOPLE_LIGHTS,
  CACHED_ON_FIRST_USE_PLACES,
  CACHED_ON_FIRST_USE_PORTRAITS,
  TEASER_FILM,
} from './src/app/art-cache';
import { MUSIC_CACHE, MUSIC_FILE } from './src/infrastructure/audio/music-cache';

/**
 * Static-host friendly build.
 *
 * VITE_BASE_PATH lets the game deploy under a sub-path (e.g. GitHub Pages
 * project sites: "/witness/"). Everything that references a URL — assets,
 * the service worker scope, the manifest start_url — derives from `base`,
 * so nothing else needs to change. See docs/deployment.md.
 */
function normalizeBase(raw: string | undefined): string {
  if (!raw || raw === '/') return '/';
  const trimmed = raw.replace(/^\/+|\/+$/g, '');
  return `/${trimmed}/`;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const base = normalizeBase(env.VITE_BASE_PATH);
  const title = env.VITE_GAME_TITLE || 'Witness: A Journey Through Scripture';
  const shortTitle = env.VITE_GAME_SHORT_TITLE || 'Witness';

  // Project-specific ports (override with WITNESS_DEV_PORT / WITNESS_PREVIEW_PORT)
  // so this game never collides with other local apps on Vite's default 5173.
  const devPort = Number(process.env.WITNESS_DEV_PORT ?? 5391);
  const previewPort = Number(process.env.WITNESS_PREVIEW_PORT ?? 4391);

  return {
    base,
    server: { port: devPort, strictPort: true },
    preview: { port: previewPort, strictPort: true },
    plugins: [
      react(),
      VitePWA({
        // 'prompt' — never swap the running app out from under a player
        // mid-chapter. The UI offers "Update available — reload" and
        // autosaves first. See ADR-0006.
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['icons/icon.svg', 'icons/apple-touch-icon.png'],
        manifest: {
          id: base,
          name: title,
          short_name: shortTitle,
          description:
            'A story-driven adventure through the world of the Bible. Explore, investigate, make choices, and learn.',
          lang: 'en',
          theme_color: '#6b3f22',
          background_color: '#f3e7cf',
          display: 'standalone',
          orientation: 'any',
          start_url: base,
          scope: base,
          categories: ['education', 'games'],
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: 'icons/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Pre-rendered art (art/**: WebP layers and sheets with JSON manifests):
          // the morning set of Chapter 1's places and of every person is
          // precached, so Chapter 1 can be played offline after one visit;
          // later chapters' places are cached on first use (src/app/art-cache.ts). Later-day
          // sets (*-late*) are cached the first time they are shown; offline
          // before that, the game draws the morning set in their place
          // (src/game/prerendered/loader.ts). See docs/art/technical-art-guide.md §6.
          globPatterns: ['**/*.{js,css,html,svg,png,webp,json,woff2,webmanifest}'],
          // The art's ?v= version isn't part of the precached file's identity.
          ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
          globIgnores: [
            '**/art/**/*-late*.webp',
            // Later chapters' places are cached on first use (src/app/art-cache.ts).
            ...CACHED_ON_FIRST_USE_PLACES.map((id) => `**/art/${id}/**`),
            ...CACHED_ON_FIRST_USE_PEOPLE_LIGHTS.map((light) => `**/art/people/*-${light}*.webp`),
            // Portraits other than neutral (art/portraits/<expression>/).
            CACHED_ON_FIRST_USE_PORTRAITS,
          ],
          runtimeCaching: [
            {
              // Teaser films: network only, never cached (src/app/art-cache.ts).
              // A RegExp (not a function): Workbox copies it into the worker.
              urlPattern: TEASER_FILM,
              handler: 'NetworkOnly',
            },
            {
              // Music: served from its own cache with range-request support (the
              // <audio> element asks for byte ranges, answered as 206 slices of the
              // whole cached file). The page fills the cache with whole files the
              // first time music plays (src/infrastructure/audio/music-cache.ts);
              // partial responses are never cached. Offline before that, the
              // music is silent and the game plays on.
              urlPattern: MUSIC_FILE,
              handler: 'CacheFirst',
              options: {
                cacheName: MUSIC_CACHE,
                rangeRequests: true,
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              // Art manifests say which files make up a place (and version their
              // URLs): fetched fresh when online, from the cache when offline.
              urlPattern: ({ url }) =>
                url.pathname.includes('/art/') && url.pathname.endsWith('.json'),
              handler: 'NetworkFirst',
              options: { cacheName: 'witness-art-manifests', networkTimeoutSeconds: 4 },
            },
            {
              // Art files have fixed names; their URLs carry a version from their
              // manifest (?v=, src/game/prerendered/loader.ts), so new art is fetched
              // anew and never mixed with an older manifest. Old entries age out.
              urlPattern: ({ url }) => url.pathname.includes('/art/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'witness-art',
                expiration: { maxEntries: ART_RUNTIME_CACHE_ENTRIES },
              },
            },
          ],
          // The Phaser chunk is ~1.2 MB; no art file reaches 1 MB (big grounds are tiled).
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          navigateFallback: `${base}index.html`,
          cleanupOutdatedCaches: true,
          // Accepting an update (or the title screen doing it) tells the waiting
          // worker to skip waiting. Its activate handler then deletes the previous
          // build's precached chunks. The open page reloads only when that worker
          // fires `controlling`, and that event only fires when the worker claims
          // the page. skipWaiting stays off, so nothing activates during a chapter.
          // Without the claim, the page keeps running the old bundle, the chapter
          // import 404s, and the player sees "Couldn't start" (ZT-23, ADR-0006).
          clientsClaim: true,
          skipWaiting: false,
        },
        devOptions: { enabled: false },
      }),
    ],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    define: {
      __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
    },
    build: {
      target: 'es2022',
      sourcemap: true,
      // Phaser is intentionally isolated in its own lazily-loaded chunk.
      chunkSizeWarningLimit: 1600,
    },
    test: {
      projects: [
        {
          extends: true,
          test: {
            name: 'unit',
            environment: 'node',
            include: [
              'tests/unit/**/*.test.ts',
              'tests/integration/**/*.test.ts',
              'tests/content/**/*.test.ts',
              'tests/architecture/**/*.test.ts',
            ],
            setupFiles: ['tests/setup/unit.ts'],
          },
        },
        {
          extends: true,
          test: {
            name: 'ui',
            environment: 'jsdom',
            include: ['tests/ui/**/*.test.tsx'],
            setupFiles: ['tests/setup/ui.ts'],
          },
        },
      ],
    },
  };
});
