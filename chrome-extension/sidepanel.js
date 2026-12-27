import { permissionPattern, readOrigin } from './shared.js';

const frame = document.querySelector('#workspace');
const connection = document.querySelector('#connection');
const status = document.querySelector('#status');
const connect = document.querySelector('#connect');
const retry = document.querySelector('#retry');
const openTab = document.querySelector('#open-tab');
let origin;
let timer;
let revision = 0;

async function loadWorkspace() {
  const attempt = ++revision;
  clearTimeout(timer);
  frame.hidden = true;
  frame.removeAttribute('src');
  connection.hidden = false;
  connect.hidden = true;
  retry.hidden = true;
  status.textContent = 'Connecting…';
  try {
    const address = await readOrigin();
    const allowed = await chrome.permissions.contains({ origins: [permissionPattern(address)] });
    if (attempt !== revision) return;
    origin = address;
    openTab.href = new URL('/workspace', origin).href;
    if (!allowed) {
      status.textContent = 'Allow access to your dashboard.';
      connect.hidden = false;
      return;
    }
    timer = setTimeout(() => {
      status.textContent = 'Workspace unavailable.';
      retry.hidden = false;
    }, 10_000);
    frame.src = openTab.href;
  } catch {
    if (attempt !== revision) return;
    status.textContent = 'Could not connect.';
    retry.hidden = false;
  }
}

window.addEventListener('message', event => {
  if (event.source !== frame.contentWindow || event.origin !== origin) return;
  if (!['codex-manager:sidebar-ready', 'codex-manager:sidebar-login'].includes(event.data?.type)) return;
  clearTimeout(timer);
  connection.hidden = true;
  frame.hidden = false;
});

connect.addEventListener('click', async () => {
  try {
    if (await chrome.permissions.request({ origins: [permissionPattern(origin)] })) await loadWorkspace();
    else status.textContent = 'Dashboard access declined.';
  } catch { status.textContent = 'Could not connect.'; }
});
retry.addEventListener('click', () => void loadWorkspace());
document.querySelector('#reload').addEventListener('click', () => void loadWorkspace());
document.querySelector('#settings').addEventListener('click', () => void chrome.runtime.openOptionsPage());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.dashboardOrigin) void loadWorkspace();
});
void loadWorkspace();
