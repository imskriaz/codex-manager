import { onDidChangeConfiguration } from "../storage/configurationEvents";
import * as crypto from "crypto";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as zlib from "zlib";
import { promisify } from "util";
import * as vscode from "vscode";
import { fetch as undiciFetch } from "undici";
import { runWithConcurrencyLimit, waitWithin } from "../utils/concurrency";
import { isPersistentLoggingEnabled, recordPersistentEvent } from "../utils/persistentLog";
import { readSafeFileSnapshot } from "../utils/safeFileReads";
import { publishDashboardRealtime } from "./dashboardRealtime";
import { getCodexHomeStateKey } from "../codex/authFile";
import { readCrossWindowActiveAccountIds } from "./windowAccountMode";
import type { AccountClaimRequest, AccountClaimResult } from "./accountClaimAuthority";
import type { SharedCodexManagerAccountJson } from "../core/types";
import { AccountsRepository } from "../storage";
import { CrossWindowOperationBusyError, runCrossWindowExclusive, runCrossWindowJoined, runEncryptedSyncOperation, runSharedMaintenance } from "../utils/crossWindowOperations";
import { getCodexManagerConfiguration, getSyncHeartbeatMinutes } from "../infrastructure/config/extensionSettings";
import { clearTokenAutomationError } from "../presentation/workbench/tokenAutomationState";
import { getCodexManagerStorageRoot } from "../utils/storageRoot";
import { deleteSqliteStateFile, getSqliteMementoStorage, getSqliteStateStore, hasSqliteStateFile, listSqliteStateFiles, readSqliteStateFile, sqliteStoreForFile, writeSqliteStateFile } from "../storage/sqliteState";
import { canonicalizeSyncAccountLeases, isValidSyncAccountLease, type SyncAccountLease } from "./syncLeases";
import {
  canonicalizeSyncAccountEnablement,
  createSyncAccountEnablement,
  isValidSyncAccountEnablement,
  mergeSyncAccountEnablement,
  isSyncAccountEnablementActive,
  SYNC_ACTIVITY_LEASE_TIMEOUT_MS,
  type SyncAccountEnablement
} from "./syncEnablementRegistry";

const SYNC_KEY = "codexManager.encryptedSync.v1";
const PASSPHRASE_KEY = "codexManager.encryptedSync.passphrase";
const DASHBOARD_SESSION_SECRET_KEY = "codexManager.webDashboard.sessions.v1";
const DEVICE_KEY = "codexManager.encryptedSync.deviceId";
const LOCAL_DELETIONS_KEY = "codexManager.encryptedSync.localDeletions.v1";
const LOCAL_ENABLEMENT_KEY = "codexManager.encryptedSync.localEnablement.v1";
const LEGACY_LOCAL_ASSIGNMENTS_KEY = "codexManager.encryptedSync.localAssignments.v1";
const LOCAL_ENABLEMENT_PENDING_KEY = "codexManager.encryptedSync.localEnablementPending.v1";
const LOCAL_VAULT_DIRTY_KEY = "codexManager.encryptedSync.vaultDirty.v1";
// Realtime peers carry immediate changes. Batch durable Settings Sync writes
// so account activity cannot exhaust VS Code's device-wide request budget.
const SYNC_ACTIVITY_RENEWAL_INTERVAL_MS = 10 * 60 * 1000;
const VAULT_SYNC_MAX_RETRY_DELAY_MS = 30 * 60 * 1000;
const STARTUP_VAULT_MERGE_DELAY_MS = 30 * 1000;
// Settings Sync updates extension globalState asynchronously and does not
// expose a per-key change event. Poll the downloaded ciphertext so a receiving
// PC applies new accounts and credential revisions without requiring a restart
// or a second manual command.
const DOWNLOADED_VAULT_POLL_INTERVAL_MS = 5 * 1000;
const MAX_VAULT_CONFLICT_RETRIES = 3;
const REGISTRY_OVERRIDE_KEY = "codexManager.encryptedSync.enablementOverride.v1";
const SCRYPT_COST = 131_072;
const compressVault = promisify(zlib.gzip);
const decompressVault = promisify(zlib.gunzip);
const MAX_ACCOUNTS = 500;
const MAX_LEASES = 500;
const MAX_DELETIONS = 1_000;
const MAX_ENABLEMENT_RECORDS = 1_000;
const MAX_PLAINTEXT_BYTES = 16 * 1024 * 1024;
const MAX_ENVELOPE_BYTES = 2 * 1024 * 1024;
const MAX_METADATA_LENGTH = 4096;
const MAX_TOKEN_LENGTH = 512 * 1024;
const VAULT_AUTHENTICATION_ERROR = "The password is incorrect or the synchronized data was modified.";
const SETTINGS_SYNC_SUSPENDED_MESSAGE =
  "VS Code Settings Sync is suspended because this device made too many requests. Restart Visual Studio Code to resume. Your local account changes are saved.";
const LEGACY_DURABLE_VAULT_FILE = "encrypted-accounts-vault.json";
const DURABLE_ACCOUNTS_DIRECTORY = "accounts";
const DURABLE_ACCOUNT_FILE_SUFFIX = ".json";
let encryptedSyncNeedsConfiguration = false;
let encryptedSyncNeedsSettingsSync = false;
let encryptedSyncSettingsFailure: string | undefined;
let visibleAccountEnablement: SyncAccountEnablement[] = [];
let visibleEnablementDeviceId: string | undefined;
let visibleOnlineDeviceIds: Set<string> | undefined;
let encryptedSyncRegistryOverrideEnabled = false;
let pendingEnablementAccountIds = new Set<string>();
let encryptedSyncLastCompletedAt: number | undefined;
let encryptedSyncLastSessionCount: number | undefined;
let encryptedSyncLastEnabledSessionCount: number | undefined;

export type SyncAccountEntry = SharedCodexManagerAccountJson;

export type SyncPayload = {
  format: "codex-manager-encrypted-sync";
  version: 1;
  updatedAt: number;
  deviceId: string;
  accounts: SyncAccountEntry[];
  /** Legacy read-only field. New vaults do not publish real-time account usage leases. */
  leases?: SyncAccountLease[];
  /** Deletion tombstones prevent stale PCs from restoring removed accounts. */
  deletions?: SyncAccountDeletion[];
  /** Plain per-account enable/disable registry. */
  enablementRegistry?: SyncAccountEnablement[];
  /** Legacy development field migrated into enablementRegistry when encountered. */
  assignments?: SyncAccountEnablement[];
};

export type SyncAccountDeletion = {
  accountId: string;
  deletedAt: number;
  deviceId: string;
};

export type SyncedAccountLeaseView = SyncAccountLease & { isCurrentDevice: boolean; online?: boolean };

export type EncryptedSyncMutationReason =
  | "account-added"
  | "account-removed"
  | "credentials-changed"
  | "enablement-changed"
  | "token-refresh-setting-changed"
  | "sync-configured";

type CipherEnvelopeBase = {
  format: "codex-manager-encrypted-sync";
  version: 1;
  updatedAt: number;
  deviceId: string;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
};

type CipherEnvelope = CipherEnvelopeBase & {
  compression: "gzip";
};

type ParsedCipherEnvelope = CipherEnvelopeBase & {
  /** Early v1 vaults used gzip but did not authenticate an explicit compression field. */
  compression?: "gzip";
};

class VaultPasswordChangedError extends Error {
  constructor() { super("The shared password changed during backup. The newer password was preserved; backup will retry."); }
}

type DurableVaultMutation = {
  upsertAccountIds?: readonly string[];
  removedAccountIds?: readonly string[];
};

type DurableVaultRestoreResult = {
  restoredCount: number;
  failedFiles: string[];
  firstFailure?: unknown;
};

/** Opt-in encrypted account-claim coordination. Credentials always remain local. */
export class EncryptedSyncManager implements vscode.Disposable {
  private disposed = false;
  private syncing = false;
  private awaitingRealtimeConfirmation = false;
  private lastRemoteRaw: string | undefined;
  private lastHandledDownloadedVaultRaw: string | undefined;
  private lastRemotePayload: SyncPayload | undefined;
  private lastRemotePassphraseHash: string | undefined;
  private mutationChain: Promise<void> = Promise.resolve();
  private realtimeVaultMutations: Promise<boolean> = Promise.resolve(true);
  private mutationVersion = 0;
  private currentSyncTask: Promise<boolean> | undefined;
  private backgroundSyncAbort: AbortController | undefined;
  private settingsSyncTask: Promise<unknown> | undefined;
  private stopClaimStorageSubscription: (() => void) | undefined;
  private localEnablementWrites = 0;
  private currentSyncAnnouncesSuccess = false;
  private currentSyncUsesSettingsSync = false;
  private backgroundSyncTimer: NodeJS.Timeout | undefined;
  private startupVaultMergeTimer: NodeJS.Timeout | undefined;
  private downloadedVaultPollTimer: NodeJS.Timeout | undefined;
  private configurationSubscription: vscode.Disposable | undefined;
  private realtimeVaultCache: { mutationVersion: number; encrypted: string } | undefined;
  private backgroundSyncRetryDelayMs = this.getVaultSyncDebounceDelayMs();
  private readonly pendingVaultMutationReasons = new Set<string>();
  private vaultDirtyPersistence: Promise<void> = Promise.resolve();
  private durableVaultWriteChain: Promise<void> = Promise.resolve();
  private durableVaultSaveQueued = false;
  private durableVaultFullSave = false;
  private readonly durableVaultUpserts = new Set<string>();
  private readonly durableVaultRemovals = new Set<string>();
  private durableVaultRetryTimer: NodeJS.Timeout | undefined;
  private durableVaultRetryDelayMs = 1_000;
  private readonly durableVaultFingerprints = new Map<string, { payload: string; password: string; ciphertext: string }>();
  private readonly legacyDurableVaultPath: string | undefined;
  private readonly durableAccountsDirectory: string | undefined;
  private readonly legacyMigrationAccountIds = new Set<string>();
  private realtimeSyncPublisher: (() => Promise<boolean>) | undefined;
  private onStateChanged: (() => void) | undefined;
  private applyingRemote = false;
  private localEnablementDefaults = new Map<string, boolean>();
  private readonly pendingDeletionAccountIds = new Set<string>();
  private deviceIdPromise: Promise<string> | undefined;
  private localDeviceId: string | undefined;
  private settingsSyncSuspended = false;
  private readonly preparedCurrentClaims = new Set<string>();
  private currentClaimTimer: NodeJS.Timeout | undefined;
  private currentClaimRefreshInFlight = false;
  private currentClaimTask: Promise<void> | undefined;
  private cancelCurrentClaim: (() => void) | undefined;
  private currentClaimRetryTimer: NodeJS.Timeout | undefined;
  private lastClaimFailure: string | undefined;
  private lastClaimVerifiedAt: number | undefined;

  private isCurrentAccountOnly(): boolean {
    return this.isEnabled() && getCodexManagerConfiguration().get<boolean>("encryptedSyncClaimAllAccountsEnabled", false) !== true;
  }

