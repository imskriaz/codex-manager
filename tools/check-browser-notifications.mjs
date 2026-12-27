import assert from "node:assert/strict";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

// Read-only local UI surface; notification providers and all mutations are fixtures.
const origin = process.env.CODEX_MANAGER_UI_URL || "http://127.0.0.1:39875";
const response = await fetch(`${origin}/api/state`);
assert.ok(response.ok);
const state = await response.json();
const host = `window.acquireVsCodeApi=()=>({getState(){},setState(){},postMessage(m){setTimeout(()=>{const send=data=>window.dispatchEvent(new MessageEvent('message',{data}));if(m.type==='dashboard:ready'){send({type:'dashboard:snapshot',state:${JSON.stringify(state)}});send({type:'dashboard:connection',connected:true});send({type:'dashboard:host-status',stage:'live'});}else if(m.type==='dashboard:action') send({type:'dashboard:action-result',requestId:m.requestId,action:m.action,status:'completed',payload:m.action==='listCodexCliSessions'?{cliSessions:[]}:{}});},0)}});`;
const screenshots = path.join(tmpdir(), "codex-manager-ui-check");
await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CODEX_MANAGER_BROWSER || "msedge", headless: true });
try {
  for (const scenario of ["subscribe", "registered", "login-conflict", "denied", "cancelled", "storage-failure", "timeout"]) {
    console.log(`Checking browser notification ${scenario}`);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    await context.addInitScript(({ scenario }) => {
      window.__permissionRequests = 0; window.__unsubscribes = 0;
      const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/fixture", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/fixture", keys: { p256dh: "fixture", auth: "fixture" } }), unsubscribe: async () => { window.__unsubscribes++; return true; } };
      let current = ["registered", "login-conflict"].includes(scenario) ? subscription : null;
      const registration = { pushManager: { getSubscription: async () => current, subscribe: async () => { current = subscription; return subscription; } } };
      Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve(registration) } });
      window.PushManager = function() {};
      Object.defineProperty(window, "Notification", { configurable: true, value: { permission: ["registered", "login-conflict"].includes(scenario) ? "granted" : "default", requestPermission: () => {
        window.__permissionRequests++;
        const result = scenario === "denied" ? "denied" : scenario === "cancelled" ? "default" : "granted";
        if (scenario !== "timeout") window.Notification.permission = result;
        return scenario === "timeout" ? new Promise(() => {}) : Promise.resolve(result);
      } } });
      const setTimeout = window.setTimeout.bind(window);
      if (scenario === "timeout") window.setTimeout = (fn, ms, ...args) => setTimeout(fn, ms === 15000 ? 200 : ms, ...args);
    }, { scenario });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const calls = [], errors = [];
    let registered = scenario === "registered";
    let windowlessTestResult = { subscriptions: 1, accepted: 1, failed: 0 };
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      calls.push(pathname);
      if (pathname === "/api/push/test") return route.fulfill({ json: windowlessTestResult });
      if (pathname === "/api/push/key") return route.fulfill({ json: { publicKey: Buffer.alloc(65, 1).toString("base64url") } });
      if (pathname === "/api/push/status") return route.fulfill({ json: { subscribed: registered } });
      if (pathname === "/api/push/subscribe") {
        if (scenario === "login-conflict" && calls.filter(path => path === pathname).length === 1) return route.fulfill({ status: 409, json: { code: "push-registration-conflict", error: "Registration needs refreshing" } });
        registered = scenario !== "storage-failure"; return route.fulfill({ status: scenario === "storage-failure" ? 500 : 200, json: scenario === "storage-failure" ? { error: "Notification storage failed. Retry when storage recovers." } : { ok: true } });
      }
      return route.fulfill({ json: { ok: true } });
    });
    await page.route("**/assets/browserHost.js*", route => route.fulfill({ contentType: "text/javascript", body: host }));
    await page.route("**/assets/chunks/*", route => route.fulfill({ path: path.resolve("media/webview/dashboard", new URL(route.request().url()).pathname.split("/assets/")[1]) }));
    for (const [asset, file, contentType] of [["dashboard.js", "media/webview/dashboard/dashboard.js", "text/javascript"], ["dashboard.css", "media/webview/quotaSummary.css", "text/css"], ["shared.css", "media/webview/shared.css", "text/css"]])
      await page.route(`**/assets/${asset}*`, route => route.fulfill({ contentType, path: path.resolve(file) }));
    await page.goto(`${origin}/`);
    await page.locator('#dashboard-main').waitFor();
    assert.equal(await page.locator('.browser-notification-offer').count(), 0);
    assert.equal(await page.evaluate(() => window.__permissionRequests), 0);
    if (['registered', 'login-conflict'].includes(scenario)) {
      await page.waitForFunction(() => document.documentElement.dataset.pushSubscribed === 'true');
      if (scenario === 'login-conflict') {
        assert.equal(await page.evaluate(() => window.__unsubscribes), 1, 'Saved registration repairs a login conflict');
      }
    }
    await page.goto(`${origin}/?settings=general`);
    const settings = page.locator('.browser-notification-settings').filter({ hasText: 'Browser notifications' });
    await settings.waitFor();
    if (scenario === 'registered') {
      await settings.getByRole('button', { name: 'Disable notifications', exact: true }).waitFor();
      await page.evaluate(() => {
        const event = new Event('beforeinstallprompt', { cancelable: true });
        Object.assign(event, { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'accepted' }) });
        window.dispatchEvent(event);
      });
      await settings.getByRole('button', { name: 'Install app', exact: true }).click();
      await settings.getByRole('status').filter({ hasText: 'Installation requested' }).waitFor();
      assert.equal(await page.evaluate(() => window.__permissionRequests), 0);
      await settings.getByRole('button', { name: 'Disable notifications', exact: true }).click();
      await settings.getByRole('status').filter({ hasText: 'Notifications are off.' }).waitFor();
      assert.ok(calls.includes('/api/push/unsubscribe'));
    } else if (scenario !== 'login-conflict') {
      const enable = settings.getByRole('button', { name: 'Enable notifications', exact: true });
      assert.equal(await page.evaluate(() => window.__permissionRequests), 0, 'Permission requires an explicit gesture');
      await enable.click();
      if (scenario === 'subscribe') {
        await settings.getByRole('status').filter({ hasText: 'Notifications are on for this device' }).waitFor();
        await settings.getByRole('button', { name: 'Send test notification', exact: true }).click();
        await settings.getByRole('status').filter({ hasText: '1 device is connected.' }).waitFor();
        windowlessTestResult = { subscriptions: 1, accepted: 0, failed: 1 };
        await settings.getByRole('button', { name: 'Send test notification', exact: true }).click();
        await settings.getByRole('alert').filter({ hasText: '1 failed.' }).waitFor();
        await page.screenshot({ path: path.join(screenshots, 'browser-notification-settings.png') });
      } else {
        await settings.getByRole('alert').waitFor();
        assert.ok(await enable.isEnabled(), 'A failed subscription can be retried');
        if (['denied', 'cancelled', 'timeout'].includes(scenario)) assert.ok(!calls.includes('/api/push/subscribe'));
      }
    }
    assert.equal(await page.locator('.browser-notification-offer').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
