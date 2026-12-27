import { readOrigin } from './shared.js';

async function configureSidebar() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  chrome.alarms.create('codex-manager-extension-update', { periodInMinutes: 360 });
}

chrome.runtime.onInstalled.addListener(() => { void configureSidebar().catch(console.error); });
chrome.runtime.onStartup.addListener(() => { void configureSidebar().catch(console.error); });
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'codex-manager-extension-update') void chrome.runtime.requestUpdateCheck().catch(() => undefined); });
chrome.runtime.onUpdateAvailable.addListener(() => chrome.runtime.reload());
chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (message?.type !== 'codex-manager:check-extension' || !sender.origin) return;
  void readOrigin().then(origin => respond({ version: chrome.runtime.getManifest().version, connected: sender.origin === origin }), () => respond(undefined));
  return true;
});