  private async requestCurrentClaim(action: "acquire" | "release", accountId: string, token: string = crypto.randomUUID(), signal?: AbortSignal): Promise<AccountClaimResult> {
    signal?.throwIfAborted();
    if (action === "acquire" && !this.isEnabled()) throw new Error("Sync and Claim is off. No account was claimed.");
    const domain = getCodexManagerConfiguration().get<string>("cloudflaredDomain", "").trim();
    if (!domain) throw new Error("Current-account-only claims need a shared HTTPS dashboard domain. Configure the same domain on every PC before switching.");
    const origin = new URL(domain);
    if (origin.protocol !== "https:" || origin.username || origin.password) throw new Error("Use a shared HTTPS dashboard domain for current-account-only claims.");
    const deviceId = await waitWithin(this.getDeviceId(), 10_000, "Device identity storage is still busy.", signal);
    const request: AccountClaimRequest = { action, accountId, token, deviceId, deviceName: resolveDeviceName(), requestId: crypto.randomUUID(), sentAt: Date.now() };
    const sign = async (text: string) => {
      if (this.canAuthenticatePeers()) return this.signRealtimePeerPayload(text);
      const password = await this.context.secrets.get(PASSPHRASE_KEY);
      return password ? crypto.createHmac('sha256',crypto.createHash('sha256').update(`peer-presence-v1:${password}`,'utf8').digest()).update(text,'utf8').digest('base64url') : undefined;
    };
    const signature = await waitWithin(sign(JSON.stringify(request)), 10_000, "Shared password storage is still busy.", signal);
    if (!signature) throw new Error("Configure the shared dashboard password before claiming an account.");
    if (action === "acquire" && !this.isEnabled()) throw new Error("Sync and Claim is off. No account was claimed.");
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await undiciFetch(new URL("/api/peer-account-claim", origin), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ request, signature }), signal: controller.signal, redirect: "error" });
      if (!response.ok) recordPersistentEvent("debug", "account-claim", "Shared account claim HTTP response", {
        action, status: response.status, category: response.status >= 500 ? "upstream-or-routing" : "request-rejected"
      });
      if (response.status === 401) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error("Shared account-claim authentication was rejected (HTTP 401). Check the shared host and proxy configuration. Local operations remain available.");
      }
      if ([404, 405, 501].includes(response.status)) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error(`The shared dashboard host does not support signed account claims (HTTP ${response.status}). Update and reload Codex Manager on the PC hosting the shared dashboard, then retry. Account switching does not use a browser login session.`);
      }
      if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error(`The shared account-claim endpoint returned an unexpected response (HTTP ${response.status}). Check the shared host and proxy routing before retrying.`);
      }
      const payload = await response.json() as { result?: AccountClaimResult; signature?: string; error?: string };
      signal?.throwIfAborted();
      if (!response.ok || !payload.result || typeof payload.signature !== "string" || payload.result.requestId !== request.requestId ||
          !await waitWithin((async () => {
            if (this.canAuthenticatePeers()) return this.verifyRealtimePeerPayload(JSON.stringify(payload.result),payload.signature!);
            const expected=await sign(JSON.stringify(payload.result));
            if(!expected) return false;
            const actual=Buffer.from(payload.signature!,'utf8'), bytes=Buffer.from(expected,'utf8');
            return actual.length===bytes.length && crypto.timingSafeEqual(actual,bytes);
          })(), 10_000, "Shared claim verification is still pending.", signal)) throw new Error(payload.error ?? "The shared dashboard could not confirm the account claim. Retry after reconnecting.");
      signal?.throwIfAborted();
      if (!payload.result.ok || !payload.result.claim || !isValidSyncAccountEnablement(payload.result.claim) || payload.result.claim.accountId !== accountId || payload.result.claim.deviceId !== request.deviceId) {
        recordPersistentEvent("debug", "account-claim", "Shared account claim rejected by the authority", { action, status: response.status });
        throw new Error(payload.result.error ?? "The shared account claim was rejected.");
      }
      if (payload.result.claim.enabled !== (action === "acquire")) throw new Error("The shared host returned an inconsistent account claim. Refresh claims and retry.");
      const before = syncEnablementFingerprint(this.readLocalEnablement());
      if (action === 'acquire' && !this.isEnabled()) {
        await this.requestCurrentClaim('release',accountId,payload.result.claim.claimToken ?? token);
        return payload.result;
      }
      try {
        if (action === 'release' && !this.isEnabled()) await this.storeLocalEnablement(mergeSyncAccountEnablement(this.readLocalEnablement(),[payload.result.claim]),deviceId);
        else await this.applyRealtimeEnablementRegistry([payload.result.claim]);
      }
      catch { throw new Error("The shared host updated ownership, but local claim storage failed. Restore storage and retry before using this account."); }
      if (before !== syncEnablementFingerprint(this.readLocalEnablement())) this.markVaultDirty("enablement-changed", this.getVaultSyncDebounceDelayMs());
      this.lastClaimVerifiedAt = Date.now();
      this.lastClaimFailure = undefined;
      return payload.result;
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
  }

  private queueCurrentAccountReconciliation(delayMs = 100): void {
    if (this.disposed || this.currentClaimRetryTimer) return;
    this.currentClaimRetryTimer = setTimeout(() => {
      this.currentClaimRetryTimer = undefined;
      void this.reconcileCurrentAccountClaim().catch((error) => {
        if (this.disposed) return;
        if (error instanceof CrossWindowOperationBusyError) { this.queueCurrentAccountReconciliation(5_000); return; }
        const reason = error instanceof Error ? error.message : String(error);
        if (reason !== this.lastClaimFailure) {
          this.lastClaimFailure = reason;
          if (isPersistentLoggingEnabled())
            recordPersistentEvent("warning", "account-claim", "Shared account ownership could not be confirmed", { reason, lastVerifiedAt: this.lastClaimVerifiedAt, retryMs: 30_000 });
          else console.warn("[codexManager]", "Shared account ownership could not be confirmed. Local operations remain available and confirmation and cleanup will retry.");
        }
        this.queueCurrentAccountReconciliation(30_000);
      });
    }, delayMs);
    this.currentClaimRetryTimer.unref?.();
  }

  private reconcileCurrentAccountClaim(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.isEnabled() && !this.readLocalEnablement().some(entry => entry.enabled)) return Promise.resolve();
    if (this.currentClaimTask) return this.currentClaimTask;
    const task = runCrossWindowExclusive(`account:switch:${getCodexHomeStateKey()}`, "Current account ownership", async (signal) => {
      const controller = new AbortController();
      const cancel = () => controller.abort(signal.reason ?? new Error("Ownership renewal stopped."));
      this.cancelCurrentClaim = cancel;
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted || this.disposed) cancel();
      try { await this.reconcileCurrentAccountClaimLocked(controller.signal); }
      catch (error) {
        if (!controller.signal.aborted) throw error;
        this.queueCurrentAccountReconciliation();
      } finally {
        signal.removeEventListener("abort", cancel);
        if (this.cancelCurrentClaim === cancel) this.cancelCurrentClaim = undefined;
      }
    }, { background: true });
    this.currentClaimTask = task;
    void task.finally(() => { if (this.currentClaimTask === task) this.currentClaimTask = undefined; }).catch(() => undefined);
    return task;
  }

  private async reconcileCurrentAccountClaimLocked(signal?: AbortSignal): Promise<void> {
    if (this.disposed || this.currentClaimRefreshInFlight) return;
    this.currentClaimRefreshInFlight = true;
    try {
      await waitWithin(this.mutationChain.catch(() => undefined), 500, "Account claim storage is still busy; maintenance will retry.", signal);
      if (!this.isEnabled()) {
        const deviceId = await waitWithin(this.getDeviceId(),500,'Device identity storage is still busy.',signal);
        let released=false;
        for (const claim of this.readLocalEnablement()) {
          if (this.isEnabled() || this.disposed) return;
          if (claim.deviceId !== deviceId || !claim.enabled) continue;
          released=true;
          if (claim.currentOnly) await this.requestCurrentClaim('release',claim.accountId,claim.claimToken,signal);
          else {
            const released={...claim,enabled:false,revision:claim.revision+1,updatedAt:Date.now(),lastSyncedAt:Date.now()};
            await this.storeLocalEnablement(mergeSyncAccountEnablement(this.readLocalEnablement(),[released]),deviceId);
          }
        }
        if(released) this.onStateChanged?.();
        return;
      }
      const records = await waitWithin(this.repo.listAccounts(), 500, "Current account discovery is still pending.", signal);
      const active = records.find((account) => account.isActive);
      const activeAccountIds = new Set(await waitWithin(readCrossWindowActiveAccountIds(), 500, "Other window account discovery is still pending.", signal));
      const currentOnly = this.isCurrentAccountOnly();
      if (currentOnly) {
        if (active) activeAccountIds.add(active.id);
      } else {
        for (const account of records) if (account.enabled !== false) activeAccountIds.add(account.id);
      }
      const deviceId = await waitWithin(this.getDeviceId(), 500, "Device identity storage is still busy.", signal);
      const failures: string[] = [];
      const requestClaim = async (action: "acquire" | "release", accountId: string, token?: string): Promise<void> => {
        signal?.throwIfAborted();
        try { await this.requestCurrentClaim(action, accountId, token, signal); }
        catch (error) {
          signal?.throwIfAborted();
          failures.push(error instanceof Error ? error.message : String(error));
        }
      };
      for (const claim of this.readLocalEnablement()) {
        signal?.throwIfAborted();
        if (this.disposed) return;
        if (claim.deviceId !== deviceId || this.preparedCurrentClaims.has(claim.accountId)) continue;
        if (claim.enabled && !activeAccountIds.has(claim.accountId)) await requestClaim("release", claim.accountId, claim.claimToken);
        else if (claim.currentOnly && !this.isCurrentAccountOnly() && activeAccountIds.has(claim.accountId)) await requestClaim("acquire", claim.accountId);
      }
      if (failures.length) throw new Error([...new Set(failures)].join(" "));
      if (!this.disposed && currentOnly && this.isCurrentAccountOnly()) {
        // Renew every live window's account, including ones absent from this home.
        for (const accountId of activeAccountIds) {
          if (this.disposed || !this.isCurrentAccountOnly()) break;
          if (this.preparedCurrentClaims.has(accountId)) continue;
          await requestClaim("acquire", accountId);
        }
        if (failures.length) throw new Error([...new Set(failures)].join(" "));
      }
    } finally { this.currentClaimRefreshInFlight = false; }
  }

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly repo: AccountsRepository,
    legacyDurableVaultPath?: string
  ) {
    const codexHome = process.env["CODEX_HOME"]?.trim()
      ? process.env["CODEX_HOME"].replace(/^['"]|['"]$/g, "")
      : path.join(os.homedir(), ".codex");
    const explicitLegacyVaultPath =
      typeof legacyDurableVaultPath === "string" && legacyDurableVaultPath.trim() ? legacyDurableVaultPath : undefined;
    this.legacyDurableVaultPath =
      explicitLegacyVaultPath ??
      (context.extensionUri ? path.join(codexHome, "codex-manager", LEGACY_DURABLE_VAULT_FILE) : undefined);
    this.durableAccountsDirectory = explicitLegacyVaultPath
      ? path.join(path.dirname(explicitLegacyVaultPath), DURABLE_ACCOUNTS_DIRECTORY)
      : context.extensionUri
        ? path.join(getCodexManagerStorageRoot(), DURABLE_ACCOUNTS_DIRECTORY)
        : undefined;
  }

  async start(): Promise<void> {
    this.currentClaimTimer = setInterval(() => {
      // A scheduled retry owns the next attempt, including its failure report.
      if (!this.currentClaimTask) this.queueCurrentAccountReconciliation(0);
    }, 30_000);
    this.currentClaimTimer.unref?.();
    this.context.globalState.setKeysForSync(this.isEnabled() ? [SYNC_KEY] : []);
    this.context.subscriptions.push(this);
    this.configurationSubscription = onDidChangeConfiguration((event) => {
      const claimSyncChanged = event.affectsConfiguration("codexManager.encryptedSyncEnabled");
      const fullAccountSyncChanged = event.affectsConfiguration("codexManager.fullCrossPcAccountSyncEnabled");
      if (event.affectsConfiguration("codexManager.encryptedSyncVsCodeHeartbeatMinutes")) {
        this.backgroundSyncRetryDelayMs = this.getVaultSyncDebounceDelayMs();
        if (this.backgroundSyncTimer) clearTimeout(this.backgroundSyncTimer);
        this.backgroundSyncTimer = undefined;
        if (this.pendingVaultMutationReasons.size) this.queueBackgroundSync(this.getVaultSyncDebounceDelayMs());
      }
      if (event.affectsConfiguration("codexManager.encryptedSyncClaimAllAccountsEnabled")) {
        this.onVaultMutation("sync-configured");
        const rebuild = async () => {
          if (!this.isEnabled()) return;
          if (this.isCurrentAccountOnly()) { this.queueCurrentAccountReconciliation(); return; }
          for (const account of await this.repo.listAccounts()) {
            if (!this.findForeignEnablement(account.id, true)) await this.completeAccountEnablement(account.id, account.enabled !== false);
          }
        };
        void rebuild().catch((error) => {
          const message = `Account claim mode could not be confirmed. ${error instanceof Error ? error.message : String(error)}`;
          publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
          void vscode.window.showWarningMessage(message);
        });
      }
      if (!claimSyncChanged && !fullAccountSyncChanged) return;

      if (fullAccountSyncChanged) {
        // Rebuild and republish the vault whenever the credential-sharing gate
        // changes. Turning it off strips sessions/tokens from the next payload;
        // turning it on restores the existing encrypted account-sync path.
        this.onVaultMutation("sync-configured");
      }

      if (!claimSyncChanged) return;
      this.context.globalState.setKeysForSync(this.isEnabled() ? [SYNC_KEY] : []);
      if (!this.isEnabled()) {
        this.clearVisibleEnablement();
        this.preparedCurrentClaims.clear();
        this.backgroundSyncAbort?.abort(new Error('Sync and Claim turned off.'));
        void this.reconcileCurrentAccountClaim().catch(error => {
          const message=`Sync and Claim is off. A previous shared claim could not be released yet; cleanup will retry. ${error instanceof Error ? error.message : String(error)}`;
          publishDashboardRealtime({type:'dashboard:notice',level:'warning',message});
        });
        this.stopDownloadedVaultPolling();
        if (this.startupVaultMergeTimer) {
          clearTimeout(this.startupVaultMergeTimer);
          this.startupVaultMergeTimer = undefined;
        }
        if (this.backgroundSyncTimer) {
          clearTimeout(this.backgroundSyncTimer);
          this.backgroundSyncTimer = undefined;
        }
        return;
      }
      void this.getDeviceId().then(deviceId => { if(this.isEnabled()) this.updateVisibleEnablement(this.readLocalEnablement(),deviceId); }).catch(error => console.warn("[codexManager] claim view refresh delayed",error));
      this.startDownloadedVaultPolling();
      if (this.isCurrentAccountOnly()) this.queueCurrentAccountReconciliation();
      if (this.pendingVaultMutationReasons.size > 0) {
        this.queueBackgroundSync(this.getVaultSyncDebounceDelayMs());
      } else if (this.context.globalState.get<string>(SYNC_KEY)) {
        this.queueStartupVaultMerge(1_000);
      }
    });
    encryptedSyncRegistryOverrideEnabled = this.context.globalState.get<boolean>(REGISTRY_OVERRIDE_KEY, false);
    const persistedPending = this.context.globalState.get<unknown>(LOCAL_ENABLEMENT_PENDING_KEY, []);
    pendingEnablementAccountIds = new Set(
      Array.isArray(persistedPending) ? persistedPending.filter((id): id is string => typeof id === "string") : []
    );
    const persistedDirty = this.context.globalState.get<unknown>(LOCAL_VAULT_DIRTY_KEY, []);
    if (Array.isArray(persistedDirty)) {
      for (const reason of persistedDirty) {
        if (typeof reason === "string" && reason.trim()) this.pendingVaultMutationReasons.add(reason);
      }
    }
    const deviceId = await this.getDeviceId();
    this.updateVisibleEnablement(this.readLocalEnablement(), deviceId);
    this.stopClaimStorageSubscription = getSqliteStateStore()?.subscribe(["state"], () => {
      if (this.disposed) return;
      const entries = this.readLocalEnablement();
      if (visibleEnablementFingerprint(entries, deviceId) === visibleEnablementFingerprint(visibleAccountEnablement, visibleEnablementDeviceId)) return;
      if (!this.localEnablementWrites) this.mutationVersion++;
      this.realtimeVaultCache = undefined;
      this.updateVisibleEnablement(entries, deviceId);
    });
    // Keep the dashboard's password action in sync with Secret Storage from
    // the first render. Without this, an enabled sync setting with a missing
    // secret looked configured and a dashboard Sync click fell through to the
    // extension-host password prompt.
    const storedPassphrase = await this.context.secrets.get(PASSPHRASE_KEY);
    encryptedSyncNeedsConfiguration = !storedPassphrase;
    if (storedPassphrase) {
      try {
        const restored = await this.restoreDurableVaults(storedPassphrase);
        recordPersistentEvent(restored.failedFiles.length ? "warning" : "info", "startup", "Durable account vault recovery completed", {
          restoredCount: restored.restoredCount,
          unreadableVaultCount: restored.failedFiles.length,
          unreadableFilesKept: true
        }, restored.firstFailure);
        this.queueDurableVaultSave();
      } catch (error) {
        recordPersistentEvent("warning", "startup", "Durable account vault recovery could not complete; saved files were kept", undefined, error);
      }
    }
    const remoteVault = this.context.globalState.get<string>(SYNC_KEY);
    // The initial value is handled by the delayed local-only startup merge.
    // Polling is reserved for values that arrive after activation.
    this.lastHandledDownloadedVaultRaw = remoteVault;
    // Sync defaults to enabled. Never override an explicit off choice,
    // even when a previously downloaded vault is still stored locally.
    if (this.isEnabled()) {
      this.startDownloadedVaultPolling();
      if (this.pendingVaultMutationReasons.size > 0) {
        // Durable local mutations retain their normal five-minute batching and
        // are the only reason startup may later request a VS Code Settings Sync.
        this.queueBackgroundSync(this.backgroundSyncRetryDelayMs);
      } else if (remoteVault) {
        // Merge only the vault VS Code has already downloaded, after the host
        // has settled. This never invokes the VS Code Settings Sync command
        // and therefore cannot hold extension activation behind network work.
        this.queueStartupVaultMerge();
      }
    }
    if (this.isCurrentAccountOnly() || !this.isEnabled()) {
      void this.reconcileCurrentAccountClaim().catch((error) =>
        recordPersistentEvent("warning", "startup", "Current account claim could not be reconciled", undefined, error)
      );
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.durableVaultRetryTimer) clearTimeout(this.durableVaultRetryTimer);
    this.durableVaultRetryTimer = undefined;
    this.backgroundSyncAbort?.abort(new Error("Sync stopped."));
    this.stopClaimStorageSubscription?.();
    this.stopClaimStorageSubscription = undefined;
    this.cancelCurrentClaim?.();
    if (this.currentClaimTimer) clearInterval(this.currentClaimTimer);
    this.currentClaimTimer = undefined;
    if (this.currentClaimRetryTimer) clearTimeout(this.currentClaimRetryTimer);
    this.currentClaimRetryTimer = undefined;
    this.pendingDeletionAccountIds.clear();
    if (this.backgroundSyncTimer) {
      clearTimeout(this.backgroundSyncTimer);
      this.backgroundSyncTimer = undefined;
    }
    if (this.startupVaultMergeTimer) {
      clearTimeout(this.startupVaultMergeTimer);
      this.startupVaultMergeTimer = undefined;
    }
    this.stopDownloadedVaultPolling();
    this.configurationSubscription?.dispose();
    this.configurationSubscription = undefined;
    this.pendingVaultMutationReasons.clear();
    this.clearVisibleEnablement();
    this.realtimeSyncPublisher = undefined;
  }

  private getVaultSyncDebounceDelayMs(): number {
    return getSyncHeartbeatMinutes() * 60_000;
  }

  /** Queue pending local mutations without surfacing background lock contention. */
  queueBackgroundSync(delayMs = 1_000): void {
    if (this.disposed || this.backgroundSyncTimer) return;
    this.backgroundSyncTimer = setTimeout(() => {
      this.backgroundSyncTimer = undefined;
      void this.syncNow(false, false, false)
        .then((synced) => {
          if (synced || this.pendingVaultMutationReasons.size === 0) {
            this.backgroundSyncRetryDelayMs = this.getVaultSyncDebounceDelayMs();
            return;
          }
          this.backgroundSyncRetryDelayMs = Math.min(
            Math.max(this.backgroundSyncRetryDelayMs * 2, this.getVaultSyncDebounceDelayMs()),
            Math.max(VAULT_SYNC_MAX_RETRY_DELAY_MS, this.getVaultSyncDebounceDelayMs())
          );
          this.queueBackgroundSync(this.backgroundSyncRetryDelayMs);
        })
        .catch((error: unknown) => {
          if (error instanceof CrossWindowOperationBusyError) {
            this.queueBackgroundSync(Math.min(Math.max(delayMs * 2, 1_000), 10_000));
            return;
          }
          console.warn("[codexManager] queued encrypted sync failed:", error);
          if (this.pendingVaultMutationReasons.size > 0) {
            this.backgroundSyncRetryDelayMs = Math.min(
              Math.max(this.backgroundSyncRetryDelayMs * 2, this.getVaultSyncDebounceDelayMs()),
              Math.max(VAULT_SYNC_MAX_RETRY_DELAY_MS, this.getVaultSyncDebounceDelayMs())
            );
            this.queueBackgroundSync(this.backgroundSyncRetryDelayMs);
          }
        });
    }, delayMs);
    this.backgroundSyncTimer.unref?.();
  }

  onAccountsMutated(change: { addedAccountIds: string[]; removedAccountIds: string[] }): void {
    if (this.disposed || this.applyingRemote || (!change.addedAccountIds.length && !change.removedAccountIds.length)) {
      return;
    }
    this.queueDurableVaultSave({
      upsertAccountIds: change.addedAccountIds,
      removedAccountIds: change.removedAccountIds
    });
    for (const accountId of change.addedAccountIds) this.pendingDeletionAccountIds.delete(accountId);
    for (const accountId of change.removedAccountIds) this.pendingDeletionAccountIds.add(accountId);
    this.mutationVersion += 1;
    this.mutationChain = this.mutationChain
      .catch(() => undefined)
      .then(async () => {
        const deviceId = await this.getDeviceId();
        const deviceName = resolveDeviceName();
        const current = this.readLocalDeletions();
        const byAccountId = new Map(current.map((entry) => [entry.accountId, entry]));
        for (const accountId of change.addedAccountIds) byAccountId.delete(accountId);
        const deletedAt = Date.now();
        for (const accountId of change.removedAccountIds) {
          byAccountId.set(accountId, { accountId, deletedAt, deviceId });
        }
        await this.context.globalState.update(
          LOCAL_DELETIONS_KEY,
          canonicalizeSyncAccountDeletions([...byAccountId.values()])
        );
        const enablement = new Map(this.readLocalEnablement().map((entry) => [entry.accountId, entry]));
        const updatedAt = Date.now();
        for (const accountId of change.addedAccountIds) {
          if (!this.isEnabled() || this.isCurrentAccountOnly()) continue;
          const currentEntry = enablement.get(accountId);
          if (currentEntry?.enabled && currentEntry.deviceId !== deviceId) continue;
          enablement.set(
            accountId,
            createSyncAccountEnablement({
              accountId,
              deviceId,
              deviceName,
              enabled: true,
              revision: (currentEntry?.revision ?? 0) + 1,
              now: updatedAt
            })
          );
        }
        for (const accountId of change.removedAccountIds) {
          const currentEntry = enablement.get(accountId);
          if (!this.isEnabled() || this.isCurrentAccountOnly() || currentEntry?.currentOnly) continue;
          if (currentEntry?.enabled && currentEntry.deviceId !== deviceId) continue;
          enablement.set(
            accountId,
            createSyncAccountEnablement({
              accountId,
              deviceId,
              deviceName,
              enabled: false,
              revision: (currentEntry?.revision ?? 0) + 1,
              now: updatedAt
            })
          );
        }
        await this.storeLocalEnablement([...enablement.values()], deviceId);
        this.queueCurrentAccountReconciliation();
        if (this.isEnabled() && !this.isCurrentAccountOnly()) await this.markEnablementPending([...change.addedAccountIds, ...change.removedAccountIds]);
        if (this.isFullAccountSyncEnabled() || !this.isCurrentAccountOnly()) {
          if (change.addedAccountIds.length > 0) this.markVaultDirty("account-added", this.getVaultSyncDebounceDelayMs());
          if (change.removedAccountIds.length > 0) this.markVaultDirty("account-removed", this.getVaultSyncDebounceDelayMs());
        }
      })
      .catch((error) => {
        console.warn("[codexManager] could not record encrypted-sync mutation:", error);
        void vscode.window.showWarningMessage(
          "The account change was saved locally, but its cross-PC claim could not be updated. Run Sync Cross-PC Claims Now to retry."
        );
      });
  }

  private queueStartupVaultMerge(delayMs = STARTUP_VAULT_MERGE_DELAY_MS): void {
    if (this.disposed || this.startupVaultMergeTimer) return;
    this.startupVaultMergeTimer = setTimeout(() => {
      this.startupVaultMergeTimer = undefined;
      void this.syncNow(false, false, false).catch((error: unknown) => {
        if (!(error instanceof CrossWindowOperationBusyError)) {
          recordPersistentEvent("warning", "startup", "Deferred downloaded-vault merge failed", undefined, error);
        }
      });
    }, delayMs);
    this.startupVaultMergeTimer.unref?.();
  }

  private startDownloadedVaultPolling(): void {
    if (this.disposed || this.downloadedVaultPollTimer) return;
    this.downloadedVaultPollTimer = setInterval(() => {
      if (this.disposed || !this.isEnabled() || encryptedSyncNeedsConfiguration || this.currentSyncTask) return;
      const downloaded = this.context.globalState.get<string>(SYNC_KEY);
      if (!downloaded || downloaded === this.lastHandledDownloadedVaultRaw) return;
      // VS Code already downloaded this value. Merge it locally without
      // triggering another network pass and bouncing writes between PCs.
      void this.syncNow(false, false, false).catch((error: unknown) => {
        if (!(error instanceof CrossWindowOperationBusyError)) {
          console.warn("[codexManager] downloaded encrypted vault merge failed:", error);
        }
      });
    }, DOWNLOADED_VAULT_POLL_INTERVAL_MS);
    this.downloadedVaultPollTimer.unref?.();
  }

  private stopDownloadedVaultPolling(): void {
    if (!this.downloadedVaultPollTimer) return;
    clearInterval(this.downloadedVaultPollTimer);
    this.downloadedVaultPollTimer = undefined;
  }

  /** Mark a durable vault mutation without coupling frequent realtime updates to VS Code Settings Sync. */
  onVaultMutation(reason: EncryptedSyncMutationReason, accountIds?: readonly string[]): void {
    if (this.disposed || this.applyingRemote || !reason.trim()) return;
    this.queueDurableVaultSave(accountIds?.length ? { upsertAccountIds: accountIds } : undefined);
    if (
      !this.isFullAccountSyncEnabled() &&
      (reason === "credentials-changed" || reason === "token-refresh-setting-changed")
    )
      return;
    this.mutationVersion += 1;
    this.realtimeVaultCache = undefined;
    this.markVaultDirty(reason, this.getVaultSyncDebounceDelayMs());
  }

  private markVaultDirty(reason: string, delayMs: number): void {
    this.pendingVaultMutationReasons.add(reason);
    const snapshot = [...this.pendingVaultMutationReasons].sort();
    this.vaultDirtyPersistence = this.vaultDirtyPersistence
      .catch(() => undefined)
      .then(() => this.context.globalState.update(LOCAL_VAULT_DIRTY_KEY, snapshot));
    void this.vaultDirtyPersistence.catch((error) =>
      console.warn("[codexManager] could not persist encrypted-sync pending state:", error)
    );
    if (this.isEnabled()) this.queueBackgroundSync(delayMs);
    this.onStateChanged?.();
  }

  shutdown(): void {
    if (this.disposed) {
      return;
    }
    this.dispose();
  }

  setOnStateChanged(callback: () => void): void {
    this.onStateChanged = callback;
  }

  /** Let authenticated peer WebSockets carry sync when VS Code Settings Sync is signed out. */
  setRealtimeSyncPublisher(publisher: (() => Promise<boolean>) | undefined): void {
    this.realtimeSyncPublisher = publisher;
  }

  /** Presence is authoritative only while a peer heartbeat transport is healthy. */
  setOnlineDeviceIds(deviceIds: readonly string[] | undefined): void {
    const next = deviceIds ? new Set(deviceIds.filter((deviceId) => deviceId.trim().length > 0)) : undefined;
    const before = visibleOnlineDeviceIds ? [...visibleOnlineDeviceIds].sort().join("\n") : "unknown";
    const after = next ? [...next].sort().join("\n") : "unknown";
    visibleOnlineDeviceIds = next;
    if (before !== after) this.onStateChanged?.();
  }

  getRealtimeEnablementRegistry(): SyncAccountEnablement[] {
    const entries=this.readLocalEnablement();
    return this.isEnabled() ? entries : entries.filter(entry=>!entry.enabled && entry.deviceId===this.localDeviceId);
  }

  getPresenceDeviceId(): Promise<string> {
    return this.getDeviceId();
  }

  async hasDashboardPassphrase(): Promise<boolean> {
    return Boolean(await this.context.secrets.get(PASSPHRASE_KEY));
  }

  async verifyDashboardPassphrase(candidate: string): Promise<boolean> {
    const stored = await this.context.secrets.get(PASSPHRASE_KEY);
    if (!stored) return false;
    const expected = Buffer.from(stored, "utf8");
    const actual = Buffer.from(candidate, "utf8");
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  async getDashboardPassphraseFingerprint(): Promise<string | undefined> {
    const stored = await this.context.secrets.get(PASSPHRASE_KEY);
    return stored ? crypto.createHash("sha256").update(stored, "utf8").digest("base64url") : undefined;
  }

  async signRealtimePeerPayload(payload: string): Promise<string | undefined> {
    if (!this.canAuthenticatePeers()) return undefined;
    const passphrase = await this.context.secrets.get(PASSPHRASE_KEY);
    if (!passphrase) return undefined;
    return crypto
      .createHmac("sha256", crypto.createHash("sha256").update(`peer-presence-v1:${passphrase}`, "utf8").digest())
      .update(payload, "utf8")
      .digest("base64url");
  }

  /**
   * Returns the opaque HMAC key used by the optional detached relay. The
   * relay never receives the sync passphrase itself; callers should persist
   * this value with user-only file permissions.
   */
  async getRealtimeRelayKey(): Promise<string | undefined> {
    if (!this.canAuthenticatePeers()) return undefined;
    const passphrase = await this.context.secrets.get(PASSPHRASE_KEY);
    if (!passphrase) return undefined;
    return crypto.createHash("sha256").update(`peer-presence-v1:${passphrase}`, "utf8").digest("base64url");
  }

  /** Build one encrypted vault snapshot for the authenticated peer channel. */
  async getRealtimeEncryptedVault(): Promise<string | undefined> {
    if (!this.isEnabled()) return undefined;
    if (this.realtimeVaultCache?.mutationVersion === this.mutationVersion) {
      return this.realtimeVaultCache.encrypted;
    }
    const passphrase = await this.context.secrets.get(PASSPHRASE_KEY);
    if (!passphrase) return undefined;
    await this.mutationChain.catch(() => undefined);
    const payload = await this.buildLocalPayload();
    const encrypted = await encryptSyncPayload(payload, passphrase);
    this.realtimeVaultCache = { mutationVersion: this.mutationVersion, encrypted };
    return encrypted;
  }

  /** Accept a peer's encrypted snapshot and merge it through the normal path. */
  applyRealtimeEncryptedVault(raw: string): Promise<boolean> {
    const task = this.realtimeVaultMutations.catch(() => false).then(() => this.applyRealtimeEncryptedVaultCore(raw));
    this.realtimeVaultMutations = task;
    return task;
  }

  private async applyRealtimeEncryptedVaultCore(raw: string, conflictAttempt = 0): Promise<boolean> {
    if (!this.isEnabled() || !raw || raw.length > MAX_ENVELOPE_BYTES) return false;
    const passphrase = await this.context.secrets.get(PASSPHRASE_KEY);
    if (!passphrase) return false;
    try {
      const peer = await decryptSyncPayload(raw, passphrase);
      const current = this.context.globalState.get<string>(SYNC_KEY);
      const fullAccountSync = this.isFullAccountSyncEnabled();
      const peerEnablement = peer.enablementRegistry ?? peer.assignments ?? [];
      let candidate = await this.createPayload(
        fullAccountSync ? peer.accounts : [],
        fullAccountSync ? (peer.deletions ?? []) : [],
        peerEnablement
      );
      let downloaded: SyncPayload | undefined;
      if (current && current !== raw) {
        // Never choose an entire vault by wall-clock timestamp. PC clocks can
        // differ, and replacing a not-yet-applied Settings Sync vault would
        // lose accounts. Merge both authenticated snapshots first.
        downloaded = await this.readRemotePayload(current, passphrase);
        const deletions = fullAccountSync
          ? mergeSyncAccountDeletions(downloaded.deletions ?? [], peer.deletions ?? [])
          : [];
        const accounts = fullAccountSync ? mergeSyncAccounts(downloaded.accounts, peer.accounts, deletions) : [];
        const enablement = mergeSyncAccountEnablement(
          downloaded.enablementRegistry ?? downloaded.assignments ?? [],
          peerEnablement
        );
        candidate = await this.createPayload(accounts, deletions, enablement);
      }
      downloaded ??= current === raw ? peer : undefined;
      const changed = !downloaded || syncPayloadFingerprint(downloaded) !== syncPayloadFingerprint(candidate);
      const candidateRaw = changed ? await encryptSyncPayload(candidate, passphrase) : current;
      if (!this.isEnabled()) return false;
      if (this.context.globalState.get<string>(SYNC_KEY) !== current) {
        return conflictAttempt < MAX_VAULT_CONFLICT_RETRIES
          ? this.applyRealtimeEncryptedVaultCore(raw, conflictAttempt + 1)
          : false;
      }
      // Random encryption salts are not changes. Repeated or echoed snapshots
      // must not write the synchronized key or invalidate the outbound cache.
      if (changed) {
        await this.context.globalState.update(SYNC_KEY, candidateRaw);
        this.lastRemoteRaw = undefined;
        this.lastRemotePayload = undefined;
        this.lastRemotePassphraseHash = undefined;
        this.realtimeVaultCache = undefined;
      }
      // A peer acknowledgment must not wait on our own outbound acknowledgment.
      const merged = this.awaitingRealtimeConfirmation
        ? await this.performSyncNow(false, false, false)
        : await this.syncNow(false, false, false);
      return merged;
    } catch (error) {
      if (!isVaultAuthenticationError(error)) {
        console.warn("[codexManager] real-time encrypted vault rejected:", error);
      }
      return false;
    }
  }

  async verifyRealtimePeerPayload(payload: string, signature: string): Promise<boolean> {
    const expected = await this.signRealtimePeerPayload(payload);
    if (!expected) return false;
    const providedBytes = Buffer.from(signature, "utf8");
    const expectedBytes = Buffer.from(expected, "utf8");
    return providedBytes.length === expectedBytes.length && crypto.timingSafeEqual(providedBytes, expectedBytes);
  }

  /** Merge peer state immediately; VS Code Settings Sync remains the durable delayed transport. */
  async applyRealtimeEnablementRegistry(entries: readonly SyncAccountEnablement[]): Promise<void> {
    if (!this.isEnabled()) return;
    const task = this.mutationChain.catch(() => undefined).then(async () => {
      if (!this.isEnabled()) return;
      const merged = mergeSyncAccountEnablement(this.readLocalEnablement(), entries);
      if (syncEnablementFingerprint(merged) === syncEnablementFingerprint(this.readLocalEnablement())) return;
      this.mutationVersion++;
      this.realtimeVaultCache = undefined;
      const deviceId=await this.getDeviceId();
      if (!this.isEnabled()) return;
      await this.storeLocalEnablement(merged,deviceId);
      if (!this.isEnabled()) return;
      this.applyingRemote = true;
      try { await this.applyMergedEnablement(merged); }
      finally { this.applyingRemote = false; }
    });
    this.mutationChain = task;
    await task;
  }

  /**
   * Heartbeat loss must not rewrite a user's explicit local enablement choice.
   * Eligibility and ownership checks gate automated work separately.
   */
  async fenceLocalAccountsAfterPresenceLoss(): Promise<string[]> {
    await Promise.resolve();
    return [];
  }

  canRefreshAccount(accountId: string): boolean {
    return encryptedSyncRegistryOverrideEnabled || !this.findForeignEnablement(accountId);
  }

  /** Rescue makes foreign claims warning-only for enabled local accounts. */
  canAutomateAccount(accountId: string): boolean {
    return encryptedSyncRegistryOverrideEnabled || !this.findForeignEnablement(accountId, true);
  }

  async canAutomateAccountAfterVaultRefresh(accountId: string): Promise<boolean> {
    await waitWithin(this.mutationChain.catch(() => undefined), 500, "Account storage is still committing. Retry after the pending write finishes.");
    await this.refreshEnablementFromDownloadedVault();
    return this.canAutomateAccount(accountId);
  }

  /** Return whether a synchronized deletion is still pending. */
  isAccountDeletionPending(accountId: string): boolean {
    return (
      this.pendingDeletionAccountIds.has(accountId) ||
      this.readLocalDeletions().some((entry) => entry.accountId === accountId)
    );
  }

  async prepareAccountSwitch(accountId: string): Promise<void> {
    if (!this.isEnabled()) return;
    if (encryptedSyncRegistryOverrideEnabled) return;
    if (this.isCurrentAccountOnly()) {
      this.updateVisibleEnablement(this.readLocalEnablement(), await waitWithin(this.getDeviceId(), 500, "Device identity storage is still busy."));
      const foreign = this.findForeignEnablement(accountId, true);
      if (foreign) throw new Error(`This account is running on ${foreign.deviceName}. Switch that PC to another account first.`);
      this.preparedCurrentClaims.add(accountId);
      return;
    }
    await waitWithin(this.mutationChain, 500, "Account storage is still committing. Retry after the pending write finishes.");
    await this.refreshEnablementFromDownloadedVault();
    const enabledElsewhere = this.findForeignEnablement(accountId, true);
    if (enabledElsewhere) {
      throw new Error(
        `This account is enabled on ${enabledElsewhere.deviceName}. Disable it there and run Sync Now first.`
      );
    }
  }

  completeAccountSwitch(accountId: string): Promise<void> {
    this.preparedCurrentClaims.delete(accountId);
    if (!this.isCurrentAccountOnly()) return Promise.resolve();
    // Remote ownership never holds local auth changes or their completion open.
    this.queueCurrentAccountReconciliation();
    return Promise.resolve();
  }

  cancelAccountSwitch(accountId: string): Promise<void> {
    this.preparedCurrentClaims.delete(accountId);
    return Promise.resolve();
  }

  async prepareAccountEnablement(accountId: string, enabled: boolean): Promise<void> {
    if (!this.isEnabled()) return;
    if (this.isCurrentAccountOnly()) return;
    if (encryptedSyncRegistryOverrideEnabled) return;
    await waitWithin(this.mutationChain.catch(() => undefined), 500, "Account storage is still committing. Retry after the pending write finishes.");
    await this.refreshEnablementFromDownloadedVault();
    const current = this.findForeignEnablement(accountId, true);
    if (enabled && current) {
      throw new Error(
        `This account is enabled on ${current.deviceName}. Wait for it to go offline or disable it there first.`
      );
    }
  }

  async completeAccountEnablement(accountId: string, enabled: boolean): Promise<void> {
    if (!this.isEnabled()) return;
    if (this.isCurrentAccountOnly()) { this.queueCurrentAccountReconciliation(); return; }
    if (encryptedSyncRegistryOverrideEnabled) {
      void vscode.window.showWarningMessage(
        "The account changed locally under rescue override; the shared enable/disable registry was not changed."
      );
      return;
    }
    await this.mutationChain.catch(() => undefined);
    if (!this.isEnabled()) return;
    const owned = this.readLocalEnablement().find(entry => entry.accountId === accountId && entry.deviceId === visibleEnablementDeviceId);
    if (owned?.currentOnly) {
      this.queueCurrentAccountReconciliation();
      return;
    }
    this.mutationVersion += 1;
    this.mutationChain = this.mutationChain
      .catch(() => undefined)
      .then(async () => {
        const deviceId = await this.getDeviceId();
        if (!this.isEnabled()) return;
        const enablement = new Map(this.readLocalEnablement().map((entry) => [entry.accountId, entry]));
        const current = enablement.get(accountId);
        if (current?.enabled && current.deviceId !== deviceId && (current.currentOnly || current.lastSyncedAt === undefined || isSyncAccountEnablementActive(current))) {
          if (!enabled) return;
          throw new Error(`This account is enabled locally but could not be claimed because ${current.deviceName} owns it. Disable it there and sync before retrying.`);
        }
        enablement.set(
          accountId,
          createSyncAccountEnablement({
            accountId,
            deviceId,
            deviceName: resolveDeviceName(),
            enabled,
            revision: (current?.revision ?? 0) + 1,
            now: Date.now()
          })
        );
        await this.storeLocalEnablement([...enablement.values()], deviceId);
        await this.markEnablementPending([accountId]);
      });
    await this.mutationChain;
    this.markVaultDirty("enablement-changed", this.getVaultSyncDebounceDelayMs());
  }

  async setRegistryOverrideEnabled(enabled: boolean, options?: { passphrase?: string }): Promise<boolean> {
    if (enabled === encryptedSyncRegistryOverrideEnabled) {
      void vscode.window.showInformationMessage(
        enabled ? "Rescue override is already enabled on this PC." : "Rescue override is already off."
      );
      return true;
    }
    if (enabled) {
      if (!this.isEnabled()) {
        void vscode.window.showErrorMessage("Enable encrypted VS Code sync before using rescue override.");
        return false;
      }
      const stored = await this.context.secrets.get(PASSPHRASE_KEY);
      if (!stored) {
        void vscode.window.showErrorMessage("Set the shared password before enabling rescue override.");
        return false;
      }
      const entered = options?.passphrase;
      if (!entered) {
        void vscode.window.showWarningMessage(
          "Open the Codex Manager dashboard and enter the shared password there to enable rescue override."
        );
        return false;
      }
      const raw = this.context.globalState.get<string>(SYNC_KEY);
      let valid = false;
      try {
        if (raw) {
          await decryptSyncPayload(raw, entered);
          valid = true;
        } else {
          const expectedHash = crypto.createHash("sha256").update(stored, "utf8").digest();
          const enteredHash = crypto.createHash("sha256").update(entered, "utf8").digest();
          valid = crypto.timingSafeEqual(expectedHash, enteredHash);
        }
      } catch {
        valid = false;
      }
      if (!valid) {
        void vscode.window.showErrorMessage("Rescue override was not enabled because the password was incorrect.");
        return false;
      }
    } else {
      // Rescue permits local enablement to diverge from synchronized ownership.
      // Before turning it off, refresh and reapply the shared registry so the
      // dashboard cannot report that enforcement is restored while overrides
      // are still active locally.
      await waitWithin(this.mutationChain.catch(() => undefined), 500, "Account storage is still committing. Retry after the pending write finishes.");
      await this.refreshEnablementFromDownloadedVault();
      const sharedEnablement = this.readLocalEnablement();
      if (sharedEnablement.length > 0) {
        await this.applyMergedEnablement(sharedEnablement, true);
      }
    }
    await this.context.globalState.update(REGISTRY_OVERRIDE_KEY, enabled);
    encryptedSyncRegistryOverrideEnabled = enabled;
    this.onStateChanged?.();
    if (enabled) {
      void vscode.window.showWarningMessage(
        "Rescue override enabled on this PC. Foreign-PC claims are warning-only; automation resumed for enabled accounts and an immediate quota refresh started."
      );
      void vscode.commands
        .executeCommand("codexManager.refreshAllQuotas", {
          silent: true,
          forceRefresh: true,
          excludeCurrent: false,
          respectQuotaCheckGap: false
        })
        .then(undefined, (error) => {
          console.warn("[codexManager] immediate quota refresh after enabling rescue failed:", error);
          void vscode.window.showWarningMessage(
            `Rescue override is enabled, but the immediate quota refresh failed: ${error instanceof Error ? error.message : String(error)}. Scheduled refresh will retry automatically.`
          );
        });
    } else {
      void vscode.window.showInformationMessage(
        "Rescue override disabled. The synchronized enable/disable registry is enforced again."
      );
    }
    return true;
  }

  async configure(options?: {
    passphrase?: string;
    confirmation?: string;
    currentPassphrase?: string;
    deferSync?: boolean;
  }): Promise<boolean> {
    let rawRemote = this.context.globalState.get<string>(SYNC_KEY);
    const passphrase = options?.passphrase;
    if (!passphrase) {
      void vscode.window.showWarningMessage(
        "Open the Codex Manager dashboard and enter the shared password in the on-screen password form."
      );
      return false;
    }

    if (options.confirmation !== undefined && options.confirmation !== passphrase) {
      void vscode.window.showErrorMessage("The passwords did not match.");
      return false;
    }

    const storedPassphrase = await this.context.secrets.get(PASSPHRASE_KEY);
    const rotating = Boolean(storedPassphrase && storedPassphrase !== passphrase);
    if (rotating && options.currentPassphrase !== storedPassphrase) {
      void vscode.window.showErrorMessage("The current password is incorrect.");
      return false;
    }

    let verifiedPayload: SyncPayload | undefined;
    if (rawRemote) {
      try {
        const downloadedPayload = await decryptSyncPayload(rawRemote, rotating ? storedPassphrase! : passphrase);
        verifiedPayload = this.isFullAccountSyncEnabled()
          ? downloadedPayload
          : await this.createPayload(
              [],
              [],
              downloadedPayload.enablementRegistry ?? downloadedPayload.assignments ?? []
            );
        if (rotating) {
          const previousRaw = rawRemote;
          rawRemote = await encryptSyncPayload(verifiedPayload, passphrase);
          await this.context.globalState.update(SYNC_KEY, rawRemote);
          try {
            await this.context.secrets.store(PASSPHRASE_KEY, passphrase);
          } catch (error) {
            await this.context.globalState.update(SYNC_KEY, previousRaw);
            throw error;
          }
        }
        this.lastRemoteRaw = rawRemote;
        this.lastRemotePayload = verifiedPayload;
        this.lastRemotePassphraseHash = crypto.createHash("sha256").update(passphrase, "utf8").digest("base64");
      } catch {
        return false;
      }
    } else if (options.confirmation === undefined) {
      void vscode.window.showErrorMessage("Confirm the new password.");
      return false;
    }

    if (!rotating || !rawRemote) await this.context.secrets.store(PASSPHRASE_KEY, passphrase);
    if (storedPassphrase !== passphrase) {
      await this.context.secrets.delete(DASHBOARD_SESSION_SECRET_KEY);
    }
    encryptedSyncNeedsConfiguration = false;
    try {
      const restored = await this.restoreDurableVaults(rotating ? storedPassphrase! : passphrase);
      this.showDurableVaultRecoveryWarning(restored.failedFiles);
      await this.persistDurableVaults(passphrase);
    } catch (error) {
      console.warn("[codexManager] durable local account vault password update failed:", error);
      void vscode.window.showWarningMessage(
        `The shared password was saved, but durable account recovery did not complete: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    this.mutationVersion += 1;
    this.realtimeVaultCache = undefined;
    if (!this.isEnabled()) {
      this.onStateChanged?.();
      return true;
    }
    this.startDownloadedVaultPolling();
    this.markVaultDirty("sync-configured", this.getVaultSyncDebounceDelayMs());
    if (options?.deferSync) {
      this.queueBackgroundSync(this.getVaultSyncDebounceDelayMs());
      return true;
    }
    return this.syncing ? true : this.syncNow(true);
  }

  async syncNow(interactive = true, announceSuccess = interactive, syncSettings = interactive): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    if (this.startupVaultMergeTimer) {
      clearTimeout(this.startupVaultMergeTimer);
      this.startupVaultMergeTimer = undefined;
    }
    if (this.currentSyncTask) {
      const runningTask = this.currentSyncTask;
      const needsFollowup =
        (syncSettings && !this.currentSyncUsesSettingsSync) || (announceSuccess && !this.currentSyncAnnouncesSuccess) || Boolean(interactive && this.backgroundSyncAbort);
      if (interactive && this.backgroundSyncAbort) this.backgroundSyncAbort.abort(new Error("Background sync yielded to manual sync."));
      const result = interactive && this.backgroundSyncAbort
        ? await waitWithin(runningTask, 500, "A previous sync is finishing a storage commit. Retry when it completes.")
        : await runningTask;
      return needsFollowup && !this.disposed ? this.syncNow(interactive, announceSuccess, syncSettings) : result;
    }
    const controller = interactive ? undefined : new AbortController();
    this.backgroundSyncAbort = controller;
    const execute = async (signal?: AbortSignal): Promise<boolean> => {
      const abort = () => controller?.abort(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      try {
        return await this.performSyncNow(interactive, announceSuccess, syncSettings);
      } catch (error) {
        if (controller?.signal.aborted) return false;
        throw error;
      } finally {
        signal?.removeEventListener("abort", abort);
        await this.repo.flush?.();
      }
    };
    // Both explicit and background sync use the same shared lease. Explicit
    // contention is surfaced by the initiating UI; maintenance reuses recent work.
    const task = interactive
      ? runEncryptedSyncOperation("Cross-PC claim sync", execute)
      : runSharedMaintenance("accounts:encrypted-sync", "Cross-PC claim sync", 5000, execute).then((result) => result.ran ? result.value ?? false : this.pendingVaultMutationReasons.size === 0 && pendingEnablementAccountIds.size === 0);
    this.currentSyncTask = task;
    this.currentSyncAnnouncesSuccess = announceSuccess;
    this.currentSyncUsesSettingsSync = syncSettings;
    try {
      return await task;
    } finally {
      if (this.currentSyncTask === task) { this.currentSyncTask = undefined; this.backgroundSyncAbort = undefined; }
      if (this.currentSyncTask === undefined) {
        this.currentSyncAnnouncesSuccess = false;
        this.currentSyncUsesSettingsSync = false;
      }
    }
  }

  private async performSyncNow(
    interactive: boolean,
    announceSuccess: boolean,
    syncSettings: boolean,
    conflictAttempt = 0,
    skipInitialSettingsSync = false
  ): Promise<boolean> {
    if (!this.isEnabled()) {
      if (interactive) {
        void vscode.window.showWarningMessage("Enable Sync and Claim before syncing claims.");
      }
      return false;
    }

    // A globalState update only confirms a local write. Ask VS Code's own
    // Settings Sync service to run first so a signed-out or disabled machine
    // cannot be reported as successfully synchronized.
    if (syncSettings && !skipInitialSettingsSync && !(await this.ensureSettingsSyncReady(false))) {
      this.awaitingRealtimeConfirmation = true;
      let peerConfirmed = false;
      try { peerConfirmed = await this.realtimeSyncPublisher?.() ?? false; }
      finally { this.awaitingRealtimeConfirmation = false; }
      if (peerConfirmed) {
        // The product has an authenticated cross-PC transport, so sync is
        // available even though the optional Settings Sync transport is not.
        encryptedSyncNeedsSettingsSync = false;
        encryptedSyncSettingsFailure = undefined;
        encryptedSyncLastCompletedAt = Date.now();
        this.onStateChanged?.();
        if (announceSuccess)
          void vscode.window.showInformationMessage("Cross-PC claim sync completed through an authenticated peer.");
        return true;
      }
      if (interactive) {
        void vscode.window.showErrorMessage(
          encryptedSyncSettingsFailure ??
            "Cross-PC sync has no authenticated connection. In VS Code, open Accounts > Turn on Settings Sync; or check the shared address and password in Codex Manager > Settings > General."
        );
      }
      return false;
    }

    this.syncing = true;
    try {
      this.backgroundSyncAbort?.signal.throwIfAborted();
      const passphrase = await this.getOrPromptForPassphrase(interactive);
      if (!passphrase) {
        encryptedSyncNeedsConfiguration = true;
        return false;
      }
      await waitWithin(this.mutationChain.catch(() => undefined), 500, "Account storage is still committing. Retry after the pending write finishes.", this.backgroundSyncAbort?.signal);
      this.backgroundSyncAbort?.signal.throwIfAborted();
      const mutationVersion = this.mutationVersion;
      // Another VS Code window may have replaced the shared index since this
      // host last read it. Drop only the clean cache; pending local writes are
      // intentionally preserved by the repository.
      this.repo.invalidateCachedIndex?.();
      const local = await this.buildLocalPayload();
      const rawRemote = this.context.globalState.get<string>(SYNC_KEY);
      // Settings Sync may activate the extension before it has downloaded the
      // synchronized globalState value. Never replace that not-yet-arrived
      // vault with an empty local account list on a new PC.
      if (!rawRemote && local.accounts.length === 0 && (local.enablementRegistry?.length ?? 0) === 0 && this.localEnablementDefaults.size === 0) {
        encryptedSyncNeedsConfiguration = false;
        if (interactive) {
          void vscode.window.showWarningMessage(
            "No synchronized claim registry is available yet. Add an account on this PC or sync a PC that already has claims, then try again."
          );
          return false;
        }
        // This is inconclusive, not a successful sync. Keep durable work
        // queued so the next Settings Sync download can be merged.
        return false;
      }
      const remote = rawRemote ? await this.readRemotePayload(rawRemote, passphrase) : undefined;
      const remoteNeedsUpgrade = rawRemote ? parseCipherEnvelope(rawRemote).compression === undefined : false;
      const fullAccountSync = this.isFullAccountSyncEnabled();
      const candidateDeletions = fullAccountSync
        ? mergeSyncAccountDeletions(local.deletions ?? [], remote?.deletions ?? [])
        : [];
      const mergedAccounts = fullAccountSync
        ? mergeSyncAccounts(local.accounts, remote?.accounts ?? [], candidateDeletions)
        : [];
      const remoteEnablement = remote?.enablementRegistry ?? remote?.assignments ?? [];
      let mergedEnablement = mergeSyncAccountEnablement(local.enablementRegistry ?? [], remoteEnablement);
      const localDeviceId = await this.getDeviceId();
      const byAccount = new Map(mergedEnablement.map((entry) => [entry.accountId, entry]));
      const initializedAt = Date.now();
      if (fullAccountSync && !this.isCurrentAccountOnly()) {
        const localAccountIds = new Set(local.accounts.map(getSyncAccountId));
        for (const account of mergedAccounts) {
          const accountId = getSyncAccountId(account);
          if (byAccount.has(accountId)) continue;
          const isLocalAccount = localAccountIds.has(accountId);
          byAccount.set(
            accountId,
            createSyncAccountEnablement({
              accountId,
              deviceId: isLocalAccount ? localDeviceId : (remote?.deviceId ?? localDeviceId),
              deviceName: isLocalAccount
                ? resolveDeviceName()
                : remote
                  ? resolveLegacyRemoteDeviceName(remote, accountId)
                  : resolveDeviceName(),
              enabled: isLocalAccount ? this.localEnablementDefaults.get(accountId) !== false : false,
              revision: 1,
              now: initializedAt
            })
          );
        }
      } else if (!this.isCurrentAccountOnly()) {
        for (const [accountId, enabled] of this.localEnablementDefaults) {
          if (byAccount.has(accountId)) continue;
          byAccount.set(
            accountId,
            createSyncAccountEnablement({
              accountId,
              deviceId: localDeviceId,
              deviceName: resolveDeviceName(),
              enabled,
              revision: 1,
              now: initializedAt
            })
          );
        }
      }
      const activityAt = Date.now();
      const renewLocalActivity = syncSettings || this.pendingVaultMutationReasons.size > 0;
      mergedEnablement = canonicalizeSyncAccountEnablement(
        [...byAccount.values()].map((entry) =>
          renewLocalActivity &&
          entry.deviceId === localDeviceId &&
          entry.enabled &&
          (entry.lastSyncedAt === undefined || activityAt - entry.lastSyncedAt >= SYNC_ACTIVITY_RENEWAL_INTERVAL_MS)
            ? { ...entry, lastSyncedAt: activityAt }
            : entry
        )
      );
      const mergedAccountIdsAfterDeletion = new Set(mergedAccounts.map(getSyncAccountId));
      const mergedDeletions = candidateDeletions.filter(
        (deletion) => !mergedAccountIdsAfterDeletion.has(deletion.accountId)
      );
      const merged = await this.createPayload(mergedAccounts, mergedDeletions, mergedEnablement);

      // Settings Sync can download a newer vault while this merge is doing
      // crypto or repository work. Never apply or publish a candidate built
      // from an obsolete remote snapshot; retry from the latest ciphertext.
      if (this.context.globalState.get<string>(SYNC_KEY) !== rawRemote) {
        return this.retryAfterVaultConflict(interactive, announceSuccess, syncSettings, conflictAttempt);
      }

      if (mutationVersion !== this.mutationVersion) {
        if (interactive) {
          void vscode.window.showWarningMessage(
            "Account claims changed while sync was running. The update was queued; run Sync Cross-PC Claims Now again to confirm it completed."
          );
        }
        return false;
      }

      this.backgroundSyncAbort?.signal.throwIfAborted();
      await this.updateLocalStateIfChanged(LOCAL_DELETIONS_KEY, mergedDeletions);
      await this.storeLocalEnablement(mergedEnablement, await this.getDeviceId());

      this.applyingRemote = true;
      try {
        if (fullAccountSync && syncAccountsFingerprint(local.accounts) !== syncAccountsFingerprint(mergedAccounts)) {
          await this.applyMergedAccounts(local.accounts, mergedAccounts, mergedDeletions);
        }
        await this.applyMergedEnablement(mergedEnablement);
      } finally {
        this.applyingRemote = false;
      }
      if (this.context.globalState.get<string>(SYNC_KEY) !== rawRemote) {
        return this.retryAfterVaultConflict(interactive, announceSuccess, syncSettings, conflictAttempt);
      }
      let wroteSyncVault = false;
      if (
        !remote ||
        remoteNeedsUpgrade ||
        syncAccountsFingerprint(remote.accounts) !== syncAccountsFingerprint(mergedAccounts) ||
        // Clear old heartbeat leases once. Thereafter account activity cannot
        // create synchronized writes or consume the Settings Sync request budget.
        (remote.leases?.length ?? 0) > 0 ||
        syncEnablementFingerprint(remoteEnablement) !== syncEnablementFingerprint(mergedEnablement) ||
        syncDeletionsFingerprint(remote.deletions ?? []) !== syncDeletionsFingerprint(mergedDeletions)
      ) {
        const encrypted = await encryptSyncPayload(merged, passphrase);
        this.backgroundSyncAbort?.signal.throwIfAborted();
        await this.context.globalState.update(SYNC_KEY, encrypted);
        wroteSyncVault = true;
        this.lastRemoteRaw = encrypted;
        this.lastRemotePayload = merged;
        this.lastRemotePassphraseHash = crypto.createHash("sha256").update(passphrase, "utf8").digest("base64");
      }
      if (wroteSyncVault && syncSettings && !(await this.ensureSettingsSyncReady(interactive))) {
        return false;
      }
      const expectedVaultRaw = wroteSyncVault ? this.lastRemoteRaw : rawRemote;
      if (this.context.globalState.get<string>(SYNC_KEY) !== expectedVaultRaw) {
        return this.retryAfterVaultConflict(interactive, announceSuccess, syncSettings, conflictAttempt);
      }
      await this.vaultDirtyPersistence.catch(() => undefined);
      if (mutationVersion !== this.mutationVersion) {
        if (interactive) {
          void vscode.window.showWarningMessage(
            "Account claims changed while sync was finishing. The newer update remains queued; run Sync Cross-PC Claims Now again to confirm it completed."
          );
        }
        return false;
      }
      this.backgroundSyncAbort?.signal.throwIfAborted();
      await this.updateLocalStateIfChanged(LOCAL_ENABLEMENT_PENDING_KEY, []);
      pendingEnablementAccountIds = new Set();
      await this.updateLocalStateIfChanged(LOCAL_VAULT_DIRTY_KEY, []);
      this.pendingVaultMutationReasons.clear();
      if (syncPayloadFingerprint(local) !== syncPayloadFingerprint(merged)) this.realtimeVaultCache = undefined;
      if (this.backgroundSyncTimer) {
        clearTimeout(this.backgroundSyncTimer);
        this.backgroundSyncTimer = undefined;
      }
      encryptedSyncLastCompletedAt = Date.now();
      encryptedSyncLastSessionCount = fullAccountSync ? mergedAccounts.length : mergedEnablement.length;
      encryptedSyncLastEnabledSessionCount = mergedEnablement.filter((entry) => entry.enabled).length;
      this.lastHandledDownloadedVaultRaw = this.context.globalState.get<string>(SYNC_KEY);
      this.onStateChanged?.();
      if (announceSuccess) {
        void vscode.window.showInformationMessage(
          fullAccountSync
            ? `Full cross-PC account sync completed (${mergedAccounts.length} sessions).`
            : `Cross-PC claim sync completed (${mergedEnablement.length} accounts).`
        );
      }
      encryptedSyncNeedsConfiguration = false;
      return true;
    } catch (error) {
      console.error("[codexManager] encrypted sync failed:", error);
      if (isVaultAuthenticationError(error)) {
        encryptedSyncNeedsConfiguration = true;
        // Do not keep retrying a stale secret on every activation/background sync.
        // Clearing it makes the next interactive sync go through configure(), where
        // the user can re-enter the passphrase or explicitly replace the vault.
        try {
          await this.context.secrets.delete(PASSPHRASE_KEY);
        } catch (clearError) {
          console.warn("[codexManager] could not clear the cached encrypted-sync passphrase:", clearError);
        }
        this.lastRemoteRaw = undefined;
        this.lastRemotePayload = undefined;
        this.lastRemotePassphraseHash = undefined;
      }
      if (interactive) {
        const detail = isVaultAuthenticationError(error)
          ? "The saved password was rejected. Set the password again in General and use the same value on both PCs."
          : error instanceof Error
            ? error.message
            : String(error);
        void vscode.window.showErrorMessage(`Cross-PC claim sync failed: ${detail}`);
      }
      return false;
    } finally {
      this.syncing = false;
    }
  }

  private async retryAfterVaultConflict(
    interactive: boolean,
    announceSuccess: boolean,
    syncSettings: boolean,
    conflictAttempt: number
  ): Promise<boolean> {
    if (conflictAttempt >= MAX_VAULT_CONFLICT_RETRIES) {
      if (interactive) {
        void vscode.window.showWarningMessage(
          "The shared claim registry changed repeatedly while syncing. Your local changes remain queued; try Sync Cross-PC Claims Now again."
        );
      }
      if (this.pendingVaultMutationReasons.size > 0) this.queueBackgroundSync(1_000);
      return false;
    }
    return this.performSyncNow(interactive, announceSuccess, syncSettings, conflictAttempt + 1, true);
  }

  private async ensureSettingsSyncReady(showFailure = true): Promise<boolean> {
    if (vscode.env.appHost === "node") {
      encryptedSyncNeedsSettingsSync = false;
      encryptedSyncSettingsFailure = "Connect another PC with the same dashboard address and shared password, then retry sync.";
      return false;
    }
    if (this.settingsSyncSuspended) {
      encryptedSyncNeedsSettingsSync = true;
      encryptedSyncSettingsFailure = SETTINGS_SYNC_SUSPENDED_MESSAGE;
      if (showFailure) void vscode.window.showErrorMessage(SETTINGS_SYNC_SUSPENDED_MESSAGE);
      return false;
    }
    try {
      // The Authentication API is not an authoritative view of the account
      // used by Settings Sync. In particular, getAccounts() can be empty while
      // Settings Sync is active. Let the Settings Sync command report whether
      // the service can run instead of rejecting a healthy signed-in session.
      const pending = this.settingsSyncTask ??= Promise.resolve(vscode.commands.executeCommand("workbench.userDataSync.actions.syncNow"));
      void pending.finally(() => { if (this.settingsSyncTask === pending) this.settingsSyncTask = undefined; }).catch(() => undefined);
      await waitWithin(pending, 5_000, "VS Code Settings Sync did not confirm completion. Local changes remain queued; check Settings Sync and retry.", this.backgroundSyncAbort?.signal);
      encryptedSyncNeedsSettingsSync = false;
      encryptedSyncSettingsFailure = undefined;
      return true;
    } catch (error) {
      if (this.backgroundSyncAbort?.signal.aborted) throw error;
      encryptedSyncNeedsSettingsSync = true;
      const detail = error instanceof Error ? error.message : String(error);
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      this.settingsSyncSuspended = /LocalTooManyRequests|suspended|only 100 requests allowed in 5 minutes/i.test(
        `${code} ${detail}`
      );
      encryptedSyncSettingsFailure = this.settingsSyncSuspended
        ? SETTINGS_SYNC_SUSPENDED_MESSAGE
        : `VS Code Settings Sync could not complete. Check your connection and Settings Sync sign-in, then try again. (${detail})`;
      if (showFailure) {
        void vscode.window.showErrorMessage(encryptedSyncSettingsFailure);
      }
      return false;
    }
  }

  private canAuthenticatePeers(): boolean {
    return this.isEnabled() || this.isCrossPcEnabled();
  }

  /** Dashboard transport is independent from account syncing and claims. */
  isCrossPcEnabled(): boolean {
    const config = getCodexManagerConfiguration();
    return config.get<boolean>("webDashboardEnabled", false) && config.get<boolean>("webSocketServerEnabled", false);
  }

  private isEnabled(): boolean {
    return getCodexManagerConfiguration().get<boolean>("encryptedSyncEnabled", false);
  }

  private isFullAccountSyncEnabled(): boolean {
    return getCodexManagerConfiguration().get<boolean>("fullCrossPcAccountSyncEnabled", false);
  }

  private async getOrPromptForPassphrase(interactive: boolean): Promise<string | undefined> {
    const stored = await this.context.secrets.get(PASSPHRASE_KEY);
    if (stored) {
      return stored;
    }
    if (!interactive) {
      return undefined;
    }
    void vscode.window.showWarningMessage(
      "Open the Codex Manager dashboard and enter the shared password in the on-screen password form."
    );
    return undefined;
  }

  private async buildLocalPayload(): Promise<SyncPayload> {
    const records = await this.repo.listAccounts();
    this.localEnablementDefaults = new Map(this.isCurrentAccountOnly() ? [] : records.map((account) => [account.id, account.enabled !== false]));
    if (this.isFullAccountSyncEnabled()) {
      const shared = await this.repo.exportSharedAccounts(records.map((account) => account.id));
      return this.createPayload(shared.map(createSyncEntry), this.readLocalDeletions(), this.readLocalEnablement());
    }
    return this.createPayload([], [], this.readLocalEnablement());
  }

  private async createPayload(
    accounts: SyncAccountEntry[],
    deletions: SyncAccountDeletion[] = [],
    enablementRegistry: SyncAccountEnablement[] = []
  ): Promise<SyncPayload> {
    if (accounts.length > MAX_ACCOUNTS) {
      throw new Error(`The encrypted vault supports at most ${MAX_ACCOUNTS} sessions.`);
    }
    return {
      format: "codex-manager-encrypted-sync",
      version: 1,
      updatedAt: Date.now(),
      deviceId: await this.getDeviceId(),
      accounts: canonicalizeAccounts(accounts),
      deletions: canonicalizeSyncAccountDeletions(deletions),
      enablementRegistry: canonicalizeSyncAccountEnablement(enablementRegistry).slice(-MAX_ENABLEMENT_RECORDS)
    };
  }

  private readLocalDeletions(): SyncAccountDeletion[] {
    const stored = this.context.globalState.get<unknown>(LOCAL_DELETIONS_KEY);
    if (!Array.isArray(stored)) return [];
    return canonicalizeSyncAccountDeletions(stored.filter(isValidSyncAccountDeletion));
  }

  private readLocalEnablement(): SyncAccountEnablement[] {
    const stored = this.context.globalState.get<unknown>(LOCAL_ENABLEMENT_KEY);
    const legacy = this.context.globalState.get<unknown>(LEGACY_LOCAL_ASSIGNMENTS_KEY);
    const values: unknown[] = [];
    for (const value of [stored, legacy]) {
      if (Array.isArray(value)) {
        for (const item of value as unknown[]) values.push(item);
      }
    }
    return canonicalizeSyncAccountEnablement(values.filter(isValidSyncAccountEnablement));
  }

  private async storeLocalEnablement(entries: SyncAccountEnablement[], deviceId: string): Promise<void> {
    let canonical = canonicalizeSyncAccountEnablement(entries).slice(-MAX_ENABLEMENT_RECORDS);
    this.localEnablementWrites++;
    try {
      const storage = getSqliteMementoStorage(this.context.globalState);
      if (storage) storage.store.transaction(() => {
        canonical = mergeSyncAccountEnablement(this.readLocalEnablement(), canonical).slice(-MAX_ENABLEMENT_RECORDS);
        if (syncEnablementFingerprint(canonical) !== syncEnablementFingerprint(this.readLocalEnablement()))
          storage.store.set(storage.namespace, LOCAL_ENABLEMENT_KEY, canonical);
      });
      else await this.updateLocalStateIfChanged(LOCAL_ENABLEMENT_KEY, canonical);
      this.updateVisibleEnablement(canonical, deviceId);
    } finally { this.localEnablementWrites--; }
  }

  private async updateLocalStateIfChanged(key: string, value: unknown): Promise<void> {
    if (JSON.stringify(this.context.globalState.get(key)) !== JSON.stringify(value)) {
      await this.context.globalState.update(key, value);
    }
  }

  private queueDurableVaultSave(mutation?: DurableVaultMutation): void {
    if (!this.durableAccountsDirectory || this.disposed) return;
    this.durableVaultFullSave ||= mutation === undefined;
    for (const id of mutation?.upsertAccountIds ?? []) { this.durableVaultUpserts.add(id); this.durableVaultRemovals.delete(id); }
    for (const id of mutation?.removedAccountIds ?? []) { this.durableVaultRemovals.add(id); this.durableVaultUpserts.delete(id); }
    if (this.durableVaultFullSave || this.durableVaultUpserts.size + this.durableVaultRemovals.size > MAX_ACCOUNTS) {
      this.durableVaultFullSave = true;
      this.durableVaultUpserts.clear(); this.durableVaultRemovals.clear();
    }
    if (this.durableVaultSaveQueued) return;
    if (this.durableVaultRetryTimer) clearTimeout(this.durableVaultRetryTimer);
    this.durableVaultRetryTimer = undefined;
    this.durableVaultSaveQueued = true;
    this.durableVaultWriteChain = this.durableVaultWriteChain
      .catch(() => undefined)
      .then(async () => {
        try {
          while (this.durableVaultFullSave || this.durableVaultUpserts.size || this.durableVaultRemovals.size) {
            // Read secrets before taking the batch so simultaneous mutations share one save.
            const passphrase = await this.context.secrets.get(PASSPHRASE_KEY);
            const batch = this.durableVaultFullSave ? undefined : { upsertAccountIds: [...this.durableVaultUpserts], removedAccountIds: [...this.durableVaultRemovals] };
            this.durableVaultFullSave = false; this.durableVaultUpserts.clear(); this.durableVaultRemovals.clear();
            if (passphrase) await this.persistDurableVaults(passphrase, batch);
          }
          this.durableVaultRetryDelayMs = 1_000;
        } catch (error) {
          // A full reconcile retains failed removals and retries from the latest authoritative index.
          this.durableVaultFullSave = true;
          recordPersistentEvent("warning", "account-vault", "Accounts are saved in VS Code, but the reinstall-safe vault could not be updated", undefined, error);
          if (!this.disposed) {
            this.durableVaultRetryTimer = setTimeout(() => { this.durableVaultRetryTimer = undefined; this.queueDurableVaultSave(); }, this.durableVaultRetryDelayMs);
            this.durableVaultRetryTimer.unref?.();
            this.durableVaultRetryDelayMs = Math.min(30_000, this.durableVaultRetryDelayMs * 2);
          }
        } finally { this.durableVaultSaveQueued = false; }
      });
  }

  private async persistDurableVaults(passphrase: string, mutation?: DurableVaultMutation): Promise<void> {
    if (!this.durableAccountsDirectory) return;
    await this.mutationChain.catch(() => undefined);
    this.repo.invalidateCachedIndex?.();
    const records = await this.repo.listAccounts();
    const allAccounts = (await this.repo.exportSharedAccounts(records.map((account) => account.id))).map(
      createSyncEntry
    );
    const fileNamesByAccountId = createDurableAccountFileNames(allAccounts);
    const requestedIds = mutation?.upsertAccountIds ? new Set(mutation.upsertAccountIds) : undefined;
    const collisionBases = new Set(
      allAccounts
        .filter((entry) => requestedIds?.has(getSyncAccountId(entry)))
        .map((entry) => durableAccountFileBase(entry.email))
    );
    const accountsToWrite = requestedIds
      ? allAccounts.filter(
          (entry) =>
            requestedIds.has(getSyncAccountId(entry)) || collisionBases.has(durableAccountFileBase(entry.email))
        )
      : allAccounts;

    if (!sqliteStoreForFile(this.durableAccountsDirectory)) await fs.mkdir(this.durableAccountsDirectory, { recursive: true, mode: 0o700 });
    const writtenPaths = new Set<string>();
    const writtenAccountIds = new Set<string>();
    const enablement = this.readLocalEnablement();
    const temporarySnapshots = sqliteStoreForFile(this.durableAccountsDirectory) ? new Map<string, { modifiedAt: number; error?: unknown }>() : await readDurableTempSnapshots(this.durableAccountsDirectory);
    const exportedIds = new Set(allAccounts.map(getSyncAccountId));
    const failures: unknown[] = records.filter(account => !exportedIds.has(account.id) && (!requestedIds || requestedIds.has(account.id)))
      .map(() => new Error("Account credentials are unavailable; its saved encrypted backup was retained."));
    for (const account of accountsToWrite) {
      try {
        const accountId = getSyncAccountId(account);
        const fileName = fileNamesByAccountId.get(accountId);
        if (!fileName) continue;
        const payload = await this.createPayload(
          [account],
          [],
          enablement.filter((entry) => entry.accountId === accountId)
        );
        const filePath = path.join(this.durableAccountsDirectory, fileName);
        const fingerprint = { payload: hashVaultValue(syncPayloadFingerprint(payload)), password: hashVaultValue(passphrase) };
        const cached = this.durableVaultFingerprints.get(filePath);
        const temporary = temporarySnapshots.get(path.resolve(filePath).toLowerCase());
        if (temporary?.error) throw new Error("A temporary account snapshot could not be inspected; saved files were kept.", { cause: temporary.error });
        let unchanged = false;
        if (cached?.payload === fingerprint.payload && cached.password === fingerprint.password) {
          try { unchanged = cached.ciphertext === hashVaultValue(await readCanonicalVault(filePath)); }
          catch (error) { if (!isFileNotFoundError(error)) throw error; }
        }
        if (unchanged && temporary) unchanged = temporary.modifiedAt <= (await fs.stat(filePath)).mtimeMs;
        if (!unchanged) {
          const encrypted = await encryptSyncPayload(payload, passphrase);
          await runCrossWindowExclusive(`vault:file:${path.resolve(filePath).toLowerCase()}`, "Durable account backup", async () => {
            if (await this.context.secrets.get(PASSPHRASE_KEY) !== passphrase) throw new VaultPasswordChangedError();
            await writePrivateFileAtomically(filePath, encrypted);
          }, { background: true });
          this.durableVaultFingerprints.set(filePath, { ...fingerprint, ciphertext: hashVaultValue(encrypted) });
          if (this.durableVaultFingerprints.size > MAX_ACCOUNTS) this.durableVaultFingerprints.delete(this.durableVaultFingerprints.keys().next().value!);
        }
        writtenPaths.add(path.resolve(filePath).toLowerCase());
        writtenAccountIds.add(accountId);
      } catch (error) {
        if (error instanceof VaultPasswordChangedError) throw error;
        failures.push(error);
      }
    }

    await this.removeObsoleteDurableVaultFiles(passphrase, {
      currentFileNamesByAccountId: fileNamesByAccountId,
      currentAccountIds: new Set(records.map(account => account.id)),
      removedAccountIds: new Set(mutation?.removedAccountIds ?? []),
      writtenPaths,
      fullReconcile: mutation === undefined
    });

    if (
      this.legacyDurableVaultPath &&
      [...this.legacyMigrationAccountIds].every((accountId) => writtenAccountIds.has(accountId))
    ) {
      const legacyPath = this.legacyDurableVaultPath;
      await (sqliteStoreForFile(legacyPath)
        ? Promise.resolve().then(() => deleteSqliteStateFile(legacyPath))
        : fs.unlink(legacyPath)).catch((error) => {
        if (!isFileNotFoundError(error)) throw error;
      });
      this.legacyMigrationAccountIds.clear();
    }
    if (failures.length) throw new Error(`${failures.length} account backup(s) could not be updated; other accounts were saved.`, { cause: failures[0] });
  }

  private async restoreDurableVaults(passphrase: string): Promise<DurableVaultRestoreResult> {
    if (!this.durableAccountsDirectory) return { restoredCount: 0, failedFiles: [] };
    const durableAccounts: SyncAccountEntry[] = [];
    const failedFiles: string[] = [];
    let firstFailure: unknown;

    for (const filePath of await listDurableAccountVaultFiles(this.durableAccountsDirectory)) {
      try {
        const { payload: durable, raw } = await readDurableAccountVault(filePath, passphrase);
        if (durable.accounts.length !== 1) {
          throw new Error("Each durable account vault must contain exactly one account.");
        }
        durableAccounts.push(createSyncEntry(durable.accounts[0]!));
        // Seed only after authentication, and only when the canonical bytes still match that snapshot.
        const canonical = await readCanonicalVault(filePath).catch(() => undefined);
        if (canonical === raw) {
          this.durableVaultFingerprints.set(filePath, { payload: hashVaultValue(syncPayloadFingerprint(durable)), password: hashVaultValue(passphrase), ciphertext: hashVaultValue(raw) });
        }
      } catch (error) {
        firstFailure ??= error;
        failedFiles.push(path.basename(filePath));
      }
    }

    if (this.legacyDurableVaultPath) {
      try {
        const raw = sqliteStoreForFile(this.legacyDurableVaultPath) ? readSqliteStateFile(this.legacyDurableVaultPath) : await fs.readFile(this.legacyDurableVaultPath, "utf8");
        const legacy = await decryptSyncPayload(raw, passphrase);
        for (const account of legacy.accounts) {
          const entry = createSyncEntry(account);
          durableAccounts.push(entry);
          this.legacyMigrationAccountIds.add(getSyncAccountId(entry));
        }
      } catch (error) {
        if (!isFileNotFoundError(error)) {
          firstFailure ??= error;
          failedFiles.push(path.basename(this.legacyDurableVaultPath));
        }
      }
    }

    if (durableAccounts.length === 0 && failedFiles.length > 0) throw firstFailure;
    if (durableAccounts.length === 0) return { restoredCount: 0, failedFiles };

    let local: SyncAccountEntry[] = [];
    try {
      const records = await this.repo.listAccounts();
      local = (await this.repo.exportSharedAccounts(records.map((account) => account.id))).map(createSyncEntry);
    } catch (error) {
      const health = await this.repo.getIndexHealthSummary();
      if (health.status !== "corrupted_unrecoverable") throw error;
      // The durable encrypted files are a recovery source. A damaged metadata
      // index must not prevent them from rebuilding a fresh canonical index.
    }
    const merged = mergeSyncAccounts(local, durableAccounts, []);
    const localById = new Map(local.map((entry) => [getSyncAccountId(entry), entry]));
    const changed = merged.filter((entry) => {
      const current = localById.get(getSyncAccountId(entry));
      return !current || syncEntryFingerprint(current) !== syncEntryFingerprint(entry);
    });
    if (!changed.length) return { restoredCount: 0, failedFiles, firstFailure };

    this.applyingRemote = true;
    try {
      const restoreFromDurableVault = this.repo.restoreSharedAccountsWithSummary?.bind(this.repo);
      const result = restoreFromDurableVault
        ? await restoreFromDurableVault(changed)
        : await this.repo.importSharedAccountsWithSummary(changed);
      if (result.failedCount > 0) {
        throw new Error(`Could not restore ${result.failedCount} saved account${result.failedCount === 1 ? "" : "s"}.`);
      }
      await this.repo.flush?.();
      return { restoredCount: result.successCount, failedFiles, firstFailure };
    } finally {
      this.applyingRemote = false;
    }
  }

  private async removeObsoleteDurableVaultFiles(
    passphrase: string,
    options: {
      currentFileNamesByAccountId: ReadonlyMap<string, string>;
      currentAccountIds: ReadonlySet<string>;
      removedAccountIds: ReadonlySet<string>;
      writtenPaths: ReadonlySet<string>;
      fullReconcile: boolean;
    }
  ): Promise<void> {
    if (!this.durableAccountsDirectory) return;
    for (const filePath of await listDurableAccountVaultFiles(this.durableAccountsDirectory)) {
      if (options.writtenPaths.has(path.resolve(filePath).toLowerCase())) continue;
      let durable: SyncPayload;
      try {
        durable = await decryptSyncPayload(sqliteStoreForFile(filePath) ? readSqliteStateFile(filePath) : await fs.readFile(filePath, "utf8"), passphrase);
      } catch {
        // Never discard a vault file that cannot be authenticated. It may be
        // recoverable with the previous password or from an intact backup.
        continue;
      }
      const accountIds = durable.accounts.map(getSyncAccountId).filter(Boolean);
      const explicitlyRemoved = accountIds.some((accountId) => options.removedAccountIds.has(accountId) && !options.currentAccountIds.has(accountId));
      const staleAccount =
        options.fullReconcile && accountIds.length > 0 && accountIds.every((id) => !options.currentAccountIds.has(id));
      const replacedPath = accountIds.some((accountId) => {
        const expected = options.currentFileNamesByAccountId.get(accountId);
        return expected && expected.toLowerCase() !== path.basename(filePath).toLowerCase();
      });
      if (explicitlyRemoved || staleAccount || replacedPath) {
        if (sqliteStoreForFile(filePath)) deleteSqliteStateFile(filePath);
        else await fs.unlink(filePath);
      }
    }
  }

  private showDurableVaultRecoveryWarning(failedFiles: readonly string[]): void {
    if (failedFiles.length === 0) return;
    void vscode.window.showWarningMessage(
      `${failedFiles.length} saved account vault file${failedFiles.length === 1 ? "" : "s"} could not be unlocked and was kept unchanged. Other accounts were recovered. Re-enter the correct shared password or restore the affected file.`
    );
  }

  private async markEnablementPending(accountIds: readonly string[]): Promise<void> {
    const next = new Set(pendingEnablementAccountIds);
    for (const accountId of accountIds) {
      if (accountId.trim()) next.add(accountId);
    }
    pendingEnablementAccountIds = next;
    await this.context.globalState.update(LOCAL_ENABLEMENT_PENDING_KEY, [...next].sort());
    this.onStateChanged?.();
  }

  private async refreshEnablementFromDownloadedVault(): Promise<void> {
    const raw = this.context.globalState.get<string>(SYNC_KEY);
    if (!raw || raw === this.lastRemoteRaw) return;
    const passphrase = await this.context.secrets.get(PASSPHRASE_KEY);
    if (!passphrase) return;
    const remote = await this.readRemotePayload(raw, passphrase);
    const local = this.readLocalEnablement();
    const remoteEnablement = remote.enablementRegistry ?? remote.assignments;
    if (remoteEnablement === undefined) return;
    const merged = mergeSyncAccountEnablement(local, remoteEnablement);
    await this.storeLocalEnablement(merged, await this.getDeviceId());
    if (remoteEnablement.length > 0 || local.length > 0) {
      await this.applyMergedEnablement(merged);
    }
  }

  private async applyMergedEnablement(_entries: SyncAccountEnablement[], enforceDuringOverride = false): Promise<void> {
    // The registry describes cross-device eligibility; it does not own the
    // local enabled flag. prepareAccountEnablement/prepareAccountSwitch and
    // canRefreshAccount enforce the registry without undoing a valid user
    // action after it has completed.
    if (!enforceDuringOverride) {
      return;
    }

    // Rescue can deliberately leave the same account enabled on multiple PCs.
    // When rescue is turned off, restore the safety invariant locally without
    // publishing a disabled ownership record over the foreign PC's claim.
    const accounts = await this.repo.listAccounts();
    for (const account of accounts) {
      if (account.enabled && this.findForeignEnablement(account.id)) {
        await this.repo.setAccountEnabledFromSync(account.id, false);
      }
    }
  }

  private findForeignEnablement(
    accountId: string,
    preserveRecentOfflineClaim = false
  ): SyncAccountEnablement | undefined {
    if (!this.isEnabled()) return undefined;
    return visibleAccountEnablement.find(
      (entry) =>
        entry.accountId === accountId &&
        entry.enabled &&
        entry.deviceId !== visibleEnablementDeviceId &&
        // Signed realtime presence is authoritative while the peer transport
        // is healthy. The durable thirty-minute lease is the offline fallback.
        ((entry.currentOnly
          ? visibleOnlineDeviceIds?.has(entry.deviceId) === true ||
            entry.lastSyncedAt === undefined ||
            isSyncAccountEnablementActive(entry)
          : preserveRecentOfflineClaim
            ? visibleOnlineDeviceIds?.has(entry.deviceId) === true ||
              entry.lastSyncedAt === undefined ||
              isSyncAccountEnablementActive(entry)
            : visibleOnlineDeviceIds !== undefined
              ? visibleOnlineDeviceIds.has(entry.deviceId)
              : entry.lastSyncedAt === undefined || isSyncAccountEnablementActive(entry)))
    );
  }

  private updateVisibleEnablement(entries: SyncAccountEnablement[], deviceId: string): void {
    const before = visibleEnablementFingerprint(visibleAccountEnablement, visibleEnablementDeviceId);
    visibleAccountEnablement = this.isEnabled() ? canonicalizeSyncAccountEnablement(entries) : [];
    visibleEnablementDeviceId = deviceId;
    if (before !== visibleEnablementFingerprint(visibleAccountEnablement, visibleEnablementDeviceId)) {
      this.onStateChanged?.();
    }
  }

  private clearVisibleEnablement(): void {
    const changed = visibleAccountEnablement.length > 0;
    visibleAccountEnablement = [];
    visibleEnablementDeviceId = undefined;
    visibleOnlineDeviceIds = undefined;
    if (changed) this.onStateChanged?.();
  }

  private getDeviceId(): Promise<string> {
    if (this.deviceIdPromise) {
      return this.deviceIdPromise;
    }
    // Share the first Secret Storage read/write across startup and realtime
    // callers. Otherwise two callers can persist and publish different IDs.
    const pending = runCrossWindowJoined("identity:device", "Device identity", async () => {
      const existing = await this.context.secrets.get(DEVICE_KEY);
      if (existing) {
        return existing;
      }
      const created = crypto.randomUUID();
      await this.context.secrets.store(DEVICE_KEY, created);
      return created;
    });
    this.deviceIdPromise = pending.then(deviceId => { this.localDeviceId=deviceId; return deviceId; });
    void pending.catch(() => {
      if (!this.localDeviceId) {
        this.deviceIdPromise = undefined;
      }
    });
    return this.deviceIdPromise;
  }

  private async readRemotePayload(raw: string, passphrase: string): Promise<SyncPayload> {
    const passphraseHash = crypto.createHash("sha256").update(passphrase, "utf8").digest("base64");
    if (raw === this.lastRemoteRaw && passphraseHash === this.lastRemotePassphraseHash && this.lastRemotePayload) {
      return this.lastRemotePayload;
    }
    const payload = await decryptSyncPayload(raw, passphrase);
    this.lastRemoteRaw = raw;
    this.lastRemotePayload = payload;
    this.lastRemotePassphraseHash = passphraseHash;
    return payload;
  }

  private async applyMergedAccounts(
    local: SyncAccountEntry[],
    merged: SyncAccountEntry[],
    deletions: SyncAccountDeletion[]
  ): Promise<void> {
    const localById = new Map(local.map((entry) => [getSyncAccountId(entry), entry]));
    const mergedIds = new Set(merged.map(getSyncAccountId));
    const deletedIds = new Set(deletions.map((entry) => entry.accountId));
    for (const accountId of localById.keys()) {
      if (deletedIds.has(accountId) && !mergedIds.has(accountId)) await this.repo.removeAccount(accountId);
    }
    const changed = merged.filter((entry) => {
      const current = localById.get(getSyncAccountId(entry));
      return !current || syncEntryFingerprint(current) !== syncEntryFingerprint(entry);
    });
    if (!changed.length) return;
    const result = await this.repo.importSharedAccountsWithSummary(changed);
    if (result.failedCount > 0) {
      throw new Error(`Could not import ${result.failedCount} synchronized session(s).`);
    }
    for (const entry of changed) {
      const current = localById.get(getSyncAccountId(entry));
      if (!current) await this.repo.setAccountEnabledFromSync(getSyncAccountId(entry), false);
      if (!current || credentialFingerprint(current) !== credentialFingerprint(entry)) {
        clearTokenAutomationError(getSyncAccountId(entry));
      }
    }
  }
}

export function doesEncryptedSyncNeedConfiguration(): boolean {
  return encryptedSyncNeedsConfiguration;
}

export function doesEncryptedSyncNeedSettingsSync(): boolean {
  return encryptedSyncNeedsSettingsSync;
}

export function getEncryptedSyncSettingsFailure(): string | undefined {
  return encryptedSyncSettingsFailure;
}

export function isEncryptedSyncRegistryOverrideEnabled(): boolean {
  return encryptedSyncRegistryOverrideEnabled;
}

export function getPendingEnablementAccountIds(): string[] {
  return getCodexManagerConfiguration().get<boolean>("encryptedSyncEnabled",false) ? [...pendingEnablementAccountIds] : [];
}

export function getEncryptedSyncStatus(): {
  lastCompletedAt?: number;
  sessionCount?: number;
  enabledSessionCount?: number;
} {
  return {
    lastCompletedAt: encryptedSyncLastCompletedAt,
    sessionCount: encryptedSyncLastSessionCount,
    enabledSessionCount: encryptedSyncLastEnabledSessionCount
  };
}

export function getSyncedAccountLeases(now = Date.now()): SyncedAccountLeaseView[] {
  if (!getCodexManagerConfiguration().get<boolean>("encryptedSyncEnabled", false)) return [];
  return visibleAccountEnablement
    .filter((entry) => entry.enabled)
    .map((entry) => ({
      accountId: entry.accountId,
      deviceId: entry.deviceId,
      deviceName: entry.deviceName,
      updatedAt: entry.updatedAt,
      expiresAt: entry.lastSyncedAt ? entry.lastSyncedAt + SYNC_ACTIVITY_LEASE_TIMEOUT_MS : Number.MAX_SAFE_INTEGER,
      isCurrentDevice: entry.deviceId === visibleEnablementDeviceId,
      online:
        entry.deviceId === visibleEnablementDeviceId ||
        (entry.currentOnly && (entry.lastSyncedAt === undefined || isSyncAccountEnablementActive(entry, now))) ||
        (visibleOnlineDeviceIds === undefined
          ? entry.lastSyncedAt === undefined
            ? undefined
            : isSyncAccountEnablementActive(entry, now)
          : visibleOnlineDeviceIds.has(entry.deviceId))
    }));
}

export function createSyncEntry(entry: SharedCodexManagerAccountJson): SyncAccountEntry {
  return {
    id: entry.id,
    email: entry.email,
    user_id: entry.user_id,
    account_id: entry.account_id,
    organization_id: entry.organization_id,
    added_at: entry.added_at,
    tokens: entry.tokens ? { ...entry.tokens } : undefined,
    created_at: entry.created_at,
    credential_updated_at: entry.credential_updated_at,
    token_refresh_enabled: entry.token_refresh_enabled
  };
}

export function mergeSyncAccounts(
  local: SyncAccountEntry[],
  remote: SyncAccountEntry[],
  deletions: readonly SyncAccountDeletion[] = []
): SyncAccountEntry[] {
  const merged = new Map<string, SyncAccountEntry>();
  for (const candidate of [...local, ...remote]) {
    const id = getSyncAccountId(candidate);
    if (!id) {
      continue;
    }
    const current = merged.get(id);
    if (!current) {
      merged.set(id, candidate);
      continue;
    }
    const preferred = compareEntryFreshness(candidate, current) > 0 ? candidate : current;
    merged.set(id, preferred);
  }
  const deletionByAccountId = new Map(deletions.map((entry) => [entry.accountId, entry]));
  return canonicalizeAccounts(
    [...merged.values()].filter((entry) => {
      const deletion = deletionByAccountId.get(getSyncAccountId(entry));
      return !deletion || getAccountCreationTime(entry) > deletion.deletedAt;
    })
  );
}

export function mergeSyncAccountDeletions(
  local: readonly SyncAccountDeletion[],
  remote: readonly SyncAccountDeletion[]
): SyncAccountDeletion[] {
  const merged = new Map<string, SyncAccountDeletion>();
  for (const candidate of [...local, ...remote]) {
    if (!isValidSyncAccountDeletion(candidate)) continue;
    const current = merged.get(candidate.accountId);
    if (!current || candidate.deletedAt > current.deletedAt) merged.set(candidate.accountId, candidate);
  }
  return canonicalizeSyncAccountDeletions([...merged.values()]);
}

export async function encryptSyncPayload(payload: SyncPayload, passphrase: string): Promise<string> {
  validateSyncPayload(payload);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) {
    throw new Error("The encrypted session vault is too large to synchronize.");
  }
  const compressed = await compressVault(plaintext, { level: 9 });
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await deriveKey(passphrase, salt);
  const header = {
    format: "codex-manager-encrypted-sync" as const,
    version: 1 as const,
    updatedAt: payload.updatedAt,
    deviceId: payload.deviceId,
    compression: "gzip" as const
  };
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(header), "utf8"));
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const envelope: CipherEnvelope = {
    ...header,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
  const serialized = JSON.stringify(envelope);
  if (Buffer.byteLength(serialized, "utf8") > MAX_ENVELOPE_BYTES) {
    throw new Error("The encrypted session vault exceeds the safe Settings Sync size limit.");
  }
  return serialized;
}

export async function decryptSyncPayload(raw: string, passphrase: string): Promise<SyncPayload> {
  if (Buffer.byteLength(raw, "utf8") > MAX_ENVELOPE_BYTES) {
    throw new Error("The synchronized vault is too large.");
  }
  const envelope = parseCipherEnvelope(raw);
  const salt = decodeBase64(envelope.salt, 16, "salt");
  const iv = decodeBase64(envelope.iv, 12, "initialization vector");
  const tag = decodeBase64(envelope.tag, 16, "authentication tag");
  const ciphertext = decodeBase64(envelope.ciphertext, undefined, "ciphertext");
  const key = await deriveKey(passphrase, salt);
  const header = createAuthenticatedHeader(envelope);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(JSON.stringify(header), "utf8"));
  decipher.setAuthTag(tag);
  let compressed: Buffer;
  try {
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error(VAULT_AUTHENTICATION_ERROR);
  }
  const plaintext = await decompressVault(compressed, { maxOutputLength: MAX_PLAINTEXT_BYTES });
  const payload = JSON.parse(plaintext.toString("utf8")) as unknown;
  validateSyncPayload(payload);
  return {
    ...payload,
    accounts: payload.accounts.map(createSyncEntry),
    leases: payload.leases ? canonicalizeSyncAccountLeases(payload.leases) : undefined,
    deletions: payload.deletions ? canonicalizeSyncAccountDeletions(payload.deletions) : undefined,
    enablementRegistry: payload.enablementRegistry
      ? canonicalizeSyncAccountEnablement(payload.enablementRegistry)
      : undefined,
    assignments: payload.assignments ? canonicalizeSyncAccountEnablement(payload.assignments) : undefined
  };
}

function isVaultAuthenticationError(error: unknown): boolean {
  return error instanceof Error && error.message === VAULT_AUTHENTICATION_ERROR;
}

export function syncAccountsFingerprint(accounts: SyncAccountEntry[]): string {
  return JSON.stringify(canonicalizeAccounts(accounts).map(toSemanticEntry));
}

export function syncDeletionsFingerprint(deletions: readonly SyncAccountDeletion[]): string {
  return JSON.stringify(canonicalizeSyncAccountDeletions(deletions));
}

export function syncEnablementFingerprint(entries: readonly SyncAccountEnablement[]): string {
  return JSON.stringify(canonicalizeSyncAccountEnablement(entries));
}

function syncPayloadFingerprint(payload: SyncPayload): string {
  return JSON.stringify([
    syncAccountsFingerprint(payload.accounts),
    syncDeletionsFingerprint(payload.deletions ?? []),
    syncEnablementFingerprint(payload.enablementRegistry ?? payload.assignments ?? []),
    payload.leases ?? []
  ]);
}

function syncEntryFingerprint(entry: SyncAccountEntry): string {
  return JSON.stringify(toSemanticEntry(entry));
}

function credentialFingerprint(entry: SyncAccountEntry): string {
  return JSON.stringify({
    idToken: entry.tokens?.id_token ?? "",
    accessToken: entry.tokens?.access_token ?? "",
    refreshToken: entry.tokens?.refresh_token ?? "",
    accountId: entry.tokens?.account_id ?? entry.account_id ?? ""
  });
}

function toSemanticEntry(entry: SyncAccountEntry): Omit<SyncAccountEntry, "last_used" | "tags"> {
  const { last_used: _lastUsed, tags: _legacyTags, ...semantic } = entry;
  return semantic;
}

function canonicalizeAccounts(accounts: SyncAccountEntry[]): SyncAccountEntry[] {
  return [...accounts].sort((left, right) => getSyncAccountId(left).localeCompare(getSyncAccountId(right)));
}

function canonicalizeSyncAccountDeletions(deletions: readonly SyncAccountDeletion[]): SyncAccountDeletion[] {
  return [...deletions]
    .filter(isValidSyncAccountDeletion)
    .sort((left, right) => right.deletedAt - left.deletedAt || left.accountId.localeCompare(right.accountId))
    .slice(0, MAX_DELETIONS)
    .sort((left, right) => left.accountId.localeCompare(right.accountId));
}

function isValidSyncAccountDeletion(value: unknown): value is SyncAccountDeletion {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<SyncAccountDeletion>;
  return (
    isBoundedString(candidate.accountId, MAX_METADATA_LENGTH, true) &&
    typeof candidate.deletedAt === "number" &&
    Number.isFinite(candidate.deletedAt) &&
    candidate.deletedAt > 0 &&
    isBoundedString(candidate.deviceId, MAX_METADATA_LENGTH, true)
  );
}

function getAccountCreationTime(entry: SyncAccountEntry): number {
  return Math.max(normalizeSyncTimestamp(entry.added_at), normalizeSyncTimestamp(entry.created_at));
}

function createDurableAccountFileNames(accounts: readonly SyncAccountEntry[]): Map<string, string> {
  const byBase = new Map<string, SyncAccountEntry[]>();
  for (const account of accounts) {
    const base = durableAccountFileBase(account.email);
    const group = byBase.get(base) ?? [];
    group.push(account);
    byBase.set(base, group);
  }

  const result = new Map<string, string>();
  for (const [base, group] of byBase) {
    const sorted = [...group].sort((left, right) => getSyncAccountId(left).localeCompare(getSyncAccountId(right)));
    for (const [index, account] of sorted.entries()) {
      const accountId = getSyncAccountId(account);
      const suffix = index === 0 ? "" : `--${crypto.createHash("sha256").update(accountId).digest("hex").slice(0, 8)}`;
      result.set(accountId, `${base}${suffix}${DURABLE_ACCOUNT_FILE_SUFFIX}`);
    }
  }
  return result;
}

function durableAccountFileBase(email: unknown): string {
  const normalized = typeof email === "string" ? email.trim().normalize("NFC").toLowerCase() : "";
  const safe = normalized
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 180);
  return safe || "account";
}

async function listDurableAccountVaultFiles(directory: string): Promise<string[]> {
  try {
    const names = sqliteStoreForFile(directory) ? listSqliteStateFiles(directory)
      : (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name);
    const canonicalNames = new Set<string>();
    for (const name of names) {
      const lower = name.toLowerCase();
      if (lower.endsWith(DURABLE_ACCOUNT_FILE_SUFFIX)) {
        canonicalNames.add(name);
        continue;
      }
      const tempMarker = `${DURABLE_ACCOUNT_FILE_SUFFIX}.tmp-`;
      const markerIndex = lower.indexOf(tempMarker);
      if (markerIndex >= 0) {
        try {
          // A crash before the first write leaves an empty temp, not a saved account.
          const stat = await fs.stat(path.join(directory, name));
          if (!stat.isFile() || stat.size === 0) continue;
        } catch (error) {
          if (isFileNotFoundError(error)) continue;
          recordPersistentEvent("warning", "account-vault", "Temporary vault snapshot could not be inspected; kept for retry", undefined, error);
          continue;
        }
        canonicalNames.add(name.slice(0, markerIndex + DURABLE_ACCOUNT_FILE_SUFFIX.length));
      }
    }
    return [...canonicalNames]
      .map((name) => path.join(directory, name))
      .sort((left, right) => left.localeCompare(right));
  } catch (error) {
    if (isFileNotFoundError(error)) return [];
    throw error;
  }
}

async function readDurableTempSnapshots(directory: string): Promise<Map<string, { modifiedAt: number; error?: unknown }>> {
  const snapshots = new Map<string, { modifiedAt: number; error?: unknown }>();
  const files = (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.toLowerCase().includes(".json.tmp-"));
  await runWithConcurrencyLimit(files, 8, async entry => {
    const end = entry.name.toLowerCase().indexOf(".json.tmp-") + ".json".length;
    const key = path.resolve(directory, entry.name.slice(0, end)).toLowerCase();
    try {
      const info = await fs.stat(path.join(directory, entry.name));
      if (info.size && !snapshots.get(key)?.error) snapshots.set(key, { modifiedAt: Math.max(info.mtimeMs, snapshots.get(key)?.modifiedAt ?? 0) });
    } catch (error) {
      if (!isFileNotFoundError(error)) snapshots.set(key, { modifiedAt: Infinity, error });
    }
  });
  return snapshots;
}

function hashVaultValue(value: string): string { return crypto.createHash("sha256").update(value).digest("hex"); }

async function readCanonicalVault(file: string): Promise<string> {
  return sqliteStoreForFile(file) ? readSqliteStateFile(file, MAX_ENVELOPE_BYTES)
    : (await readSafeFileSnapshot(file, { maxBytes: MAX_ENVELOPE_BYTES, rejectIfLarger: true })).buffer.toString("utf8");
}

async function writePrivateFileAtomically(filePath: string, contents: string): Promise<void> {
  if (sqliteStoreForFile(filePath)) { writeSqliteStateFile(filePath, contents); return; }
  const directory = path.dirname(filePath);
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  let preserveTemp = false;
  try {
    const handle = await fs.open(tempPath, "wx", 0o600);
    try {
      await handle.writeFile(contents, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.chmod(tempPath, 0o600).catch(() => undefined);
    try {
      await fs.rename(tempPath, filePath);
    } catch (error) {
      if (!isTransientFileReplaceError(error)) throw error;
      // Never truncate the last healthy encrypted account file. Keep the
      // complete temp file for the next startup and retry later.
      preserveTemp = true;
      throw error;
    }
    await fs.chmod(filePath, 0o600).catch(() => undefined);
  } catch (error) {
    if (!preserveTemp) await fs.unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

async function readDurableAccountVault(filePath: string, passphrase: string): Promise<{ payload: SyncPayload; raw: string }> {
  if (hasSqliteStateFile(filePath)) {
    const raw = readSqliteStateFile(filePath);
    const stored = await decryptSyncPayload(raw, passphrase);
    if (stored.accounts.length !== 1) throw new Error("Each durable account vault must contain exactly one account.");
    return { payload: stored, raw };
  }
  const directory = path.dirname(filePath);
  const canonicalName = path.basename(filePath);
  const prefix = `${canonicalName}.tmp-`;
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const paths = [
    filePath,
    ...entries
      .filter((entry) => entry.isFile() && entry.name.startsWith(prefix))
      .map((entry) => path.join(directory, entry.name))
  ];
  const ranked = await Promise.all(
    paths.map(async (candidatePath) => {
      const stat = await fs.stat(candidatePath).catch(() => undefined);
      return stat ? { candidatePath, modifiedAt: stat.mtimeMs } : undefined;
    })
  );
  let firstError: unknown;
  for (const candidate of ranked
    .filter((value): value is { candidatePath: string; modifiedAt: number } => Boolean(value))
    .sort((left, right) => right.modifiedAt - left.modifiedAt)) {
    try {
      const raw = await fs.readFile(candidate.candidatePath, "utf8");
      const recovered = await decryptSyncPayload(raw, passphrase);
      if (recovered.accounts.length !== 1)
        throw new Error("Each durable account vault must contain exactly one account.");
      if (sqliteStoreForFile(filePath)) writeSqliteStateFile(filePath, raw);
      else if (candidate.candidatePath !== filePath) {
        await fs.rename(candidate.candidatePath, filePath).catch(() => undefined);
      }
      return { payload: recovered, raw };
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError instanceof Error) throw firstError;
  throw new Error(
    firstError === undefined
      ? `No recoverable account vault snapshot exists for ${canonicalName}.`
      : `Account vault recovery failed for ${canonicalName}.`
  );
}

function isFileNotFoundError(error: unknown): boolean {
  return Boolean(
    error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "ENOENT"
  );
}

function isTransientFileReplaceError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    ["EACCES", "EBUSY", "EEXIST", "EPERM"].includes(String((error as { code?: unknown }).code))
  );
}

function normalizeSyncTimestamp(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return value < 1_000_000_000_000 ? value * 1000 : value;
}

function compareEntryFreshness(left: SyncAccountEntry, right: SyncAccountEntry): number {
  // JWT expiry is server-issued and therefore safer across PCs whose wall
  // clocks differ. Use the local credential revision when token expiry is the
  // same (for example, a rotated refresh token with unchanged JWTs).
  const tokenDelta = getTokenExpiry(left) - getTokenExpiry(right);
  if (tokenDelta !== 0) {
    return tokenDelta;
  }
  const credentialRevisionDelta =
    normalizeSyncTimestamp(left.credential_updated_at) - normalizeSyncTimestamp(right.credential_updated_at);
  if (credentialRevisionDelta !== 0) {
    return credentialRevisionDelta;
  }
  const updatedDelta = Number(left.last_used ?? 0) - Number(right.last_used ?? 0);
  if (updatedDelta !== 0) {
    return updatedDelta;
  }
  return syncEntryFingerprint(left).localeCompare(syncEntryFingerprint(right));
}

function getTokenExpiry(entry: SyncAccountEntry): number {
  return Math.max(readJwtExpiry(entry.tokens?.access_token), readJwtExpiry(entry.tokens?.id_token));
}

function readJwtExpiry(token: string | undefined): number {
  if (!token) {
    return 0;
  }
  try {
    const encoded = token.split(".")[1];
    if (!encoded) {
      return 0;
    }
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : 0;
  } catch {
    return 0;
  }
}

function getSyncAccountId(entry: SyncAccountEntry): string {
  const candidates = [
    entry.id,
    entry.account_id,
    typeof entry.email === "string" ? entry.email.toLowerCase() : undefined
  ];
  return candidates.find((value) => typeof value === "string" && value.trim().length > 0)?.trim() ?? "";
}

function validateSyncPayload(value: unknown): asserts value is SyncPayload {
  if (!value || typeof value !== "object") {
    throw new Error("The synchronized vault payload is invalid.");
  }
  const payload = value as Partial<SyncPayload>;
  if (
    payload.format !== "codex-manager-encrypted-sync" ||
    payload.version !== 1 ||
    typeof payload.updatedAt !== "number" ||
    !Number.isFinite(payload.updatedAt) ||
    typeof payload.deviceId !== "string" ||
    !payload.deviceId ||
    !Array.isArray(payload.accounts) ||
    payload.accounts.length > MAX_ACCOUNTS ||
    (payload.leases !== undefined && (!Array.isArray(payload.leases) || payload.leases.length > MAX_LEASES)) ||
    (payload.deletions !== undefined &&
      (!Array.isArray(payload.deletions) || payload.deletions.length > MAX_DELETIONS)) ||
    (payload.enablementRegistry !== undefined &&
      (!Array.isArray(payload.enablementRegistry) || payload.enablementRegistry.length > MAX_ENABLEMENT_RECORDS)) ||
    (payload.assignments !== undefined &&
      (!Array.isArray(payload.assignments) || payload.assignments.length > MAX_ENABLEMENT_RECORDS))
  ) {
    throw new Error("The synchronized vault payload is invalid or unsupported.");
  }
  for (const entry of payload.accounts) {
    validateSyncAccountEntry(entry);
  }
  for (const lease of payload.leases ?? []) {
    if (!isValidSyncAccountLease(lease)) {
      throw new Error("The synchronized vault contains an invalid device lease.");
    }
  }
  for (const deletion of payload.deletions ?? []) {
    if (!isValidSyncAccountDeletion(deletion)) {
      throw new Error("The synchronized vault contains an invalid account deletion.");
    }
  }
  for (const entry of [...(payload.enablementRegistry ?? []), ...(payload.assignments ?? [])]) {
    if (!isValidSyncAccountEnablement(entry)) {
      throw new Error("The synchronized vault contains an invalid account enablement record.");
    }
  }
}

function validateSyncAccountEntry(value: unknown): asserts value is SyncAccountEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The synchronized vault contains an invalid account session.");
  }
  const entry = value as SyncAccountEntry;
  const tokens = entry.tokens;
  const metadataValues = [entry.id, entry.email, entry.user_id, entry.account_id, entry.organization_id];
  const timestamps = [entry.added_at, entry.created_at, entry.last_used, entry.credential_updated_at];
  if (
    !getSyncAccountId(entry) ||
    metadataValues.some((item) => item !== undefined && item !== null && !isBoundedString(item, MAX_METADATA_LENGTH)) ||
    timestamps.some(
      (item) => item !== undefined && item !== null && (typeof item !== "number" || !Number.isFinite(item))
    ) ||
    !tokens ||
    (entry.queue_priority !== undefined && typeof entry.queue_priority !== "boolean") ||
    (entry.token_refresh_enabled !== undefined && typeof entry.token_refresh_enabled !== "boolean") ||
    typeof tokens !== "object" ||
    !isBoundedString(tokens.id_token, MAX_TOKEN_LENGTH, true) ||
    !isBoundedString(tokens.access_token, MAX_TOKEN_LENGTH, true) ||
    (tokens.refresh_token !== undefined && !isBoundedString(tokens.refresh_token, MAX_TOKEN_LENGTH)) ||
    (tokens.account_id !== undefined &&
      tokens.account_id !== null &&
      !isBoundedString(tokens.account_id, MAX_METADATA_LENGTH))
  ) {
    throw new Error("The synchronized vault contains an invalid account session.");
  }
}

function isBoundedString(value: unknown, maxLength: number, requireNonEmpty = false): value is string {
  return typeof value === "string" && value.length <= maxLength && (!requireNonEmpty || value.trim().length > 0);
}

function parseCipherEnvelope(raw: string): ParsedCipherEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The synchronized vault envelope is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("The synchronized vault envelope is invalid.");
  }
  const envelope = parsed as Partial<ParsedCipherEnvelope>;
  if (
    envelope.format !== "codex-manager-encrypted-sync" ||
    envelope.version !== 1 ||
    (envelope.compression !== undefined && envelope.compression !== "gzip") ||
    typeof envelope.updatedAt !== "number" ||
    !Number.isFinite(envelope.updatedAt) ||
    typeof envelope.deviceId !== "string" ||
    !envelope.deviceId ||
    typeof envelope.salt !== "string" ||
    typeof envelope.iv !== "string" ||
    typeof envelope.tag !== "string" ||
    typeof envelope.ciphertext !== "string"
  ) {
    throw new Error("The synchronized vault envelope is invalid or unsupported.");
  }
  return envelope as ParsedCipherEnvelope;
}

function createAuthenticatedHeader(envelope: ParsedCipherEnvelope): {
  format: "codex-manager-encrypted-sync";
  version: 1;
  updatedAt: number;
  deviceId: string;
  compression?: "gzip";
} {
  const header = {
    format: envelope.format,
    version: envelope.version,
    updatedAt: envelope.updatedAt,
    deviceId: envelope.deviceId
  };
  return envelope.compression === undefined ? header : { ...header, compression: envelope.compression };
}

function decodeBase64(value: string, expectedLength: number | undefined, label: string): Buffer {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new Error(`The vault ${label} is invalid.`);
  }
  const decoded = Buffer.from(value, "base64");
  if (expectedLength !== undefined && decoded.byteLength !== expectedLength) {
    throw new Error(`The vault ${label} is invalid.`);
  }
  return decoded;
}

// Each derivation needs 128 MB. Run one at a time and retry briefly, so a PC that is short of memory recovers by itself.
const DERIVE_RETRY_DELAYS_MS = [250, 1_000];
let derivationQueue: Promise<unknown> = Promise.resolve();
function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  const result = derivationQueue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      try { return await deriveKeyOnce(passphrase, salt); }
      catch (error) {
        const delay = DERIVE_RETRY_DELAYS_MS[attempt];
        if (delay === undefined) throw new Error("This PC does not have enough free memory to open the encrypted vault. Close other programs; synchronization will retry.", { cause: error });
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  });
  derivationQueue = result.catch(() => undefined);
  return result;
}

function deriveKeyOnce(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(passphrase, salt, 32, { N: SCRYPT_COST, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, key) => {
      if (error) {
        reject(error);
      } else {
        resolve(key);
      }
    });
  });
}

function visibleEnablementFingerprint(entries: readonly SyncAccountEnablement[], deviceId?: string): string {
  return JSON.stringify(
    canonicalizeSyncAccountEnablement(entries).map((entry) => [
      entry.accountId,
      entry.deviceId,
      entry.deviceName,
      entry.enabled,
      entry.revision,
      entry.deviceId === deviceId
    ])
  );
}

function resolveLegacyRemoteDeviceName(payload: SyncPayload, accountId: string): string {
  return payload.leases?.find((lease) => lease.accountId === accountId)?.deviceName ?? "Synced PC";
}

function resolveDeviceName(): string {
  const hostname = os.hostname().trim();
  return hostname || "Unknown PC";
}
