import type { DashboardActionPayload, DashboardActionResultPayload } from '../../src/domain/dashboard/types';

export async function downloadWorkspaceFile(filePath: string, request: (payload: DashboardActionPayload) => Promise<DashboardActionResultPayload>, save: (blob: Blob, name: string) => void, onProgress?: (received: number, total: number) => void): Promise<void> {
  const blob = await readWorkspaceFileBlob(filePath, request, onProgress);
  save(blob, filePath.split(/[\\/]/).pop() || 'download');
}

export async function readWorkspaceFileBlob(filePath: string, request: (payload: DashboardActionPayload) => Promise<DashboardActionResultPayload>, onProgress?: (received: number, total: number) => void, signal?: AbortSignal): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0, revision: string | undefined, size: number | undefined, mimeType: string | undefined;
  do {
    signal?.throwIfAborted();
    const result = (await request({ filePath, fileDownloadOffset: offset, fileDownloadRevision: revision })).workspaceFileDownload;
    signal?.throwIfAborted();
    if (!result || result.offset !== offset || !Number.isSafeInteger(result.size) || result.size < offset || revision && result.revision !== revision || size !== undefined && result.size !== size) throw new Error('The file download was not confirmed. Start the download again.');
    const bytes = Uint8Array.from(atob(result.data), char => char.charCodeAt(0));
    if (bytes.length > 512 * 1024 || offset + bytes.length > result.size || !bytes.length && offset < result.size) throw new Error('The file download was incomplete. Start the download again.');
    parts.push(bytes);
    if (offset === 0) mimeType = result.mimeType;
    offset += bytes.length;
    revision = result.revision;
    size = result.size;
    onProgress?.(offset, size);
  } while (offset < size);
  return new Blob(parts, { type: mimeType ?? 'application/octet-stream' });
}
