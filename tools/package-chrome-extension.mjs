import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
const root = path.resolve('chrome-extension');
const extensionManifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const zip = new JSZip();
async function add(directory, relative = '') {
  for (const entry of await readdir(path.join(directory, relative), { withFileTypes: true })) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) await add(directory, name);
    else zip.file(name.replaceAll('\\', '/'), await readFile(path.join(directory, name)));
  }
}
await add(root);
await mkdir('dist', { recursive: true });
const output = path.join('dist', `codex-manager-chrome-${extensionManifest.version}.zip`);
const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
await writeFile(output, buffer);
await writeFile(path.join('dist', 'codex-manager-chrome.zip'), buffer);
console.log(`Chrome extension packaged: ${output}`);
