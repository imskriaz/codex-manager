/* Drives Claude accounts, the model picker, Add account and the master username in a real browser,
 * on a disposable host with its own storage, port and Claude profile. A stand-in CLI signs in, so no real login is used. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const repository = path.resolve(import.meta.dirname, '..'), output = path.join(repository, 'output', 'playwright');
for (const key of Object.keys(process.env)) if (key.startsWith('CODEX_MANAGER_')) delete process.env[key];
const root = await mkdtemp(path.join(tmpdir(), 'manager-provider-ui-')), project = path.join(root, 'project'), profile = path.join(root, 'claude-profile');
await Promise.all([mkdir(project), mkdir(profile), mkdir(output, { recursive: true })]);
process.env.CODEX_MANAGER_STORAGE_ROOT = root;
process.env.NODE_PATH = path.join(repository, 'tools', 'node-vscode-shim');
const require = createRequire(import.meta.url); require('node:module').Module._initPaths();
const { SqliteStateStore } = require('../out/storage/sqliteState.js');
const store = await SqliteStateStore.open(path.join(root, 'manager.sqlite'));
for (const [key, value] of Object.entries({ webDashboardEnabled: true, cliIntegrationEnabled: true, webSocketServerEnabled: false, autoResumeEnabled: false, autoSwitchEnabled: false, autoResetEnabled: false, autoRefreshMinutes: 0, codexModuleEnabled: true, claudeModuleEnabled: true, antigravityModuleEnabled: false })) store.set('settings-overrides:global', key, value);
store.set('global', 'codexManager.onboarding.v1.completed', true);
store.close?.();
const reservation = createServer(); await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
// `auth login` saves an invented login named by the code. `auth status` can report a login held by the native store.
const claudeCli = path.join(root, 'claude.js');
await writeFile(claudeCli, `const fs = require('fs'), path = require('path');
if (process.argv[2] !== 'auth') process.exit(1);
if (process.argv[3] === 'status') {
  const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'native-email');
  const email = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  console.log(JSON.stringify(email ? { loggedIn: true, authMethod: 'claude.ai', email } : { loggedIn: false, authMethod: 'none' }));
  process.exit(email ? 0 : 1);
}
console.log("If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?state=invented ");
process.stdin.once('data', data => {
  const [, name] = /^ok-(\\w+)/.exec(String(data)) || [];
  if (!name) process.exit(1);
  const email = name + '@example.test', home = process.env.CLAUDE_CONFIG_DIR;
  fs.writeFileSync(path.join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'invented-' + name, refreshToken: 'invented-' + name, expiresAt: Date.now() + 86400000, scopes: [], subscriptionType: 'max' } }));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: email, emailAddress: email } }));
  process.exit(0);
});`);
const env = { ...process.env, CODEX_HOME: root, CLAUDE_CONFIG_DIR: profile, CLAUDE_CLI_PATH: claudeCli, CODEX_MANAGER_PORT: String(port), CODEX_MANAGER_WORKSPACE_STORAGE: root };
let hostLog = '';
const host = spawn(process.execPath, [path.join(repository, 'tools', 'start-node.cjs')], { cwd: project, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
for (const stream of [host.stdout, host.stderr]) stream.on('data', chunk => { hostLog = (hostLog + chunk).slice(-8000); });
const stopped = new Promise(resolve => host.once('exit', resolve));
const origin = `http://127.0.0.1:${port}`;
const activeEmail = async () => JSON.parse(await readFile(path.join(profile, '.claude.json'), 'utf8')).oauthAccount.emailAddress;
let browser;
try {
  for (const deadline = Date.now() + 40_000; ;) {
    if (await fetch(origin).then(response => response.ok, () => false)) break;
    if (host.exitCode !== null || Date.now() > deadline) throw new Error(`The disposable host did not start.\n${hostLog}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage(), errors = [], started = Date.now();
    page.setDefaultTimeout(12_000); page.on('pageerror', error => errors.push(error.message));
    const step = async (name, work) => {
      try { await work(); }
      catch (error) { await page.screenshot({ path: path.join(output, `provider-accounts-failed-${width}.png`) }); throw new Error(`${width}px, ${name}: ${error.message}`); }
    };
    const shot = name => page.screenshot({ path: path.join(output, `provider-accounts-${name}-${width}.png`), fullPage: true });
    const card = name => page.locator('article').filter({ hasText: `${name}@example.test` }).first();
    const signIn = async (dialog, code) => {
      const create = dialog.getByRole('button', { name: /Create sign-in link|Try again/ });
      await create.waitFor(); assert.equal(await dialog.getByRole('link', { name: 'Open sign-in' }).count(), 0, 'Nothing starts before it is asked for');
      await create.click();
      const link = dialog.getByRole('link', { name: 'Open sign-in' }); await link.waitFor();
      assert.equal(await link.getAttribute('href'), 'https://claude.com/cai/oauth/authorize?state=invented');
      await dialog.getByLabel('Code from the sign-in page').fill(code);
      await dialog.getByRole('button', { name: 'Verify and connect' }).click();
    };
    const names = width === 1440 ? ['first', 'second'] : ['third', 'fourth'];
    await page.addInitScript(() => localStorage.setItem('codexManager.browserOfferDismissedUntil', String(Date.now() + 86_400_000)));
    await page.goto(origin);
    await step('add account', async () => {
      // With no account yet, the same form is part of the page.
      const first = width === 1440;
      if (!first) await page.getByRole('button', { name: /add account/i }).first().click();
      const dialog = first ? page.locator('.account-flow').first() : page.getByRole('dialog', { name: 'Add account' });
      await dialog.getByRole('button', { name: /Sign in with Claude/ }).click();
      await signIn(dialog, 'wrong'); await dialog.getByRole('alert').waitFor(); await shot('wrong-code');
      await signIn(dialog, `ok-${names[0]}`); await page.getByText(`${names[0]}@example.test`).first().waitFor(); await shot('added');
      await dialog.getByRole('button', { name: 'Done' }).click({ timeout: 3_000 }).catch(error => { if (!first) throw error; });
      await card(names[0]).waitFor();
    });
    await step('second account', async () => {
      await page.getByRole('button', { name: /add account/i }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Add account' });
      await dialog.getByRole('button', { name: /Sign in with Claude/ }).click();
      await signIn(dialog, `ok-${names[1]}`); await dialog.getByRole('button', { name: 'Done' }).click(); await card(names[1]).waitFor();
    });
    await step('star, disable, enable', async () => {
      const target = card(names[1]);
      const star = target.locator('.saved-queue-priority-toggle'), toggle = target.locator('.saved-enabled-toggle'), pressed = (control, value) => page.waitForFunction(([element, value]) => element.getAttribute('aria-pressed') === value, [control, value]);
      await star.click(); await pressed(await star.elementHandle(), 'true');
      await toggle.click(); await pressed(await toggle.elementHandle(), 'false');
      await toggle.click(); await pressed(await toggle.elementHandle(), 'true');
    });
    await step('switch', async () => {
      const access = card(names[1]).locator('.saved-actions button').first();
      await access.click(); await page.locator('article.active').filter({ hasText: `${names[1]}@example.test` }).waitFor();
      assert.equal(await activeEmail(), `${names[1]}@example.test`);
      await page.waitForTimeout(400); await shot('cards');
    });
    await step('unload and switch back', async () => {
      const access = card(names[1]).locator('.saved-actions button').first();
      await access.click(); await page.waitForFunction(() => !document.querySelector('article.active'));
      await access.click(); await page.locator('article.active').filter({ hasText: `${names[1]}@example.test` }).waitFor();
      assert.equal(await activeEmail(), `${names[1]}@example.test`);
    });
    await step('a login made outside Manager is imported and the earlier one kept', async () => {
      const name = `outside${width}`, email = `${name}@example.test`, began = Date.now();
      await writeFile(path.join(profile, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'invented-' + name, refreshToken: 'invented-' + name, expiresAt: Date.now() + 86_400_000, scopes: [], subscriptionType: 'max' } }));
      await writeFile(path.join(profile, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: email, emailAddress: email } }));
      await page.locator('article.active').filter({ hasText: email }).waitFor({ timeout: 45_000 });
      console.log(`${width}px: imported by itself after ${Math.round((Date.now() - began) / 1000)} s`);
      const database = await SqliteStateStore.open(path.join(root, 'manager.sqlite'));
      try {
        const deadline = Date.now() + 10_000;
        for (;;) {
          const login = database.prepare('SELECT id FROM provider_accounts WHERE email = ?').get(email);
          if (login && database.get('secrets', `claude.account.${login.id}`)) break;
          assert.ok(Date.now() < deadline, 'Claude login was automatically saved to SQLite');
          await new Promise(resolve => setTimeout(resolve, 200));
        }
      } finally { database.close(); }
      await page.getByRole('button', { name: /add account/i }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Add account' });
      await dialog.getByRole('button', { name: /Import current sign-in/ }).click(); await dialog.getByRole('button', { name: 'Import sign-in' }).click();
      await dialog.getByText(`Imported ${email} (Claude).`).waitFor({ timeout: 45_000 }); await shot('import'); await dialog.getByRole('button', { name: 'Done' }).click();
      await card(names[1]).locator('.saved-actions button').first().click();
      await page.locator('article.active').filter({ hasText: `${names[1]}@example.test` }).waitFor(); assert.equal(await activeEmail(), `${names[1]}@example.test`);
    });
    await step('menu and remove', async () => {
      const target = card(names[0]);
      await target.getByRole('button', { name: /more/i }).click(); await page.locator('.saved-overflow-menu').getByRole('button', { name: /account info/i }).waitFor(); await shot('menu');
      await page.locator('.saved-overflow-menu').getByRole('button', { name: /remove/i }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
      await card(names[0]).waitFor({ state: 'detached' });
    });
    await step('toolbar', async () => {
      assert.equal(await page.locator('.dashboard-view-controls').getByRole('button', { name: 'More account actions' }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'No sideways scrolling');
    });
    await step('own username', async () => {
      if (width === 390) await page.getByRole('button', { name: 'Show sessions sidebar', exact: true }).click();
      await page.locator('.cli-settings-shortcut').click();
      const settings = page.getByRole('dialog', { name: /settings/i }).first();
      await settings.getByRole('button', { name: 'Change master username' }).click();
      const dialog = page.getByRole('dialog', { name: 'Change master username' }), input = dialog.getByLabel('New username');
      await input.fill('-bad'); assert.ok(await dialog.getByRole('button', { name: 'Save username' }).isDisabled());
      await input.fill(`owner.${width}`); await shot('username'); await dialog.getByRole('button', { name: 'Save username' }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await settings.getByLabel('Master username', { exact: true }).inputValue(), `owner.${width}`);
    });
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px (${Date.now() - started} ms)`);
    await context.close();
  }
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto(origin);
  const nativeEmail = 'native-store@example.test';
  await writeFile(path.join(profile, 'native-email'), nativeEmail);
  await writeFile(path.join(profile, '.credentials.json'), '{}');
  await page.locator('article.active').filter({ hasText: nativeEmail }).waitFor({ timeout: 45_000 });
  const codexEmail = 'codex-local@example.test';
  const jwt = payload => `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.fixture`;
  const accountId = 'local-codex-account';
  const token = jwt({ email: codexEmail, exp: Math.floor(Date.now() / 1000) + 86_400, 'https://api.openai.com/auth': { chatgpt_account_id: accountId } });
  const raw = JSON.stringify({ auth_mode: 'chatgpt', tokens: { id_token: token, access_token: token, account_id: accountId } });
  await writeFile(path.join(root, 'auth.json'), raw);
  await page.locator('article.active').filter({ hasText: codexEmail }).waitFor({ timeout: 45_000 });
  assert.equal(await readFile(path.join(root, 'auth.json'), 'utf8'), raw);
  console.log('PASS native Claude status and external Codex sign-in appeared as current accounts');
  await context.close();
} finally {
  await browser?.close(); host.kill();
  await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 8_000))]);
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(error => console.warn(`Disposable files remain in ${root}: ${error.code}`));
}
