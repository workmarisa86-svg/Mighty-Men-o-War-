// Service worker for Mighty Men o' War. Registered as "./sw.js" with scope
// "./" (this repository's folder only). It only ever caches and answers
// requests for files inside that folder; every cache it owns is named
// "blocks-mmow-cache-<version>" and old ones with the "blocks-mmow-" prefix
// are removed. tools/stamp-version.mjs rewrites VERSION and FILES — bump
// GAME_VERSION in js/config.js and run it whenever files change.
const VERSION = '3.10.2';
const PREFIX = 'blocks-mmow-';
const CACHE = PREFIX + 'cache-' + VERSION;
const FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/style.css?v=3.10.2",
  "./js/vendor/three.module.js?v=3.10.2",
  "./js/vendor/peerjs.min.js",
  "./js/aimuse.js?v=3.10.2",
  "./js/animals.js?v=3.10.2",
  "./js/audio.js?v=3.10.2",
  "./js/battle.js?v=3.10.2",
  "./js/blocks.js?v=3.10.2",
  "./js/bubbles.js?v=3.10.2",
  "./js/cabin.js?v=3.10.2",
  "./js/camp.js?v=3.10.2",
  "./js/campaign.js?v=3.10.2",
  "./js/campfire.js?v=3.10.2",
  "./js/characters.js?v=3.10.2",
  "./js/collide.js?v=3.10.2",
  "./js/config.js?v=3.10.2",
  "./js/context.js?v=3.10.2",
  "./js/countries.js?v=3.10.2",
  "./js/duel.js?v=3.10.2",
  "./js/explosives.js?v=3.10.2",
  "./js/extras.js?v=3.10.2",
  "./js/farm.js?v=3.10.2",
  "./js/fishing.js?v=3.10.2",
  "./js/flashlight.js?v=3.10.2",
  "./js/folk.js?v=3.10.2",
  "./js/forts.js?v=3.10.2",
  "./js/frontier.js?v=3.10.2",
  "./js/frontierui.js?v=3.10.2",
  "./js/furniture.js?v=3.10.2",
  "./js/game.js?v=3.10.2",
  "./js/gunmodels.js?v=3.10.2",
  "./js/hidden.js?v=3.10.2",
  "./js/hiddengen.js?v=3.10.2",
  "./js/horses.js?v=3.10.2",
  "./js/houses.js?v=3.10.2",
  "./js/hud.js?v=3.10.2",
  "./js/i18n.js?v=3.10.2",
  "./js/injury.js?v=3.10.2",
  "./js/input.js?v=3.10.2",
  "./js/items.js?v=3.10.2",
  "./js/jailclip.js?v=3.10.2",
  "./js/main.js?v=3.10.2",
  "./js/manual.js?v=3.10.2",
  "./js/mapdata.js?v=3.10.2",
  "./js/merge.js?v=3.10.2",
  "./js/mesher.js?v=3.10.2",
  "./js/minimap.js?v=3.10.2",
  "./js/modes.js?v=3.10.2",
  "./js/music.js?v=3.10.2",
  "./js/nations.js?v=3.10.2",
  "./js/net.js?v=3.10.2",
  "./js/noise.js?v=3.10.2",
  "./js/orders.js?v=3.10.2",
  "./js/paratroops.js?v=3.10.2",
  "./js/particles.js?v=3.10.2",
  "./js/path.js?v=3.10.2",
  "./js/pens.js?v=3.10.2",
  "./js/pickups.js?v=3.10.2",
  "./js/player.js?v=3.10.2",
  "./js/powers.js?v=3.10.2",
  "./js/raft.js?v=3.10.2",
  "./js/record.js?v=3.10.2",
  "./js/roads.js?v=3.10.2",
  "./js/robbers.js?v=3.10.2",
  "./js/scope.js?v=3.10.2",
  "./js/siege.js?v=3.10.2",
  "./js/siegehouses.js?v=3.10.2",
  "./js/signs.js?v=3.10.2",
  "./js/sky.js?v=3.10.2",
  "./js/soldiers.js?v=3.10.2",
  "./js/stats.js?v=3.10.2",
  "./js/storage.js?v=3.10.2",
  "./js/textures.js?v=3.10.2",
  "./js/thirdperson.js?v=3.10.2",
  "./js/town.js?v=3.10.2",
  "./js/towngen.js?v=3.10.2",
  "./js/townsfolk.js?v=3.10.2",
  "./js/townui.js?v=3.10.2",
  "./js/trades.js?v=3.10.2",
  "./js/train.js?v=3.10.2",
  "./js/travel.js?v=3.10.2",
  "./js/trucks.js?v=3.10.2",
  "./js/ui.js?v=3.10.2",
  "./js/vehicles.js?v=3.10.2",
  "./js/vehiclewar.js?v=3.10.2",
  "./js/viewmodel.js?v=3.10.2",
  "./js/warui.js?v=3.10.2",
  "./js/weapons.js?v=3.10.2",
  "./js/world.js?v=3.10.2",
  "./js/worldgen.js?v=3.10.2",
  "./icons/mightyman-favicon.ico",
  "./icons/mightyman-icon-128.png",
  "./icons/mightyman-icon-144.png",
  "./icons/mightyman-icon-16.png",
  "./icons/mightyman-icon-180.png",
  "./icons/mightyman-icon-192.png",
  "./icons/mightyman-icon-256.png",
  "./icons/mightyman-icon-32.png",
  "./icons/mightyman-icon-384.png",
  "./icons/mightyman-icon-48.png",
  "./icons/mightyman-icon-512.png",
  "./icons/mightyman-icon-64.png",
  "./icons/mightyman-icon-96.png",
  "./icons/mightyman-maskable-192.png",
  "./icons/mightyman-maskable-512.png",
  "./img/mightyman-hero-1280.jpg",
  "./img/mightyman-hero-1280.webp",
  "./img/mightyman-hero-1920.webp",
  "./img/mightyman-hero-640.webp",
  "./img/mightyman-hero-placeholder.webp",
  "./img/town-card.webp",
  "./img/war-card.webp",
  "./audio/mightyman-menu-music.mp3",
  "./audio/mightyman-menu-music.ogg",
  "./fonts/alfa-slab-one.woff2"
];
const SCOPE = self.registration.scope;              // e.g. https://user.github.io/Mighty-Men-o-War-/
const mine = (url) => url.startsWith(SCOPE);

self.addEventListener('install', (e) => {
  // straight from the server (never the browser's own cache, which may still hold the old index.html)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(new URL(f, SCOPE).href, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // only this game's own old caches; other apps' caches are never touched
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
  if (e.data === 'version' && e.ports[0]) e.ports[0].postMessage(VERSION);    // the page offers a reload only for a newer version
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !mine(req.url)) return;    // outside this folder: not ours, the network handles it
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const url = new URL(req.url);
    // the page itself: always the newest from the server when online (a stale saved
    // copy can never trap the app); the saved one only when offline
    if (req.mode === 'navigate') {
      try { const res = await fetch(req, { cache: 'no-store' }); if (res.ok) return res; } catch (err) { /* offline */ }
      const idx = await c.match(new URL('./index.html', SCOPE).href) || await c.match(SCOPE);
      if (idx) return idx;
      return fetch(req);
    }
    const hit = await c.match(req, { ignoreSearch: !url.search.includes('v=') });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') c.put(req, res.clone());
      return res;
    } catch (err) {
      if (req.mode === 'navigate') { const idx = await c.match(new URL('./index.html', SCOPE).href) || await c.match(SCOPE); if (idx) return idx; }
      throw err;
    }
  })());
});
