import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import { getSqliteStateStore } from '../storage/sqliteState';
import { readNativeCodexSessionRunning } from './codexNativeSessionStatus';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';

const execute = promisify(execFile);
const namespace = 'desktop-resume-dispatch';
const key = (home: string, id: string) => JSON.stringify([path.resolve(home), id]);

export function clearDesktopRecoveryDispatch(home: string, id: string): void {
  getSqliteStateStore()?.set(namespace, key(home, id), undefined);
}

/** Queue through the desktop daemon, preserving its exclusive conversation ownership. */
export async function resumeDesktopConversation(home: string, id: string, text: string, signal?: AbortSignal): Promise<void> {
  return runCrossWindowExclusive(`codex:desktop-resume:${key(home, id)}`, 'Resume desktop conversation', async leaseSignal => {
    signal = signal ? AbortSignal.any([signal, leaseSignal]) : leaseSignal;
    signal?.throwIfAborted();
    const store = getSqliteStateStore();
    if (!store) throw new Error('Desktop recovery needs durable storage before sending a fallback prompt.');
    if (store.get(namespace, key(home, id))) throw new Error('A desktop continuation was already dispatched. Check the ChatGPT chat before retrying.');
    if (process.platform !== 'win32') throw new Error('The desktop owner is unavailable. Close the chat in its owning app and retry recovery.');
    const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction Stop | Select-Object -First 1 -ExpandProperty InstallLocation"
    ], { windowsHide: true, timeout: 5_000, maxBuffer: 16 * 1024, signal });
    const location = stdout.trim();
    if (!path.isAbsolute(location)) throw new Error('The installed ChatGPT desktop runtime could not be located.');
    const cli = path.join(location, 'app', 'resources', 'codex.exe');
    const options = { windowsHide: true, timeout: 10_000, maxBuffer: 128 * 1024, signal, env: { ...process.env, CODEX_HOME: home } };
    const help = await execute(cli, ['queue', '--help'], options);
    if (!/--resume\b/.test(help.stdout)) throw new Error('Update ChatGPT desktop to use queued Auto Resume. This runtime has no queue --resume command.');
    signal?.throwIfAborted();
    // Persist before dispatch. A lost CLI reply must never replay the queued message.
    store.set(namespace, key(home, id), { dispatchedAt: Date.now() });
    try {
      const queued = await execute(cli, ['queue', '--thread', id, '--message', text, '--resume'], options);
      if (/warn|unable|failed|cannot|could not/i.test(queued.stderr))
        throw new Error(`The prompt was queued but desktop resume needs attention: ${queued.stderr.trim().slice(0, 500)}`);
      if (await readNativeCodexSessionRunning(home, id, signal) !== true)
        throw new Error('The continuation was queued in ChatGPT desktop. Starting the turn is not yet confirmed. Check the chat before retrying.');
      clearDesktopRecoveryDispatch(home, id);
    } catch (error) {
      throw new Error(`Desktop fallback outcome requires review. ${error instanceof Error ? error.message : String(error)} The dispatch was retained to prevent duplicate prompts.`);
    }
  });
}
