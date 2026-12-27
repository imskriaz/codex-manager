const $ = selector => document.querySelector(selector);
const send = message => chrome.runtime.sendMessage(message);
$('#open').onclick = () => send({ type: 'dashboard:open', path: '/workspace' });
$('#settings').onclick = () => send({ type: 'dashboard:openSettings' });
document.querySelectorAll('[data-path]').forEach(button => { button.onclick = () => send({ type: 'dashboard:open', path: button.dataset.path }); });
const result = await send({ type: 'connection:check' });
$('#status').textContent = result?.result?.ok ? 'Connected' : result?.result?.status === 401 ? 'Sign in required' : 'Dashboard offline';
$('#status').className = result?.result?.ok ? 'ok' : 'warning';
if (result?.result?.ok) {
  const settings = await send({ type: 'settings:get' });
  try {
    const response = await fetch(`${settings.settings.origin}/api/state`, { headers: settings.settings.token ? { Authorization: `Bearer ${settings.settings.token}` } : {}, cache: 'no-store' });
    const state = await response.json();
    const accounts = Array.isArray(state.accounts) ? state.accounts.length : 0;
    const sessions = Array.isArray(state.cliSessions) ? state.cliSessions.filter(item => item.status === 'running').length : 0;
    document.querySelector('#summary').textContent = `${accounts} account${accounts === 1 ? '' : 's'} · ${sessions} running`;
  } catch { document.querySelector('#summary').textContent = 'Dashboard connected'; }
}
