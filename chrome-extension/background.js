import { readOrigin } from './shared.js';

const pageToolsMenu = 'codex-manager:page-tools';

async function configureSidebar() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
}

void configureSidebar().catch(console.error);
chrome.runtime.onInstalled.addListener(() => {
  void configureSidebar().catch(console.error);
  chrome.contextMenus.remove(pageToolsMenu, () => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: pageToolsMenu,
      title: 'Use tab in Codex Manager',
      contexts: ['page', 'selection', 'link'],
      documentUrlPatterns: ['http://*/*', 'https://*/*']
    });
  });
});
chrome.runtime.onStartup.addListener(() => { void configureSidebar().catch(console.error); });
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== pageToolsMenu || tab?.id === undefined || tab.windowId < 0) return;
  void chrome.sidePanel.open({ windowId: tab.windowId }).then(() =>
    chrome.storage.session.set({ [`pageTools:${tab.windowId}`]: { tabId: tab.id, expiresAt: Date.now() + 10_000 } })
  ).catch(console.error);
});
chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (!sender.origin) return;
  if (message?.type === 'codex-manager:check-extension') {
    void readOrigin().then(origin => respond({ version: chrome.runtime.getManifest().version, connected: sender.origin === origin }), () => respond(undefined));
    return true;
  }
});
