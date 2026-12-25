/**
 * Keeps a copy of the app's own files, so that it opens without a connection.
 * With one, pages always come from the network, so nobody is left on an old
 * version. Work Hub's data never passes through here: it comes from other sites.
 *
 * scripts/build-offline-worker.mjs fills in the two constants.
 */
const VERSION = "__VERSION__";
const FILES = ["__FILES__"];

const PREFIX = "work-hub-";
const CACHE = PREFIX + VERSION;
/** How long to wait for a connection that is there but gets nothing through. */
const PATIENCE = 5000;

self.addEventListener("install", (event) => {
  const requests = FILES.map((file) => new Request(file, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

// Runs once no open page uses the previous version any more, so those keep theirs.
self.addEventListener("activate", (event) => {
  const removeOlder = async () => {
    const names = await caches.keys();
    const older = names.filter((name) => name.startsWith(PREFIX) && name !== CACHE);
    await Promise.all(older.map((name) => caches.delete(name)));
    await self.clients.claim();
  };
  event.waitUntil(removeOlder());
});

async function networkFirst(request, kept) {
  // Asks whether there is a newer page, which the browser on its own does hourly.
  const response = fetch(request, { cache: "no-cache" });
  if (!kept) return response;
  let timer;
  const tooSlow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(kept), PATIENCE);
  });
  try {
    return await Promise.race([response.catch(() => kept), tooSlow]);
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  const path = url.pathname.replace(/(.)\/$/, "$1");
  if (!FILES.includes(path)) return;

  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(path))
      // The names of these change with their content.
      .then((kept) => (kept && path.startsWith("/_next/static/") ? kept : networkFirst(request, kept))),
  );
});
