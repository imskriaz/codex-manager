import { useEffect, useState } from 'preact/hooks';

export const extensionDownloadUrl = '/downloads/codex-manager-chrome.zip';
const extensionId = 'jmhanhkmiocbhjkikhmnobcbmokfjldm';
export const sidebarOrigin = `chrome-extension://${extensionId}`;
type ExtensionRuntime = {
  lastError?: { message?: string };
  sendMessage?: (id: string, message: { type: string }, response: (result?: { version?: string; opened?: boolean }) => void) => void;
};

export function useChromeTabContext(onContext: (text: string, image?: string) => boolean): void {
  useEffect(() => {
    if (!isChromeSidebar()) return;
    const receive = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; id?: unknown; text?: unknown; image?: unknown };
      if (event.source !== window.parent || event.origin !== sidebarOrigin || data.type !== 'codex-manager:chrome-tab-context') return;
      const { id, text, image } = data;
      if (typeof id !== 'string' || typeof text !== 'string' || text.length > 40_000) return;
      let added = false;
      try { added = onContext(text, typeof image === 'string' ? image : undefined); } catch { /* report rejection to the sidebar */ }
      window.parent.postMessage({ type: 'codex-manager:chrome-tab-context-result', id, added }, sidebarOrigin);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onContext]);
}

export function isChromeSidebar(): boolean {
  return window.location.ancestorOrigins?.[0] === sidebarOrigin;
}

export function openChromeSidebarSettings(): void {
  window.parent.postMessage({ type: 'codex-manager:open-sidebar-settings' }, sidebarOrigin);
}

export function openChromeTabTools(): void {
  window.parent.postMessage({ type: 'codex-manager:open-tab-tools' }, sidebarOrigin);
}

export function openChromeSidebarAccountCenter(fallback: () => void): void {
  const runtime = (window as Window & { chrome?: { runtime?: ExtensionRuntime } }).chrome?.runtime;
  if (window.parent !== window || !runtime?.sendMessage) return fallback();
  try {
    runtime.sendMessage(extensionId, { type: 'codex-manager:open-account-center' }, response => {
      if (runtime.lastError || !response?.opened) fallback();
    });
  } catch {
    fallback();
  }
}

export function useChromeSidebarToolbar(enabled: boolean) {
  const [supported, setSupported] = useState(false);
  const [tabTools, setTabTools] = useState(false);
  useEffect(() => {
    if (!enabled || !isChromeSidebar()) return;
    const receive = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; tabTools?: unknown };
      if (event.source === window.parent && event.origin === sidebarOrigin &&
          data.type === 'codex-manager:sidebar-toolbar-available') {
        setSupported(true);
        setTabTools(data.tabTools === true);
      }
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
  return { supported: enabled && supported, tabTools: enabled && tabTools };
}

export function BrowserExtensionOffer() {
  if (window.parent !== window || !window.isSecureContext || !/Chrome|Chromium|Edg\//.test(navigator.userAgent) || /Mobile/.test(navigator.userAgent)) return null;
  return <a class="browser-notification-help" href={extensionDownloadUrl} download>Download Chrome extension</a>;
}
