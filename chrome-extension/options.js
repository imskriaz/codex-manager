const $ = selector => document.querySelector(selector);
const settings = await chrome.runtime.sendMessage({ type: 'settings:get' });
$('#origin').value = settings.settings.origin;
$('#token').value = settings.settings.token;
$('#notifications').checked = settings.settings.notificationsEnabled;
$('#form').onsubmit = async event => { event.preventDefault(); const result = await chrome.runtime.sendMessage({ type: 'settings:save', origin: $('#origin').value, token: $('#token').value, notifications: $('#notifications').checked }); $('#message').textContent = result.ok ? 'Saved.' : result.error; };
$('#openSettings').onclick = () => chrome.runtime.sendMessage({ type: 'dashboard:openSettings' });
