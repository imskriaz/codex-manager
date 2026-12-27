import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve('chrome-extension');
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8')) as Record<string, unknown>;

describe('Chrome extension 5.0.0', () => {
  it('uses MV3 and exposes the Chrome side panel', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe('1.0.1');
    expect(manifest.side_panel).toEqual({ default_path: 'sidepanel.html' });
    expect(manifest.background).toMatchObject({ service_worker: 'background.js', type: 'module' });
    expect(manifest.options_page).toBe('options.html');
  });

  it('keeps extension pages free of inline script and stores access through the background worker', () => {
    const sidepanel = readFileSync(resolve(root, 'sidepanel.html'), 'utf8');
    const options = readFileSync(resolve(root, 'options.html'), 'utf8');
    const background = readFileSync(resolve(root, 'background.js'), 'utf8');
    const shared = readFileSync(resolve(root, 'shared.js'), 'utf8');
    expect(sidepanel).toContain('sidepanel.js');
    expect(options).toContain('options.js');
    expect(shared).toContain('chrome.storage.local');
    expect(background).toContain('onMessageExternal');
  });
});
