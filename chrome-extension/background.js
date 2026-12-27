import { readOrigin } from './shared.js';

async function configureSidebar() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
}

void configureSidebar().catch(console.error);
chrome.runtime.onInstalled.addListener(() => { void configureSidebar().catch(console.error); });
chrome.runtime.onStartup.addListener(() => { void configureSidebar().catch(console.error); });
chrome.runtime.onMessageExternal.addListener((message, sender, respond) => {
  if (!sender.origin) return;
  if (message?.type === 'codex-manager:check-extension') {
    void readOrigin().then(origin => respond({ version: chrome.runtime.getManifest().version, connected: sender.origin === origin }), () => respond(undefined));
    return true;
  }
  const windowId = sender.tab?.windowId;
  if (message?.type !== 'codex-manager:open-account-center' || sender.frameId !== 0 || windowId === undefined || windowId < 0) return;
  // Call open in the message handler while Chrome still recognizes the click.
  void chrome.sidePanel.open({ windowId }).then(async () => {
    const origin = await readOrigin();
    if (origin !== sender.origin) return respond({ opened: false });
    await chrome.storage.session.set({ [`accountCenter:${windowId}`]: { origin, expiresAt: Date.now() + 30_000 } });
    respond({ opened: true });
  }).catch(() => respond({ opened: false }));
  return true;
});
