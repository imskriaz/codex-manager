import { normalizeOrigin, permissionPattern, readOrigin, RELEASE_URL } from './shared.js';
import { createTabTools } from './tabTools.js';

let frame = document.querySelector('#workspace');
const setup = document.querySelector('#setup');
const status = document.querySelector('#status');
const retry = document.querySelector('#retry');
const reload = document.querySelector('#reload');
const settings = document.querySelector('#settings');
const toolbar = settings.closest('header');
const back = document.querySelector('#back');
const form = document.querySelector('#settings-form');
const input = document.querySelector('#origin');
const save = form.querySelector('[type="submit"]');
const check = document.querySelector('#check-update');
const updateStatus = document.querySelector('#update-status');
const download = document.querySelector('#download-update');
const updateHelp = document.querySelector('#update-help');
const version = chrome.runtime.getManifest().version;
const currentWindowId = chrome.windows.getCurrent().then(window => window.id);
let origin;
let ready = false;
let settingsOpen = false;
let workspaceToolbar = false;
let failed = false;
let updateChecked = false;
let timer;
let revision = 0;
const accountCenterKey = currentWindowId.then(id => `accountCenter:${id}`);
const pageToolsKey = currentWindowId.then(id => `pageTools:${id}`);

async function addBrowserContext(text, image) {
  if (!ready || !origin || !setup.hidden) throw new Error('Open a Workspace chat first.');
  const source = frame.contentWindow;
  const targetOrigin = origin;
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
    const receive = event => {
      if (event.source !== source || event.origin !== targetOrigin ||
          event.data?.type !== 'codex-manager:chrome-tab-context-result' || event.data.id !== id) return;
      finish();
      if (event.data.added) resolve();
      else reject(new Error('Couldn’t add context. Check the chat and attachments.'));
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error('Context unconfirmed. Check the chat draft.'));
    }, 3000);
    window.addEventListener('message', receive);
    source.postMessage({ type: 'codex-manager:chrome-tab-context', id, text, image }, targetOrigin);
  });
}

const tabTools = createTabTools({ windowId: currentWindowId, addContext: addBrowserContext });
async function showPendingTabTools() {
  const key = await pageToolsKey;
  const pending = (await chrome.storage.session.get(key))[key];
  if (!pending) return;
  await chrome.storage.session.remove(key);
  if (pending.expiresAt >= Date.now()) tabTools(pending.tabId);
}

async function showAccountCenter() {
  if (!ready || !origin) return;
  const key = await accountCenterKey;
  const pending = (await chrome.storage.session.get(key))[key];
  if (!ready || !pending || pending.origin !== origin || pending.expiresAt < Date.now()) return;
  await chrome.storage.session.remove(key);
  if (!ready || pending.origin !== origin) return;
  toggleSettings(false);
  frame.contentWindow.postMessage({ type: 'codex-manager:open-account-center' }, origin);
}

function render() {
  setup.hidden = Boolean(origin) && !settingsOpen && !failed;
  toolbar.hidden = !setup.hidden || workspaceToolbar;
  frame.hidden = !origin;
  frame.inert = !setup.hidden;
  back.hidden = !ready;
  reload.hidden = !ready;
  settings.setAttribute('aria-expanded', String(!setup.hidden));
  if (!setup.hidden && !updateChecked) void checkUpdates();
}

function toggleSettings(open) {
  settingsOpen = open;
  render();
  if (open) input.focus();
  else (toolbar.hidden ? frame : settings).focus();
}

async function loadWorkspace(address) {
  const attempt = ++revision;
  clearTimeout(timer);
  ready = false;
  failed = false;
  workspaceToolbar = false;
  origin = undefined;
  if (frame.hasAttribute('src')) {
    const next = frame.cloneNode(false);
    next.removeAttribute('src');
    frame.replaceWith(next);
    frame = next;
  }
  retry.hidden = true;
  status.textContent = 'Connecting…';
  render();

  try {
    address ??= await readOrigin();
    const allowed = await chrome.permissions.contains({ origins: [permissionPattern(address)] });
    if (attempt !== revision) return;
    input.value = address;
    if (!allowed) {
      status.textContent = 'Save to grant dashboard access.';
      return;
    }
    origin = address;
    frame.src = new URL('/workspace', origin).href;
    render();
    timer = setTimeout(() => {
      failed = true;
      status.textContent = 'Workspace unavailable.';
      retry.hidden = false;
      render();
    }, 10_000);
  } catch {
    if (attempt !== revision) return;
    failed = true;
    status.textContent = 'Couldn’t connect.';
    retry.hidden = false;
    render();
  }
}

