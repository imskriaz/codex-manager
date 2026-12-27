import { useEffect, useState } from 'preact/hooks';

export const extensionDownloadUrl = '/downloads/codex-manager-chrome.zip';
const extensionId = 'jmhanhkmiocbhjkikhmnobcbmokfjldm';
export const sidebarOrigin = `chrome-extension://${extensionId}`;
type ExtensionRuntime = {
  lastError?: { message?: string };
  sendMessage?: (id: string, message: { type: string }, response: (result?: { version?: string; opened?: boolean }) => void) => void;
};

export function isChromeSidebar(): boolean {
  return window.location.ancestorOrigins?.[0] === sidebarOrigin;
}

export function openChromeSidebarSettings(): void {
  window.parent.postMessage({ type: 'codex-manager:open-sidebar-settings' }, sidebarOrigin);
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
  if (window.parent !== window || !window.isSecureContext || !/Chrome|Chromium|Edg\//.test(navigator.userAgent) || /Mobile/.test(navigator.userAgent)) return null;
  return <a class="browser-notification-help" href={extensionDownloadUrl} download>Download Chrome extension</a>;
}
