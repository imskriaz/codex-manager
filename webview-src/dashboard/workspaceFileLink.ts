import { normalizeNativePath } from '../../src/utils/nativePaths';

/** Classify local file references without turning web links into filesystem reads. */
export function workspaceFileFromLink(href: string): string | undefined {
  let value = href.trim();
  if (!value || value.startsWith('#') || value.startsWith('?') || /[\0\r\n]/.test(value)) return;
  if (/^(?:file:|vscode(?:-insiders)?:\/\/file\/)/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.username || url.password) return;
      value = url.pathname;
      if (url.protocol === 'file:' && url.hostname && url.hostname !== 'localhost') value = `//${url.hostname}${value}`;
      else value = value.replace(/^\/([a-z]:\/)/i, '$1');
    } catch { return; }
  } else if (value.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return;
  value = value.split(/[?#]/, 1)[0]!;
  try { value = decodeURIComponent(value); } catch { /* Keep a malformed filename local so its read reports failure. */ }
  value = value.replace(/(?::\d+(?::\d+)?)$/, '').replace(/\\/g, '/').replace(/^\/([a-z]:\/)/i, '$1');
  return value && !/[\0\r\n]/.test(value) ? value : undefined;
}

export function workspaceRelativePath(filePath: string, projectPath: string | undefined): string {
  const native = normalizeNativePath(filePath);
  const file = (workspaceFileFromLink(native) ?? native).replace(/\\/g, '/');
  return relativeToWorkspaceRoot(file, projectPath);
}

function relativeToWorkspaceRoot(file: string, projectPath: string | undefined): string {
  const root = normalizeNativePath(projectPath?.trim() ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const windows = /^(?:[a-z]:|\/\/)/i.test(root);
  const comparableFile = windows ? file.toLowerCase() : file;
  const comparableRoot = windows ? root.toLowerCase() : root;
  return root && comparableFile.startsWith(`${comparableRoot}/`) ? file.slice(root.length + 1) : file;
}

/** Scope a confirmed native download to the file's parent directory. */
export function outsideWorkspaceFile(file: string, projectPath: string | undefined): { folder: string; name: string } | undefined {
  const windows = /^[a-z]:\//i.test(file);
  if ((!windows && !/^\/(?!\/)/.test(file)) || relativeToWorkspaceRoot(file, projectPath) !== file) return;
  const name = file.split('/').at(-1);
  if (!name || /(?:^|\/)\.{1,2}(?:\/|$)|[\0\r\n]/.test(file) || (windows && file.slice(2).includes(':'))) return;
  return { folder: file.slice(0, -name.length), name };
}

/** References in a Markdown file resolve from its directory within the project. */
export function workspaceDocumentLink(link: string, documentPath: string, projectPath?: string): string | undefined {
  const relative = relativeToWorkspaceRoot(link, projectPath);
  if (/^(?:\/|[a-z]:)/i.test(relative)) return undefined;
  const absolute = /^(?:\/|[a-z]:)/i.test(link);
  const segments = absolute ? [] : documentPath.split('/').slice(0, -1);
  for (const part of relative.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!segments.length) return undefined;
      segments.pop();
    } else segments.push(part);
  }
  return segments.join('/') || undefined;
}