window.addEventListener('message', event => {
  if (event.source !== frame.contentWindow || event.origin !== origin) return;
  if (event.data?.type === 'codex-manager:sidebar-toolbar') {
    workspaceToolbar = event.data.available === true;
    if (workspaceToolbar) frame.contentWindow.postMessage({ type: 'codex-manager:sidebar-toolbar-available', tabTools: true }, origin);
    render();
    return;
  }
  if (event.data?.type === 'codex-manager:open-tab-tools') {
    if (ready && setup.hidden) tabTools();
    return;
  }
  if (event.data?.type === 'codex-manager:open-sidebar-settings') {
    if (ready) toggleSettings(true);
    return;
  }
  if (!['codex-manager:sidebar-ready', 'codex-manager:sidebar-login'].includes(event.data?.type)) return;
  if (event.data.type === 'codex-manager:sidebar-login') workspaceToolbar = false;
  clearTimeout(timer);
  status.textContent = '';
  retry.hidden = true;
  failed = false;
  ready = true;
  render();
  if (event.data.type === 'codex-manager:sidebar-ready') void showAccountCenter();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  save.disabled = true;
  try {
    const address = normalizeOrigin(input.value);
    if (!(await chrome.permissions.request({ origins: [permissionPattern(address)] }))) {
      status.textContent = 'Dashboard access declined.';
      return;
    }
    await chrome.storage.local.set({ dashboardOrigin: address });
    toggleSettings(false);
    if (!ready || origin !== address) await loadWorkspace(address);
  } catch (error) {
    status.textContent = error instanceof TypeError ? 'Enter a dashboard address.' : error.message;
  } finally {
    save.disabled = false;
  }
});
retry.addEventListener('click', () => { settingsOpen = false; void loadWorkspace(); });
reload.addEventListener('click', () => { settingsOpen = false; void loadWorkspace(); });
settings.addEventListener('click', () => toggleSettings(!ready || !settingsOpen));
document.querySelector('#open-page-tools').addEventListener('click', () => tabTools());
back.addEventListener('click', () => toggleSettings(false));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.dashboardOrigin && !save.disabled) void loadWorkspace();
  if (area === 'session') void accountCenterKey.then(key => {
    if (changes[key]?.newValue) return showAccountCenter();
  });
  if (area === 'session') void pageToolsKey.then(key => {
    if (changes[key]?.newValue) return showPendingTabTools();
  });
});

function compareVersions(latest, installed) {
  const left = latest.split('.').map(Number);
  const right = installed.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

async function checkUpdates() {
  updateChecked = true;
  check.disabled = true;
  download.hidden = true;
  download.removeAttribute('href');
  updateHelp.hidden = true;
  updateStatus.textContent = 'Checking GitHub…';
  try {
    const response = await fetch('https://api.github.com/repos/imskriaz/codex-manager-chrome-extension/releases/latest', {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) throw new Error('GitHub unavailable');
    const release = await response.json();
    const latest = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
    if (!latest) throw new Error('Invalid release');
    if (compareVersions(latest, version) <= 0) {
      updateStatus.textContent = 'Up to date.';
      return;
    }
    updateStatus.textContent = `Version ${latest} available.`;
    const file = `codex-manager-chrome-${latest}.zip`;
    const expected = new URL(`download/v${latest}/${file}`, RELEASE_URL).href;
    const asset = release.assets?.find(item => item.name === file && item.browser_download_url === expected);
    download.href = asset ? expected : RELEASE_URL;
    download.textContent = asset ? 'Download update ↗' : 'Open release ↗';
    download.hidden = false;
    updateHelp.hidden = !asset;
  } catch {
    updateStatus.textContent = 'Update check unavailable.';
  } finally {
    check.disabled = false;
  }
}

document.querySelector('#version').textContent = 'v' + version;
check.addEventListener('click', () => void checkUpdates());
void loadWorkspace();
void showPendingTabTools();
