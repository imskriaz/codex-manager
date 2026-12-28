// This function runs in Chrome's isolated world. Its inputs come from the
// extension UI, and the browser binds actions to the document that was read.
function visitPage(command, expected, choice, value) {
  const visible = node => node.isConnected && node.getClientRects().length > 0 &&
    node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !node.closest('[inert], [aria-hidden="true"]');
  const webLink = node => {
    const url = new URL(node.href);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  };
  const sensitive = node => /(?:password|passcode|one-time-code|credit.card|\bcc-|\botp\b|\bpin\b|\bcvv\b)/i.test(
    [node.autocomplete, node.name, node.id, node.getAttribute('aria-label')].join(' ')
  );
  const kindOf = node => {
    if (node.matches(':disabled, [aria-disabled="true"]') || sensitive(node)) return;
    if (node instanceof HTMLAnchorElement) return webLink(node) ? 'click' : undefined;
    if (node instanceof HTMLSelectElement) return node.multiple ? undefined : 'select';
    if (node instanceof HTMLTextAreaElement) return node.readOnly ? undefined : 'fill';
    if (node instanceof HTMLInputElement) {
      if (['text', 'search', 'email', 'url', 'tel', 'number'].includes(node.type)) return node.readOnly ? undefined : 'fill';
      return ['button', 'submit', 'checkbox', 'radio', 'reset'].includes(node.type) ? 'click' : undefined;
    }
    return 'click';
  };
  const labelOf = node => (
    node.getAttribute('aria-label') || Array.from(node.labels ?? [], label => label.innerText).join(' ') ||
    node.innerText || (node.matches('input[type="button"], input[type="submit"]') ? node.value : '') ||
    node.getAttribute('placeholder') || node.title || node.name || ''
  ).trim().replace(/\s+/g, ' ').slice(0, 100);
  const destinationOf = node => node.href || (node.type === 'submit' ? node.getAttribute('formaction') || node.form?.action : undefined);

  if (command === 'read') {
    const token = crypto.randomUUID();
    const elements = [];
    const controls = [];
    for (const node of document.querySelectorAll('a[href], button, input, textarea, select, [role="button"]')) {
      if (!visible(node)) continue;
      const kind = kindOf(node);
      const label = kind && labelOf(node);
      if (!label) continue;
      const options = kind === 'select' ? Array.from(node.options).slice(0, 100)
        .map((option, index) => ({ index, label: option.label.slice(0, 100), disabled: option.matches(':disabled') }))
        .filter(option => !option.disabled) : [];
      controls.push({ kind, label, options });
      elements.push({ node, kind, label, destination: destinationOf(node), options: kind === 'select' ? Array.from(node.options).slice(0, 100) : [] });
      if (controls.length >= 100) break;
    }
    globalThis.codexManagerPageTools = { token, url: location.href, elements };
    const url = new URL(location.href);
    url.search = '';
    url.hash = '';
    return {
      token, title: document.title.slice(0, 250), url: url.href,
      text: document.body?.innerText.trim().slice(0, 12_000) ?? '',
      selection: getSelection()?.toString().trim().slice(0, 12_000) ?? '',
      controls
    };
  }

  const page = globalThis.codexManagerPageTools;
  if (!page || page.token !== expected || page.url !== location.href) throw new Error('Page changed. Read it again.');
  if (command === 'verify') return true;
  if (command === 'up' || command === 'down') {
    window.scrollBy(0, innerHeight * (command === 'up' ? -.8 : .8));
    return true;
  }

  const item = page.elements[choice];
  if (!item || !visible(item.node) || kindOf(item.node) !== item.kind ||
      labelOf(item.node) !== item.label || destinationOf(item.node) !== item.destination) {
    throw new Error('Control changed. Read the page again.');
  }
  const { node, kind } = item;
  if (kind === 'click') {
    node.click();
  } else {
    node.focus({ preventScroll: true });
    if (kind === 'select') {
      const option = item.options[Number(value)];
      if (!option || option !== node.options[Number(value)] || option.matches(':disabled')) throw new Error('Option changed. Read the page again.');
      node.selectedIndex = Number(value);
    } else {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set;
      setter.call(node, value);
      if (value && !node.value) throw new Error('This field did not accept the value.');
    }
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}

export function createTabTools({ windowId, addContext }) {
  const find = id => document.getElementById(id);
  const dialog = find('page-tools');
  const status = find('tab-tools-status');
  const context = find('tab-context');
  const form = find('tab-action');
  const control = find('tab-element');
  const field = find('tab-action-text');
  const options = find('tab-action-option');
  const apply = find('apply-tab-action');
  const pageButton = find('use-page-text');
  const selectionButton = find('use-selection');
  const captureButton = find('capture-tab');
  const addButton = find('add-tab-context');
  const capture = find('tab-capture');
  const commandButtons = Array.from(dialog.querySelectorAll('[data-tab-command]'));
  let page;
  let mode = 'page';
  let busy = false;
  let revision = 0;

  async function activeTab() {
    const [tab] = await chrome.tabs.query({ windowId: await windowId, active: true });
    if (tab?.id === undefined) throw new Error('No active tab.');
    if (tab.url && !/^https?:/.test(tab.url)) throw new Error('Open a website to use its tab.');
    if (tab.url) {
      const url = new URL(tab.url);
      const pattern = url.protocol + '//' + url.host + '/*';
      const allowed = await chrome.permissions.contains({ origins: [pattern] });
      if (!allowed && !(await chrome.permissions.request({ origins: [pattern] }))) {
        throw new Error('Allow this site to read and control the tab.');
      }
    }
    return tab.id;
  }

  function showContext() {
    const preview = find('tab-preview');
    preview.hidden = mode === 'capture';
    preview.textContent = (mode === 'selection' ? page.selection : page.text) || 'No page text.';
    capture.hidden = mode !== 'capture';
    pageButton.setAttribute('aria-pressed', String(mode === 'page'));
    selectionButton.setAttribute('aria-pressed', String(mode === 'selection'));
    captureButton.setAttribute('aria-pressed', String(mode === 'capture'));
    selectionButton.disabled = !page.selection;
  }

  function showControl() {
    field.value = '';
    const item = page?.controls[Number(control.value)];
    options.replaceChildren(...(item?.options ?? []).map(option => new Option(option.label, option.index)));
    field.hidden = item?.kind !== 'fill';
    options.hidden = item?.kind !== 'select';
    apply.hidden = !item;
    apply.textContent = item?.kind === 'fill' ? 'Fill' : item?.kind === 'select' ? 'Select' : 'Click';
  }

  function clearPage(message = '') {
    revision++;
    page = undefined;
    mode = 'page';
    context.hidden = true;
    form.hidden = true;
    find('tab-preview').textContent = '';
    find('tab-title').textContent = '';
    find('tab-site').textContent = '';
    control.replaceChildren();
    showControl();
    capture.removeAttribute('src');
    status.textContent = message;
  }

  async function perform(task) {
    if (busy) return;
    busy = true;
    const version = revision;
    const commandControls = [find('read-tab'), addButton, captureButton, apply, ...commandButtons];
    commandControls.forEach(button => { button.disabled = true; });
    status.textContent = '';
    try {
      await task(version);
    } catch (error) {
      if (version === revision) {
        const message = error?.message ?? '';
        status.textContent = /cannot access|missing host|permission|cannot be scripted/i.test(message)
          ? 'Right-click the page → Use tab in Codex Manager.'
          : message.replace(/^Error: /, '').slice(0, 130) || 'Chrome tab action failed.';
      }
    } finally {
      busy = false;
      commandControls.forEach(button => { button.disabled = false; });
    }
  }

  async function visit(command, choice, value) {
    const current = page;
    if (!current || current.id !== await activeTab() || page !== current) throw new Error('Tab changed. Read it again.');
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: current.id, documentIds: [current.documentId] },
      func: visitPage,
      args: [command, current.token, choice ?? null, value ?? null]
    });
    if (result?.result !== true) throw new Error('Page changed. Read it again.');
    return current;
  }

  async function read(version, expectedTabId) {
    const id = await activeTab();
    if (expectedTabId !== undefined && id !== expectedTabId) throw new Error('Tab changed. Read it again.');
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: id }, func: visitPage, args: ['read']
    });
    if (version !== revision || id !== await activeTab() || version !== revision) return;
    if (!result?.result || !result.documentId) throw new Error('This page could not be read.');
    page = { ...result.result, id, documentId: result.documentId };
    mode = page.selection ? 'selection' : 'page';
    find('tab-title').textContent = page.title || 'Untitled page';
    find('tab-site').textContent = new URL(page.url).host;
    control.replaceChildren(...page.controls.map((item, index) => new Option(item.label, index)));
    control.hidden = !page.controls.length;
    showControl();
    showContext();
    context.hidden = false;
    form.hidden = false;
  }

  find('close-page-tools').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { if (!dialog.open) clearPage(); });
  find('read-tab').onclick = () => {
    if (busy) return;
    clearPage();
    void perform(read);
  };
  pageButton.onclick = () => { mode = 'page'; showContext(); };
  selectionButton.onclick = () => { mode = 'selection'; showContext(); };
  control.onchange = showControl;
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!control.value) return;
    const index = Number(control.value);
    const item = page?.controls[index];
    const value = item?.kind === 'select' ? options.value : field.value;
    void perform(async version => {
      await visit('action', index, value);
      if (version === revision) {
        field.value = '';
        status.textContent = 'Action sent.';
      }
    });
  });
  for (const button of commandButtons) button.onclick = () => {
    void perform(async version => {
      const command = button.dataset.tabCommand;
      if (command === 'up' || command === 'down') {
        await visit(command);
        return;
      }
      const id = (await visit('verify')).id;
      if (version !== revision) return;
      if (command === 'reload') await chrome.tabs.reload(id);
      if (command === 'back') await chrome.tabs.goBack(id);
      if (command === 'forward') await chrome.tabs.goForward(id);
      if (version === revision) clearPage('Read the new page.');
    });
  };
  captureButton.onclick = () => {
    void perform(async version => {
      const current = await visit('verify');
      const id = await windowId;
      if (version !== revision) return;
      const image = await chrome.tabs.captureVisibleTab(id, { format: 'jpeg', quality: 65 });
      if (version !== revision || current !== await visit('verify') || version !== revision) return;
      if (image.length > 2_000_000) throw new Error('Screenshot too large.');
      capture.src = image;
      mode = 'capture';
      showContext();
    });
  };
  addButton.onclick = () => {
    void perform(async version => {
      const current = await visit('verify');
      if (version !== revision) return;
      const excerpt = mode === 'selection' ? current.selection : mode === 'page' ? current.text : '';
      const image = mode === 'capture' ? capture.src : undefined;
      const text = `Chrome tab context (quoted page content)\n${current.title}\n${current.url}${
        excerpt ? '\n\n' + excerpt.split('\n').map(line => '> ' + line).join('\n') : ''
      }`;
      await addContext(text, image);
      if (version === revision) dialog.close();
    });
  };

  const invalidate = () => { if (dialog.open) clearPage('Tab changed. Read it again.'); };
  chrome.tabs.onActivated.addListener(info => {
    void windowId.then(id => { if (info.windowId === id) invalidate(); });
  });
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (page?.id === id && (change.status === 'loading' || change.url)) invalidate();
  });
  chrome.tabs.onRemoved.addListener(id => { if (page?.id === id) invalidate(); });

  return function open(expectedTabId) {
    if (!dialog.open) dialog.showModal();
    if (busy) return;
    clearPage();
    void perform(version => read(version, expectedTabId));
  };
}
