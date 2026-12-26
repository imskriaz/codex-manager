/* Read-only: compares Claude and Antigravity cards with a ChatGPT card on the running dashboard, using this workspace's build. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { useWorkspaceDashboardAssets } from './workspace-dashboard-assets.mjs';

const origin = process.env.CODEX_MANAGER_UI_URL || 'http://127.0.0.1:39875', output = path.resolve('output', 'playwright');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(15_000); page.on('pageerror', error => errors.push(error.message));
    const sent = []; page.on('websocket', socket => socket.on('framesent', frame => sent.push(String(frame.payload)))); page.on('request', request => { if (request.method() === 'POST') sent.push(request.postData() ?? ''); });
    await useWorkspaceDashboardAssets(page, origin);
    await page.goto(origin); await page.locator('.accounts-grid article').nth(1).waitFor(); await page.waitForTimeout(1_500);
    for (const view of ['cards', 'table']) {
      if (view === 'table') await page.locator('.dashboard-view-toggle').click();
      const cards = await page.evaluate(() => [...document.querySelectorAll('.accounts-grid article')].map(article => {
        const front = article.querySelector('.saved-card-front') ?? article, box = front.getBoundingClientRect(), style = getComputedStyle(front);
        const parts = [...article.querySelectorAll('.saved-select-toggle, .saved-queue-priority-toggle, .saved-enabled-toggle, .saved-reauthorize-control, .saved-actions > *, .saved-table-actions > *, .row')].filter(part => !part.closest('.saved-card-back') && !part.matches('.saved-enabled-control-wrap'))
          .map(part => { const rect = part.getBoundingClientRect(); return { kind: part.matches('.saved-enabled-toggle, .saved-reauthorize-control') ? 'primary' : part.className.split(' ')[0], y: Math.round(rect.y - box.y), height: Math.round(rect.height) }; }).filter(part => part.height);
        return { name: article.getAttribute('aria-label'), badge: article.querySelector('.saved-plan-badge')?.textContent.trim(), active: article.classList.contains('active'), signIn: Boolean(article.querySelector('.saved-reauthorize-control')),
          back: Boolean(article.querySelector('.saved-card-back')), height: Math.round(box.height), background: style.backgroundColor, border: style.borderColor, image: style.backgroundImage, rows: parts.filter(part => part.kind === 'row').length, parts };
      }));
      // The phone table hides the switch on every card but keeps a sign-in button within reach.
      if (width === 390 && view === 'table') { for (const card of cards.filter(item => !item.signIn)) assert.ok(!card.parts.some(part => part.kind === 'primary'), `${card.name}: switch hidden in the phone table`); for (const card of cards) card.parts = card.parts.filter(part => part.kind !== 'primary'); }
      const provider = card => /^(Claude|Antigravity)/.test(card.badge ?? ''), codex = cards.find(card => !provider(card) && card.active) ?? cards.find(card => !provider(card));
      const others = cards.filter(provider); assert.ok(codex && others.length, 'A ChatGPT card and a provider card are shown');
      for (const card of others) {
        const like = cards.find(item => !provider(item) && item.active === card.active) ?? codex, label = `${width}px ${view} ${card.badge}`;
        for (const key of ['height', 'background', 'border', 'image', 'rows', 'back']) assert.ok(card[key] === like[key] || key === 'height' && Math.abs(card[key] - like[key]) <= 1, `${label}: ${key} ${card[key]} vs ${like[key]}`);
        assert.deepEqual(card.parts.map(part => part.kind), like.parts.map(part => part.kind), `${label}: same controls`);
        // Rounding can move a part by one pixel. The sign-in icon is smaller than the switch it replaces, on every card.
        card.parts.forEach((part, index) => assert.ok(Math.abs(part.y + part.height / 2 - like.parts[index].y - like.parts[index].height / 2) <= 1 && (card.signIn && part.kind === 'primary' || Math.abs(part.height - like.parts[index].height) <= 1), `${label}: ${part.kind} is placed like the ChatGPT card: ${JSON.stringify([part, like.parts[index]])}`));
      }
      console.log(JSON.stringify({ width, view, compared: others.map(card => card.badge) }));
    }
    await page.locator('.dashboard-view-toggle').click();
    const first = page.getByRole('button', { name: 'Sign in with Claude', exact: true });
    if (await first.count()) {
      await first.click(); const dialog = page.getByRole('dialog', { name: 'Sign in with Claude' }); await dialog.getByRole('button', { name: 'Create sign-in link' }).waitFor();
      await page.waitForTimeout(500); await page.screenshot({ path: path.join(output, `provider-sign-in-${width}.png`) });
      assert.ok(!sent.some(message => message.includes('manageProviderAccount')), 'Opening the form starts nothing');
      await page.keyboard.press('Escape');
    }
    await page.locator('.accounts-grid').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(output, `provider-cards-${width}.png`) });
    assert.deepEqual(errors, []); await context.close();
  }
} finally { await browser.close(); }
