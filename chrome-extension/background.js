import { DEFAULT_ORIGIN, STORAGE_KEYS, apiUrl, normalizeOrigin, readSettings } from './shared.js';

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  await chrome.storage.local.set({ [STORAGE_KEYS.origin]: DEFAULT_ORIGIN, [STORAGE_KEYS.notifications]: true });
  chrome.alarms.create('codex-manager-update-check', { periodInMinutes: 60 });
});

chrome.runtime.onUpdateAvailable.addListener(() => chrome.runtime.reload());

chrome.runtime.onStartup.addListener(() => chrome.alarms.create('codex-manager-update-check', { periodInMinutes: 60 }));

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== 'codex-manager-update-check') return;
  try { await chrome.runtime.requestUpdateCheck(); } catch { /* Chrome controls update availability. */ }
});

async function openDashboard(path = '/workspace') {
  const { origin } = await readSettings();
  return chrome.tabs.create({ url: apiUrl(origin, path) });
}

async function checkConnection() {
  const { origin, token } = await readSettings();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  try {
    const response = await fetch(apiUrl(origin, '/api/state'), { headers, cache: 'no-store' });
    return { ok: response.ok, status: response.status, origin };
  } catch (error) { return { ok: false, status: 0, origin, error: error instanceof Error ? error.message : 'Connection failed' }; }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === 'settings:get') return { ok: true, settings: await readSettings() };
    if (message?.type === 'settings:save') {
      const origin = normalizeOrigin(message.origin);
      const token = typeof message.token === 'string' ? message.token.trim() : '';
      await chrome.storage.local.set({ [STORAGE_KEYS.origin]: origin, [STORAGE_KEYS.token]: token, [STORAGE_KEYS.notifications]: message.notifications !== false });
      return { ok: true, settings: await readSettings() };
    }
    if (message?.type === 'connection:check') return { ok: true, result: await checkConnection() };
    if (message?.type === 'dashboard:open') { await openDashboard(message.path || '/workspace'); return { ok: true }; }
    if (message?.type === 'dashboard:openSettings') { await openDashboard('/?settings=general'); return { ok: true }; }
    if (message?.type === 'extension:version') return { ok: true, version: chrome.runtime.getManifest().version };
    return { ok: false, error: 'Unknown extension request.' };
  })().then(sendResponse).catch(error => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  return true;
});
