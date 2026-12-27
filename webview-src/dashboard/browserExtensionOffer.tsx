import { useEffect, useState } from 'preact/hooks';

const dismissedKey = 'codexManager.chromeExtensionOfferDismissedUntil';
export const extensionReleaseUrl = 'https://github.com/imskriaz/codex-manager-chrome-extension/releases/latest';
const extensionId = 'jmhanhkmiocbhjkikhmnobcbmokfjldm';
type ExtensionRuntime = {
  lastError?: { message?: string };
  sendMessage?: (id: string, message: { type: string }, response: (result?: { version?: string }) => void) => void;
};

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
