export const DEFAULT_ORIGIN = 'http://127.0.0.1:39875';
export const RELEASE_URL = 'https://github.com/imskriaz/codex-manager-chrome-extension/releases/latest';
export function normalizeOrigin(value) {
  const url = new URL(value.trim());
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Enter an HTTPS dashboard address or a loopback address.');
  return url.origin;
}
export function permissionPattern(origin) { const url = new URL(normalizeOrigin(origin)); return `${url.protocol}//${url.hostname}/*`; }
export async function readOrigin() { const { dashboardOrigin } = await chrome.storage.local.get({ dashboardOrigin: DEFAULT_ORIGIN }); try { return normalizeOrigin(dashboardOrigin); } catch { return DEFAULT_ORIGIN; } }
