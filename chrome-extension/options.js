import { normalizeOrigin, permissionPattern, readOrigin, RELEASE_URL } from './shared.js';

const form = document.querySelector('#settings-form');
const input = document.querySelector('#origin');
const status = document.querySelector('#status');
const versions = document.querySelector('#update-status');
const check = document.querySelector('#check-update');
const download = document.querySelector('#download-update');
const updateHelp = document.querySelector('#update-help');
const installed = chrome.runtime.getManifest().version;
input.value = await readOrigin();
document.querySelector('#version').textContent = `Installed ${installed}`;
document.querySelector('#updates').href = RELEASE_URL;

function isNewer(candidate) {
  const current = installed.split('.').map(Number);
  const next = candidate.split('.').map(Number);
  const firstDifference = next.findIndex((part, index) => part !== current[index]);
  return firstDifference >= 0 && next[firstDifference] > current[firstDifference];
}

async function checkForUpdates() {
  check.disabled = true;
  download.hidden = true;
  updateHelp.hidden = true;
  versions.textContent = 'Checking…';
  try {
    const response = await fetch('https://api.github.com/repos/imskriaz/codex-manager-chrome-extension/releases/latest', {
      cache: 'no-store', signal: AbortSignal.timeout(7000)
    });
    if (!response.ok) throw new Error();
    const release = await response.json();
    const version = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
    const filename = `codex-manager-chrome-${version}.zip`;
    const url = `https://github.com/imskriaz/codex-manager-chrome-extension/releases/download/v${version}/${filename}`;
    if (!version || !release.assets?.some(asset => asset.name === filename && asset.browser_download_url === url)) throw new Error();
    if (isNewer(version)) {
      versions.textContent = `Version ${version} available.`;
      download.href = url;
      download.hidden = false;
      updateHelp.hidden = false;
    } else versions.textContent = `Latest release ${version}.`;
  } catch { versions.textContent = 'Could not check GitHub. Try again.'; }
  finally { check.disabled = false; }
}

check.addEventListener('click', () => void checkForUpdates());
void checkForUpdates();

form.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = form.querySelector('button');
  submit.disabled = true;
  try {
    const origin = normalizeOrigin(input.value);
    if (!(await chrome.permissions.request({ origins: [permissionPattern(origin)] }))) {
      status.textContent = 'Dashboard access declined.';
      return;
    }
    const previous = await readOrigin();
    await chrome.storage.local.set({ dashboardOrigin: origin });
    if (permissionPattern(previous) !== permissionPattern(origin)) {
      await chrome.permissions.remove({ origins: [permissionPattern(previous)] });
    }
    input.value = origin;
    status.textContent = 'Saved.';
  } catch (error) { status.textContent = error.message; }
  finally { submit.disabled = false; }
});
