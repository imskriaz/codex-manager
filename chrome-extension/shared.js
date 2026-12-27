export const DEFAULT_ORIGIN = 'http://127.0.0.1:39875';
export const STORAGE_KEYS = { origin: 'dashboardOrigin', token: 'dashboardToken', notifications: 'notificationsEnabled' };

export async function readSettings() {
  const value = await chrome.storage.local.get({ [STORAGE_KEYS.origin]: DEFAULT_ORIGIN, [STORAGE_KEYS.token]: '', [STORAGE_KEYS.notifications]: true });
  return { origin: normalizeOrigin(value[STORAGE_KEYS.origin]), token: typeof value[STORAGE_KEYS.token] === 'string' ? value[STORAGE_KEYS.token] : '', notificationsEnabled: value[STORAGE_KEYS.notifications] !== false };
}

export function normalizeOrigin(value) {
  try {
    const url = new URL(value || DEFAULT_ORIGIN);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported protocol');
    return url.origin;
  } catch { return DEFAULT_ORIGIN; }
}

export function apiUrl(origin, path) { return `${origin.replace(/\/$/, '')}${path}`; }
