/* Cache only data-free UI assets. IndexedDB owns bounded offline user data. */
const version = new URL(self.location.href).searchParams.get("v") || "dev";
const cacheName = `codex-manager-static-${version}`;
const cachePrefix = "codex-manager-static-";
const staticTypes = new Map([
  ["/assets/shared.css", "text/css"],
  ["/assets/dashboard.css", "text/css"],
  ["/assets/browserHost.js", "javascript"],
  ["/assets/dashboard.js", "javascript"],
  ["/assets/dashboard-manifest.json", "application/json"],
  ["/assets/codex.svg", "image/svg+xml"],
  ["/assets/icon-192.png", "image/png"],
  ["/assets/icon-512.png", "image/png"],
  ["/manifest.webmanifest", "application/manifest+json"],
  ["/offline.html", "text/html"],
  ["/offline-dashboard.html", "text/html"],
  ["/assets/pwaRecovery.js", "javascript"]
]);
const warmPaths = [...staticTypes.keys()].map((path) =>
  path === "/offline.html" || path === '/offline-dashboard.html' ? path : `${path}?v=${encodeURIComponent(version)}`
);
const requiredShell = ['/offline-dashboard.html', '/assets/shared.css', '/assets/dashboard.css', '/assets/browserHost.js', '/assets/dashboard.js', '/assets/dashboard-manifest.json'];
const chunkPath = /^\/assets\/chunks\/[A-Za-z0-9_-]+\.js$/;

function isCacheable(response, expectedType) {
  if (!response || !response.ok || response.redirected || response.type === "opaque") return false;
  const type = response.headers.get("content-type")?.toLowerCase() || "";
  return type.includes(expectedType);
}

