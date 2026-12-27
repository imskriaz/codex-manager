import { readOrigin } from './shared.js';

async function configureSidebar() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
}

void configureSidebar().catch(console.error);
chrome.runtime.onInstalled.addListener(() => { void configureSidebar().catch(console.error); });
chrome.runtime.onStartup.addListener(() => { void configureSidebar().catch(console.error); });
chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (message?.type !== 'codex-manager:check-extension' || !sender.origin) return;
  void readOrigin().then(origin => respond({ version: chrome.runtime.getManifest().version, connected: sender.origin === origin }), () => respond(undefined));
  return true;
});
