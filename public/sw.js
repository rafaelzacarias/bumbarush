/**
 * ============================================================================
 *  SERVICE WORKER — offline play
 * ============================================================================
 *
 *  This game synthesises most of its noise at runtime, but it does ship media:
 *  two streamed stems per song and the chant one-shot. The stems are far too
 *  big to precache and never change, so they get a cache of their own; the
 *  chant is small, always needed, and must stay replaceable, so it does not.
 *
 *  Strategy per request type:
 *    • navigation  → network-first, fall back to the cached shell. Keeps the
 *                    app updatable without a hard refresh.
 *    • charts      → stale-while-revalidate. Instant start, silently updated.
 *    • everything  → cache-first. Vite fingerprints filenames, so a cached
 *      else          asset is immutable by construction.
 *
 *  Deliberately NOT using a build-time precache manifest: the asset hashes are
 *  unknown to a file in public/, and a stale hardcoded list is worse than no
 *  list at all.
 */

const VERSION = 'bm-v68';
const SHELL = `${VERSION}-shell`;
// Deliberately NOT versioned. The stems are 16 MB across both bois and their
// contents are immutable, so tying them to the shell version would throw them
// away and re-download them on every deploy.
const AUDIO = 'bm-audio';

const SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon-32.png',
  './icon-192.png',
  './songs.json',
  // The display face is part of the game's identity, not a nicety: precache it
  // so a cold offline start never renders the whole UI in a fallback.
  './fonts/bungee.woff2',
  './fonts/baloo-2.woff2',
  // The GALERA chant and the apito. Small, always needed, and uncompressed so their
  // attacks sit exactly where they were cut — a codec's priming delay would drag
  // every HEI off the beat.
  './audio/hei.wav',
  './audio/apito.wav',
  // The scene cannot be built without its models. Filled in by vite.config.js.
  /* MODELS */
];

/**
 * The chart list is generated, so the worker reads it rather than hardcoding
 * filenames that go stale the moment a toada is added.
 *
 * EVERY difficulty is precached, not just the one in `s.chart`. Difficulty is
 * chosen on the song-select screen, offline, with no chance to fetch — a player
 * who cached the game on wifi and picks DIFÍCIL on the bus would otherwise be
 * handed a load error for a song the menu just told them was playable. The
 * charts are JSON in the tens of KB, so carrying both costs nothing next to the
 * stems we already refuse to precache.
 */
async function precacheCharts(cache) {
  try {
    const res = await fetch('./songs.json', { cache: 'reload' });
    if (!res.ok) return;
    await cache.put('./songs.json', res.clone());
    const songs = await res.json();
    const urls = new Set();
    for (const s of songs) {
      if (s.chart) urls.add(s.chart);
      for (const url of Object.values(s.charts || {})) if (url) urls.add(url);
    }
    await Promise.all([...urls].map((u) => cache.add(`./${u}`).catch(() => {})));
  } catch { /* first run may be offline already */ }
}

/**
 * Cache lookups must ignore Vary.
 *
 *  Static hosts (including Vite's own preview server) commonly send
 *  `Vary: Origin`. Vite also puts `crossorigin` on its module <script> tags, so
 *  the browser sends an `Origin` header for them — while `cache.add()` stores
 *  them from a request that has none. Cache matching honours Vary by default,
 *  so the entry is present, looks correct in DevTools, and never once matches.
 *  These assets are same-origin and content-hashed; Vary tells us nothing.
 */
const MATCH_OPTS = { ignoreVary: true, ignoreSearch: false };

/**
 * Vite fingerprints its bundles, so their filenames are unknowable to a static
 * file in public/. But the SW can just read the HTML it is caching anyway and
 * pull the asset URLs straight out of it.
 *
 * Without this, the very first load is a race the SW always loses: the browser
 * has already fetched the JS and CSS by the time the worker activates, so those
 * requests never pass through the fetch handler and never get cached — the app
 * then "works offline" right up until you actually go offline.
 *
 * A SW has no DOMParser, and the markup here is machine-generated and known, so
 * a narrow regex over the tag attributes is the right tool.
 */
