/* TorLink app shell: business, booking and admin pages open instantly from the phone,
   and the newest version is fetched in the background for the next visit. Data (/api) is never cached here,
   except images whose address carries a version (?v=), which never change. */
const SHELL = "tl-shell-v3", ASSETS = "tl-assets-v1";
const APP = /^\/(b|admin|c|m)\/[^/]+\/?$/;
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(SHELL).then(c => c.add(new Request("/index.html", { cache: "reload" }))).catch(() => {})) });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![SHELL, ASSETS].includes(k)) await caches.delete(k);
  await self.clients.claim();
  // pages still showing an old version are reloaded into the new one
  for (const c of await self.clients.matchAll({ type: "window" })) try { if (APP.test(new URL(c.url).pathname)) c.navigate(c.url) } catch { }
})()));
async function shell(event) {
  // network first, so a new version shows up right away; the saved copy is used only when the network is slow (1.5s) or offline
  const cache = await caches.open(SHELL), hit = await cache.match("/index.html");
  const fresh = fetch("/index.html", { cache: "no-cache" }).then(async r => {
    if (r.ok) {
      const old = hit ? await hit.clone().text() : "", txt = await r.clone().text();
      await cache.put("/index.html", r.clone());
      if (hit && old !== txt && late) for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ type: "tl-updated" });
    }
    return r;
  }).catch(() => null);
  let late = false;
  if (!hit) return (await fresh) || Response.error();
  const r = await Promise.race([fresh, new Promise(ok => setTimeout(() => ok("slow"), 1500))]);
  if (r && r !== "slow" && r.ok) return r;
  late = true; event.waitUntil(fresh); return hit;
}
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (req.mode === "navigate" && url.origin === location.origin && APP.test(url.pathname)) return event.respondWith(shell(event));
  const asset = (url.origin === location.origin && url.pathname.startsWith("/api/img/") && url.searchParams.get("v") && url.searchParams.get("v") !== "0")
    || url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com";
  if (!asset) return;
  event.respondWith(caches.open(ASSETS).then(async c => {
    const hit = await c.match(req);
    if (hit) return hit;
    const r = await fetch(req);
    if (r.ok || r.type === "opaque") c.put(req, r.clone());
    return r;
  }));
});
