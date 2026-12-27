import { normalizeOrigin, permissionPattern, readOrigin } from './shared.js';

const frame = document.querySelector('#workspace');
const setup = document.querySelector('#setup');
const status = document.querySelector('#status');
const retry = document.querySelector('#retry');
const form = document.querySelector('#settings-form');
const input = document.querySelector('#origin');
let origin;
let timer;
let revision = 0;

async function loadWorkspace() {
  const attempt = ++revision;
  clearTimeout(timer);
  frame.hidden = true;
  setup.hidden = false;
  retry.hidden = true;
  status.textContent = 'Connecting…';
  const address = await readOrigin();
  input.value = address;
  const allowed = await chrome.permissions.contains({ origins: [permissionPattern(address)] });
  if (attempt !== revision) return;
  origin = address;
  if (!allowed) { status.textContent = 'Allow access, then save to connect.'; return; }
  frame.src = new URL('/workspace', origin).href;
  frame.hidden = false;
  setup.hidden = true;
  timer = setTimeout(() => { setup.hidden = false; status.textContent = 'Workspace unavailable.'; retry.hidden = false; }, 10_000);
}

window.addEventListener('message', event => {
  if (event.source !== frame.contentWindow || event.origin !== origin) return;
  if (!['codex-manager:sidebar-ready', 'codex-manager:sidebar-login'].includes(event.data?.type)) return;
  clearTimeout(timer);
  setup.hidden = true;
  frame.hidden = false;
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const address = normalizeOrigin(input.value);
    if (!(await chrome.permissions.request({ origins: [permissionPattern(address)] }))) { status.textContent = 'Dashboard access declined.'; return; }
    await chrome.storage.local.set({ dashboardOrigin: address });
    status.textContent = 'Saved. Connecting…';
    await loadWorkspace();
  } catch (error) { status.textContent = error.message; }
});
retry.addEventListener('click', () => void loadWorkspace());
document.querySelector('#reload').addEventListener('click', () => void loadWorkspace());
document.querySelector('#settings').addEventListener('click', () => { setup.hidden = !setup.hidden; });
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.dashboardOrigin) void loadWorkspace(); });
document.querySelector('#version').textContent = `Extension ${chrome.runtime.getManifest().version}`;
void loadWorkspace();
void fetch('https://api.github.com/repos/imskriaz/codex-manager-chrome-extension/releases/latest', { cache: 'no-store' }).then(async response => {
  const release = response.ok ? await response.json() : undefined;
  const latest = typeof release?.tag_name === 'string' ? release.tag_name : undefined;
  if (latest && latest !== `v${chrome.runtime.getManifest().version}`) {
    document.querySelector('#update-status').textContent = `Update ${latest} available.`;
    const asset = release.assets?.find(item => item.name === `codex-manager-chrome-${latest.slice(1)}.zip`);
    if (asset?.browser_download_url) { const link = document.querySelector('#download-update'); link.href = asset.browser_download_url; link.hidden = false; }
  } else document.querySelector('#update-status').textContent = 'Up to date.';
}).catch(() => { document.querySelector('#update-status').textContent = 'Update check unavailable.'; });
