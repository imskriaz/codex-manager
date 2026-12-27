import { useEffect, useState } from 'preact/hooks';

const dismissedKey = 'codexManager.chromeExtensionOfferDismissedUntil';
const extensionReleaseUrl = 'https://github.com/imskriaz/codex-manager-chrome-extension/releases/tag/v1.0.0';

export function BrowserExtensionOffer() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    try { setVisible(Number(localStorage.getItem(dismissedKey) ?? 0) < Date.now()); }
    catch { setVisible(true); }
  }, []);
  if (!visible || !window.isSecureContext || !/Chrome|Chromium|Edg\//.test(navigator.userAgent) || /Mobile/.test(navigator.userAgent)) return null;
  const dismiss = () => { setVisible(false); try { localStorage.setItem(dismissedKey, String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch {} };
  return <aside class="browser-extension-offer" role="status"><span><strong>Chrome sidebar</strong><small>Open Codex Manager beside any tab.</small></span><a href={extensionReleaseUrl} target="_blank" rel="noreferrer">Download extension</a><button type="button" aria-label="Dismiss Chrome extension offer" onClick={dismiss}>×</button></aside>;
}
