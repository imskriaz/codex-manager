import { normalizeOrigin, permissionPattern, readOrigin, RELEASE_URL } from './shared.js';

const form = document.querySelector('#settings-form');
const input = document.querySelector('#origin');
const status = document.querySelector('#status');
input.value = await readOrigin();
document.querySelector('#version').textContent = `Installed version ${chrome.runtime.getManifest().version}`;
document.querySelector('#updates').href = RELEASE_URL;
void fetch('https://api.github.com/repos/imskriaz/codex-manager-chrome-extension/releases/latest', { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' }).then(async response => {
  const latest = response.ok ? await response.json() : undefined;
  const latestVersion = typeof latest?.tag_name === 'string' ? latest.tag_name.replace(/^v/, '') : undefined;
  document.querySelector('#update-status').textContent = latestVersion && latestVersion !== chrome.runtime.getManifest().version ? `Update available: ${latestVersion}. Chrome Web Store installs update automatically.` : 'Up to date. Chrome checks for published updates automatically.';
}).catch(() => { document.querySelector('#update-status').textContent = 'Update check unavailable. Open releases to check manually.'; });

form.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = form.querySelector('button');
  submit.disabled = true;
  try {
    const origin = normalizeOrigin(input.value);
    if (!(await chrome.permissions.request({ origins: [permissionPattern(origin)] }))) { status.textContent = 'Dashboard access declined.'; return; }
    const previous = await readOrigin();
    await chrome.storage.local.set({ dashboardOrigin: origin });
    if (permissionPattern(previous) !== permissionPattern(origin)) await chrome.permissions.remove({ origins: [permissionPattern(previous)] });
    input.value = origin;
    status.textContent = 'Dashboard address saved.';
  } catch (error) { status.textContent = error.message; }
  finally { submit.disabled = false; }
});
