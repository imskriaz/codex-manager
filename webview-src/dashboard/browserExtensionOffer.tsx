import { useEffect, useState } from 'preact/hooks';

const dismissedKey = 'codexManager.chromeExtensionOfferDismissedUntil';
export const extensionReleaseUrl = 'https://github.com/imskriaz/codex-manager-chrome-extension/releases/latest';
const extensionId = 'jmhanhkmiocbhjkikhmnobcbmokfjldm';
const sidebarOrigin = `chrome-extension://${extensionId}`;
type ExtensionRuntime = {
  lastError?: { message?: string };
  sendMessage?: (id: string, message: { type: string }, response: (result?: { version?: string }) => void) => void;
};

export function isChromeSidebar(): boolean {
  return window.location.ancestorOrigins?.[0] === sidebarOrigin;
}

export function openChromeSidebarSettings(): void {
  window.parent.postMessage({ type: 'codex-manager:open-sidebar-settings' }, sidebarOrigin);
}

export function useChromeSidebarToolbar(enabled: boolean): boolean {
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    if (!enabled || !isChromeSidebar()) return;
    const receive = (event: MessageEvent) => {
      if (event.source === window.parent && event.origin === sidebarOrigin &&
          event.data?.type === 'codex-manager:sidebar-toolbar-available') setSupported(true);
    };
    const report = (available: boolean) => window.parent.postMessage({ type: 'codex-manager:sidebar-toolbar', available }, sidebarOrigin);
    const leave = () => report(false);
    const enter = () => report(true);
    window.addEventListener('message', receive);
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', enter);
    enter();
    return () => {
      leave();
      window.removeEventListener('message', receive);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', enter);
    };
  }, [enabled]);
  return enabled && supported;
}

export function BrowserExtensionOffer() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      try { if (Number(localStorage.getItem(dismissedKey) ?? 0) > Date.now()) return; }
      catch { /* The offer still works without browser storage. */ }
      const runtime = (window as Window & { chrome?: { runtime?: ExtensionRuntime } }).chrome?.runtime;
      if (!runtime?.sendMessage) { setVisible(true); return; }
      runtime.sendMessage(extensionId, { type: 'codex-manager:check-extension' }, response => {
        const missing = runtime.lastError || !response?.version;
        if (active) setVisible(Boolean(missing));
      });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, []);
  if (!visible || window.parent !== window || !window.isSecureContext || !/Chrome|Chromium|Edg\//.test(navigator.userAgent) || /Mobile/.test(navigator.userAgent)) return null;
  const dismiss = () => { setVisible(false); try { localStorage.setItem(dismissedKey, String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch {} };
  return <aside class="browser-extension-offer" role="status"><span><strong>Chrome sidebar</strong><small>Open Codex Manager beside any tab.</small></span><a href={extensionReleaseUrl} target="_blank" rel="noreferrer">Download extension</a><button type="button" aria-label="Dismiss Chrome extension offer" onClick={dismiss}>×</button></aside>;
}
