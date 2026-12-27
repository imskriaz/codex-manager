const $ = selector => document.querySelector(selector);
const send = message => chrome.runtime.sendMessage(message);
$('#version').textContent = `v${chrome.runtime.getManifest().version}`;
$('#open').onclick = () => send({ type: 'dashboard:open', path: '/workspace' });
$('#settings').onclick = () => send({ type: 'dashboard:openSettings' });
$('#sidepanel').onclick = async () => { try { await chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }); } catch { await send({ type: 'dashboard:open', path: '/workspace' }); } };
const result = await send({ type: 'connection:check' });
$('#status').textContent = result?.result?.ok ? 'Connected' : result?.result?.status === 401 ? 'Sign in required' : 'Dashboard offline';
$('#status').className = result?.result?.ok ? 'ok' : 'warning';