async function fetchWithDeadline(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try { return await fetch(request, { signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

async function fetchAndCache(request, expectedType) {
  const response = await fetchWithDeadline(request);
  if (isCacheable(response, expectedType)) {
    try {
      const cache = await caches.open(cacheName);
      await cache.put(request, response.clone());
    } catch {
      // Storage can be disabled or full. A live response must still work.
    }
  }
  return response;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    await Promise.allSettled(warmPaths.map(async (path) => {
      const expectedType = staticTypes.get(new URL(path, self.location.origin).pathname);
      if (!expectedType) return;
      await fetchAndCache(new Request(path, { credentials: "same-origin", cache: "reload" }), expectedType);
    }));
    const manifestResponse = await caches.match('/assets/dashboard-manifest.json', { cacheName, ignoreSearch: true });
    if (!manifestResponse) throw new Error('Offline shell is incomplete: module manifest is unavailable. The previous worker was kept.');
    const manifest = await manifestResponse.json();
    const core = new Set(), visited = new Set();
    const visit = key => {
      if (visited.has(key)) return;
      if (visited.size >= 128 || !manifest[key]) throw new Error('Offline module manifest is invalid.');
      visited.add(key);
      const module = manifest[key];
      if (!module.isEntry) {
        const path = '/assets/' + module.file;
        if (!chunkPath.test(path)) throw new Error('Offline module path is invalid.');
        core.add(path);
      }
      for (const dependency of module.imports || []) visit(dependency);
    };
    const entries = Object.entries(manifest).filter(([, module]) => module.isEntry);
    if (entries.length !== 1) throw new Error('Offline module manifest is incomplete.');
    for (const [key] of entries) visit(key);
    await Promise.all([...core].map(path => fetchAndCache(new Request(path, { credentials: 'same-origin', cache: 'reload' }), 'javascript')));
    for (const path of core) if (!await caches.match(path, { cacheName })) throw new Error('Offline module is unavailable. The previous worker was kept.');
    const shell = await Promise.all(requiredShell.map(path => caches.match(path, { cacheName, ignoreSearch: true })));
    if (shell.some(response => !response)) throw new Error('Offline shell is incomplete. The previous worker was kept.');
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys().catch(() => []);
    await Promise.all(names.filter((name) => name.startsWith(cachePrefix) && name !== cacheName)
      .map((name) => caches.delete(name).catch(() => false)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetchWithDeadline(request).then((response) => {
      if (response.status >= 500) throw new Error("Host restarting");
      return response;
    }).catch(async () => {
      if (url.pathname === '/' || url.pathname === '/tasks' || /^\/api(?:\/(?:keys|explorer|proxy))?$/.test(url.pathname) || url.pathname === '/workspace' || /^\/workspace\/[a-f0-9-]{36}$/.test(url.pathname)) {
        const shell = await caches.match('/offline-dashboard.html', { cacheName }).catch(() => undefined);
        if (shell) return shell;
      }
      const offline = await caches.match("/offline.html", { cacheName }).catch(() => undefined);
      return offline || new Response("The dashboard host is unavailable. Reopen this page when VS Code is running.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }));
    return;
  }

  const expectedType = staticTypes.get(url.pathname) || (chunkPath.test(url.pathname) ? 'javascript' : undefined);
  if (!expectedType) return;
  // A controlling older worker must not substitute its assets for a newer page.
  if (url.searchParams.has('v') && url.searchParams.get('v') !== version) return;
  event.respondWith((async () => {
    const cached = await caches.match(request, { cacheName, ignoreSearch: true }).catch(() => undefined);
    return cached || fetchAndCache(request, expectedType);
  })());
});

const notificationCacheName = "codex-manager-notification-events-v1";
const recentPushes = new Map();
// Keep older hosts' direct approval prompts intact so actions retain their context.
function compactPushText(message, limit) {
  const characters = Array.from(message.trim().replace(/\s+/g, " "));
  if (characters.length <= limit) return characters.join("");
  const prefix = characters.slice(0, limit - 1).join("");
  const boundary = prefix.lastIndexOf(" ");
  return `${boundary >= limit * 0.75 ? prefix.slice(0, boundary) : prefix.trimEnd()}…`;
}
let pushDelivery = Promise.resolve();
self.addEventListener("push", (event) => {
  pushDelivery = pushDelivery.catch(() => undefined).then(async () => {
    let payload;
    try { payload = event.data?.json(); } catch { return; }
    if (!payload || typeof payload.body !== "string" || payload.level === "info" && !payload.actions?.length) return;
    const now = Date.now();
    const dedupeUntil = Number.isFinite(payload.dedupeUntil) ? Math.min(payload.dedupeUntil, now + 86400000) : now + 86400000;
    if (typeof payload.createdAt === "number" && (now - payload.createdAt > 300000 || payload.createdAt > now + 30000)) return;
    const eventId = typeof payload.eventId === "string" ? payload.eventId : typeof payload.tag === "string" ? `${payload.tag}:${payload.createdAt ?? ""}` : undefined;
    for (const [key, until] of recentPushes) if (until <= now) recentPushes.delete(key);
    if (eventId && recentPushes.has(eventId)) return;
    const request = eventId ? new Request(`/__push_delivery__/${encodeURIComponent(eventId.slice(0, 256))}`) : undefined;
    const cache = request ? await caches.open(notificationCacheName).catch(() => undefined) : undefined;
    if (cache && request) {
      const previous = await caches.match(request, { cacheName: notificationCacheName }).catch(() => undefined);
      if (previous && Number(await previous.text().catch(() => "0")) > now) return;
    }
    const actions = typeof payload?.notificationId === "string" && Array.isArray(payload?.actions)
      ? payload.actions.filter((action) => typeof action === "string").slice(0, 2).map((title) => ({ action: title, title, ...(payload.replyAction === title ? { type: "text", placeholder: "Type your answer…" } : {}) })) : [];
    const body = compactPushText(payload.body, actions.length ? 112 : 72);
    const title = typeof payload?.title === "string" && payload.title.trim() ? compactPushText(payload.title, 56) : "Codex Manager";
    await self.registration.showNotification(title, {
      body, icon: "/assets/icon-192.png", badge: "/assets/icon-192.png",
      tag: typeof payload?.tag === "string" ? payload.tag : "codex-manager-update", actions,
      data: { title, url: payload?.url, notificationId: payload?.notificationId, actions: actions.map((action) => action.action), replyAction: payload?.replyAction, createdAt: payload?.createdAt }
    });
    if (eventId) {
      recentPushes.set(eventId, dedupeUntil);
      while (recentPushes.size > 256) recentPushes.delete(recentPushes.keys().next().value);
      if (cache && request) {
        await cache.put(request, new Response(String(dedupeUntil))).catch(() => undefined);
        const keys = await cache.keys().catch(() => []);
        await Promise.all(keys.slice(0, Math.max(0, keys.length - 256)).map(key => cache.delete(key).catch(() => false)));
      }
    }
  });
  event.waitUntil(pushDelivery);
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const data = event.notification.data || {};
    if (event.action && (event.action !== data.replyAction || typeof event.reply === "string" && event.reply.trim())) {
      let feedback;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        if (!data.actions?.includes(event.action) || typeof data.createdAt !== "number" || Date.now() - data.createdAt > 120000) throw new Error("This action has expired. Open the dashboard to review current actions.");
        const response = await fetch("/api/push/action", { method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
          headers: { "Content-Type": "application/json", "X-Codex-Dashboard": "1" }, body: JSON.stringify({ notificationId: data.notificationId, action: event.action, ...(event.action === data.replyAction && typeof event.reply === "string" ? { reply: event.reply } : {}) }) });
        if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to act on this notification." : "This action could not be confirmed. Open the dashboard to check its outcome before retrying.");
      } catch (error) { feedback = error.message || "The host is unavailable. Open the dashboard and retry when connected."; }
      finally { clearTimeout(timer); }
      if (feedback) await self.registration.showNotification(typeof data.title === "string" && data.title.trim() ? compactPushText(data.title, 56) : "Codex Manager", { body: compactPushText(feedback, 72), tag: "codex-manager-action-result", data: { url: data.url } });
    }
    let target = new URL("/", self.location.origin).href;
    try {
      const url = new URL(data.url, self.location.origin);
      if (url.origin === self.location.origin && /^\/(?:tasks|workspace(?:\/[a-f0-9-]{36})?)?$/i.test(url.pathname)) target = url.href;
    } catch { /* Invalid destinations open the dashboard. */ }
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = clients.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) { await existing.navigate(target); await existing.focus(); }
    else await self.clients.openWindow(target);
  })());
});