async function precacheFromHTML(cache) {
  try {
    const res = await fetch('./index.html', { cache: 'reload' });
    if (!res.ok) return;
    // Clone BEFORE reading the body. A Response body is a one-shot stream, so
    // calling clone() after text() throws — and inside this try/catch that
    // failure is invisible, which is exactly how offline support ends up
    // silently broken while every other signal says it installed fine.
    await cache.put('./index.html', res.clone());
    const html = await res.text();

    const urls = new Set();
    const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(html))) {
      const raw = m[1];
      if (/^(https?:|data:|#|mailto:)/i.test(raw)) continue;
      const abs = new URL(raw, self.registration.scope);
      if (abs.origin !== self.location.origin) continue;
      if (!/\.(js|css|png|json|webmanifest|woff2?)$/i.test(abs.pathname)) continue;
      urls.add(abs.href);
    }
    await Promise.all([...urls].map((u) => cache.add(u).catch(() => {})));
  } catch { /* first run may be offline already */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      // addAll is atomic: one 404 would reject the whole install and leave the
      // worker permanently broken, so each URL is added independently.
      .then(async (cache) => {
        await Promise.all(SHELL_URLS.map((u) => cache.add(u).catch(() => {})));
        await precacheCharts(cache);
        await precacheFromHTML(cache);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !k.startsWith(VERSION) && k !== AUDIO).map((k) => caches.delete(k)),
      ))
      .then(() => purgeStrays())
      .then(() => self.clients.claim()),
  );
});

/**
 * Evict anything from the never-invalidated audio cache that is not a stem.
 *
 * An earlier version routed the chant .wav in here. AUDIO is never cleared by
 * design, and the generic handler matches across every cache, so that one entry
 * would have outlived every future deploy: re-cutting the sample would ship a
 * file no returning player could ever hear. Self-healing beats asking people to
 * clear site data.
 */
async function purgeStrays() {
  try {
    const cache = await caches.open(AUDIO);
    const keys = await cache.keys();
    await Promise.all(keys
      .filter((k) => !/\.mp3$/i.test(new URL(k.url).pathname))
      .map((k) => cache.delete(k)));
  } catch { /* nothing cached yet */ }
}

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // navigations: fresh if possible, cached shell if not
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html', MATCH_OPTS).then((r) => r || caches.match('./', MATCH_OPTS))),
    );
    return;
  }

  /* Charts and the song index: network first, cache only as a fallback.

     These were stale-while-revalidate, which serves the previous copy on the
     first load after a change and only then refreshes. For a fingerprinted
     bundle that is ideal; for these it is a trap, because their filenames are
     stable across regenerations. A toada whose chart is rebuilt but whose name
     does not change is served from the old precache and silently plays the
     wrong data — and it is invisible, because every OTHER toada that gained a
     new filename fetches correctly.

     They are tens of kilobytes and only read at boot, so the round trip costs
     nothing worth protecting. Offline still works: the cache is right there. */
  if (url.pathname.includes('/charts/') || url.pathname.endsWith('/songs.json')) {
    event.respondWith(
      caches.open(SHELL).then(async (cache) => {
        try {
          const res = await fetch(req);
          if (res.ok) cache.put(req, res.clone());
          return res;
        } catch {
          const cached = await cache.match(req, MATCH_OPTS);
          return cached || new Response('{}', { headers: { 'Content-Type': 'application/json' } });
        }
      }),
    );
    return;
  }

  // song stems: far too big to precache, but immutable once shipped — the
  // first play of a song fetches it and every play after that is offline.
  //
  // Only .mp3 belongs here. The chant one-shot is a .wav and it is deliberately
  // NOT in this cache: AUDIO is never invalidated, so anything that lands in it
  // can never be replaced. Re-cutting the sample produced a new file that no
  // returning player would ever have heard. It rides the versioned shell.
  if (/\.mp3$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(AUDIO).then(async (cache) => {
        const cached = await cache.match(req, MATCH_OPTS);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) {
          // A re-cut master keeps its filename and only changes the ?v= stamp,
          // so drop any older build of this same stem before storing the new
          // one. Otherwise this cache — which is never cleared by design —
          // keeps 3 MB of every version the player has ever loaded.
          for (const k of await cache.keys()) {
            if (new URL(k.url).pathname === url.pathname) await cache.delete(k);
          }
          cache.put(req, res.clone());
        }
        return res;
      }),
    );
    return;
  }

  // fingerprinted assets: cache-first
  event.respondWith(
    caches.match(req, MATCH_OPTS).then((cached) => cached || fetch(req).then((res) => {
      // NB: no res.type check. Vite emits `crossorigin` on its module tags, so
      // even same-origin bundles come back as type 'cors', and filtering on
      // 'basic' would silently refuse to cache the entire app.
      if (res.ok) {
        const copy = res.clone();
        caches.open(SHELL).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    })),
  );
});
