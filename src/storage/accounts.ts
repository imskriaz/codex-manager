/**
 * 账号存储仓库
 *
 * 优化内容:
 * - 添加内存缓存层，减少重复文件 I/O 操作
 * - 实现缓存失效和持久化机制
 * - 使用防抖保存优化写入性能
 * - 使用统一的错误类型
 * - 添加类型安全的缓存接口
 */

import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { SecretStore } from "./secrets";
import { retainDailyUsageAccountLabel } from "./sqliteUsage";
import {
  createEmptyIndex,
  cloneIndex,
  markActive,
  scopeActiveAccountState,
  syncActiveAccountState,
  mergeAccountsIndexChanges
} from "./accountsIndex";
import {
  dismissAccountHealthIssue,
  removeAccountFromIndex,
  setAccountEnabled as setAccountEnabledOnIndex,
  setAccountQueuePriority as setAccountQueuePriorityOnIndex,
  setAccountTokenRefreshEnabled as setAccountTokenRefreshEnabledOnIndex,
  setStatusBarVisibility as setStatusBarVisibilityOnIndex,
  switchActiveAccount
} from "./accountMutations";
import {
  applyQuotaUpdate,
  applyRemoteProfileFromTokens,
  shouldAttemptRemoteProfileRepair,
  syncLoginAtFromTokens
} from "./accountProfileMaintenance";
import { buildAccountRecordDraft, reconcileStatusBarSelections } from "./accountMetadata";
import { isAutoSwitchLocked, lockAutoSwitchForManualSelection } from '../presentation/workbench/autoSwitchState';
import { normalizeAccountTags } from '../domain/accountTags';
import {
  previewSharedEntry,
  resolveSharedAccountIdentity,
  restoreSharedTokens,
  toSharedAccountJson,
  normalizeEpochMs
} from "./sharedAccounts";
import {
  applySharedAccountEntry,
  createSharedImportIssue,
  previewSharedAccountsImportEntries,
  toSharedEntries
} from "./sharedAccountsImport";
import {
  countAvailableBackups,
  isFileNotFoundError,
  readLatestValidTempIndex,
  readIndexSnapshot
} from "./accountsPersistence";
import {
  isIndexHealthError,
  markUnrecoverableIndex,
  persistRecoveredIndex,
  readIndexForRecovery,
  restoreMissingIndex,
  tryRestoreFromBackups
} from "./accountsRecovery";
import { createAccountsRepositoryState } from "./accountsRepositoryState";
import {
  assertWriteAllowed,
  disposeWriteCoordinator,
  flushPendingSave,
  markPendingSave,
  markRecoveryPending,
  persistIndexWithBackups,
  readPendingOrCachedIndex
} from "./accountsWriteCoordinator";
import {
  buildCodexAuthFile,
  ensureCodexAuthFileFormat,
  getCodexHome,
  getCodexHomeStateKey,
  readAuthFile,
  writeAuthFile,
  runCodexHomeOperation
} from "../codex";
import { needsTokenRefresh, refreshTokens } from "../auth/oauth";
import { waitWithin } from "../utils/concurrency";
import { publishDashboardRealtime } from "../services/dashboardRealtime";
import { shouldSuppressDashboardNotifications } from "../utils/notificationPolicy";
import { normalizeResetCreditExpiry, normalizeResetCreditIds, normalizeUsableResetCount } from "../utils/quotaWindows";
import {
  CodexManagerAccountRecord,
  CodexManagerIndex,
  CodexManagerRestoreResult,
  CodexImportPreviewSummary,
  CodexImportResultIssue,
  CodexImportResultSummary,
  CodexIndexHealthSummary,
  CodexQuotaSummary,
  CodexTokens,
  SharedCodexManagerAccountJson
} from "../core/types";
import { fetchRemoteAccountProfile } from "../services/profile";
import { clearQuotaCacheForAccount, resetCreditsGenerationKey } from "../services/quota";
import {
  clearSubscriptionRetryPending,
  fetchSubscriptionStatus,
  markSubscriptionRetryPending,
  shouldAttemptSubscriptionRefresh,
  subscriptionMissingOrExpired
} from "../services/subscription";
import { buildAccountStorageId } from "../utils/accountIdentity";
import { extractClaims } from "../utils/jwt";
import { getQuotaIssueKind } from "../utils/quotaIssue";
import { getCodexManagerStorageRoot } from "../utils/storageRoot";
import { hasAccountRows, readAccountRow } from "./sqliteAccounts";
import {
  CrossWindowOperationBusyError,
  runCrossWindowExclusive,
  runCrossWindowJoined,
  sharedResourceKey,
  sharedReadGeneration,
  runCentralAccountOperationWithCooldown
} from "../utils/crossWindowOperations";
import { AccountError, StorageError, createError, ErrorCode } from "../core/errors";
import {
  claimCrossWindowAccount,
  isCrossWindowAccountModeEnabled,
  releaseCrossWindowAccount
} from "../services/windowAccountMode";
import { cancelCodexSessionAutoResume } from "../services/codexSessionAutoResume";
import { getSqliteStateStore, isSqliteBusy, isSqliteError, sqliteStoreForFile } from "./sqliteState";

/** 缓存失效时间 (毫秒) */
const CACHE_TTL_MS = 5000;
/** 防抖延迟 (毫秒) */
const DEBOUNCE_DELAY_MS = 100;
const ACCOUNT_SWITCH_TOKEN_REFRESH_WAIT_MS = 1500;
const MANUAL_SWITCH_TOKEN_REFRESH_WAIT_MS = 30_000;

const INDEX_FILE = "accounts-index.json";
const INDEX_TEMP_SUFFIX = ".tmp";
const INDEX_BACKUP_COUNT = 3;

/**
 * 账号存储仓库
 *
 * 提供账号数据的持久化和缓存管理
 */
/** getTokens 内存缓存 TTL（避免 Dashboard 刷新时重复读 Keychain） */
const TOKEN_CACHE_TTL_MS = 30_000;

type TokenCacheEntry = {
  tokens: CodexTokens | undefined;
  cachedAt: number;
};

export interface AccountSwitchCoordinator {
  prepareAccountSwitch(accountId: string): Promise<void>;
  completeAccountSwitch(accountId: string): Promise<void>;
  cancelAccountSwitch(accountId: string): Promise<void>;
  onAccountsMutated?(change: { addedAccountIds: string[]; removedAccountIds: string[] }): void;
  onVaultMutation?(
    reason: "account-added" | "credentials-changed" | "token-refresh-setting-changed",
    accountIds?: readonly string[]
  ): void;
  prepareAccountEnablement?(accountId: string, enabled: boolean): Promise<void>;
  completeAccountEnablement?(accountId: string, enabled: boolean): Promise<void>;
}

export class AccountsRepository {
  private readonly secretStore: SecretStore;
  private readonly indexPath: string;
  private readonly codexHomeStateKey: string;
  /** Read-only migration sources; production writes only to indexPath. */
  private readonly legacyIndexPaths: string[];
  private readonly state = createAccountsRepositoryState();
  private indexReadInFlight: Promise<CodexManagerIndex> | undefined;
  private readonly indexBases = new WeakMap<CodexManagerIndex, CodexManagerIndex>();
  /** 按账号串行化切号/刷新，避免并发刷新同一账号 token */
  private readonly switchInFlight = new Map<string, Promise<CodexManagerAccountRecord>>();
  private latestManualSwitch?: { key: string; generation: Promise<number>; operation: Promise<CodexManagerAccountRecord> };
  /** getTokens 内存缓存，减少 SecretStore/Keychain 重复读取 */
  private readonly tokenCache = new Map<string, TokenCacheEntry>();
  private readonly tokenReads = new Map<string, Promise<CodexTokens | undefined>>();
  private readonly secretSubscription: vscode.Disposable | undefined;
  private readonly stopStorageSubscription: (() => void) | undefined;
  private switchCoordinator: AccountSwitchCoordinator | undefined;
  private homeScopeMigrationPending = false;

  /** 防止重复释放 */
  private get disposed(): boolean {
    return this.state.disposed;
  }
  private cachedAccountRevision: number | undefined;
  private startupSyncTimer: NodeJS.Timeout | undefined;
  private readonly optionalProfiles = new Map<string, {
    controller: AbortController;
    result: Promise<Awaited<ReturnType<typeof fetchRemoteAccountProfile>>>;
  }>();

  /** 任何 token 写入后清空整个缓存，下次 getTokens 重新从 SecretStore 读取 */
  private invalidateTokenCache(): void {
    this.tokenReads.clear();
    if (this.tokenCache.size > 0) {
      this.tokenCache.clear();
    }
  }

  private invalidateTokenCacheForAccount(accountId: string): void {
    this.tokenCache.delete(accountId);
    this.tokenReads.delete(accountId);
  }

  constructor(context: vscode.ExtensionContext, indexPathOverride?: string, legacyDurableIndexPath?: string) {
    this.secretStore = new SecretStore(context.secrets);
    this.secretSubscription = this.secretStore.onDidChange((accountId) =>
      this.invalidateTokenCacheForAccount(accountId)
    );
    this.codexHomeStateKey = getCodexHomeStateKey();
    // Production has one cross-platform, reinstall-safe source of truth.
    // Tests must opt into another path explicitly so production can never
    // silently fall back to an extension-version-owned directory.
    this.indexPath = indexPathOverride ?? path.join(getCodexManagerStorageRoot(), INDEX_FILE);
    const codexHome = getCodexHome();
    this.legacyIndexPaths = [
      ...(legacyDurableIndexPath ? [legacyDurableIndexPath] : []),
      ...(context.extensionUri && !indexPathOverride ? [path.join(codexHome, "codex-manager", INDEX_FILE)] : [])
    ].filter((candidate, index, all) => candidate !== this.indexPath && all.indexOf(candidate) === index);
    try {
      this.stopStorageSubscription = sqliteStoreForFile(this.indexPath)?.subscribe(["accounts"], () => {
        if (!this.state.isDirty && !this.state.pendingSave) this.state.cache = null;
      });
    } catch (error) {
      this.secretSubscription?.dispose();
      throw error;
    }
  }

  get accountsIndexPath(): string {
    return this.indexPath;
  }

  /**
   * 初始化仓库
   * - 创建存储目录
   * - 同步激活账号状态
   */
  async init(options: { deferSync?: boolean } = {}): Promise<{ authSyncCompleted: boolean }> {
    try {
      await fs.mkdir(path.dirname(this.indexPath), { recursive: true, mode: 0o700 });
      await fs.chmod(path.dirname(this.indexPath), 0o700).catch(() => undefined);
    } catch (cause) {
      throw createError.storageWriteFailed(path.dirname(this.indexPath), cause);
    }

    try {
      await ensureCodexAuthFileFormat().catch((error: unknown) => {
        console.warn("[codexManager] unable to migrate the active auth.json format:", error);
      });
      if (options.deferSync) {
        return { authSyncCompleted: true };
      }
      try {
        await this.syncActiveAccountFromAuthFile();
        return { authSyncCompleted: true };
      } catch (cause) {
        // Another VS Code window may legitimately own the startup auth sync.
        // Do not fail activation in that case: the shared index remains usable,
        // and the workbench will schedule the existing deferred retry path.
        if (cause instanceof CrossWindowOperationBusyError || isSqliteBusy(cause)) {
          console.info("[codexManager] startup account auth sync is owned by another window; deferring retry");
          return { authSyncCompleted: false };
        }
        throw cause;
      }
    } catch (cause) {
      if (isIndexHealthError(cause)) {
        console.error("[codexManager] accounts index init failed:", cause);
        return { authSyncCompleted: false };
      }
      throw cause;
    }
  }

  /**
   * 清理资源
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.state.disposed = true;
    for (const entry of this.optionalProfiles.values()) entry.controller.abort();
    this.optionalProfiles.clear();
    this.stopStorageSubscription?.();
    this.secretSubscription?.dispose();
    this.invalidateTokenCache();
    if (this.startupSyncTimer) {
      clearTimeout(this.startupSyncTimer);
      this.startupSyncTimer = undefined;
    }
    // Extension updates can deactivate several hosts at once. Never perform a
    // synchronous shared-file write here: normal user actions flush before
    // returning, and losing a final debounced background snapshot is safer
    // than allowing concurrent shutdown writers to corrupt the whole vault.
    disposeWriteCoordinator(this.state);
  }

  scheduleStartupSync(onComplete: () => void, delayMs = 5_000): void {
    if (this.startupSyncTimer || this.disposed) return;
    this.startupSyncTimer = setTimeout(() => {
      this.startupSyncTimer = undefined;
      void runCentralAccountOperationWithCooldown("Deferred startup account sync", 5 * 60 * 1000, async () => {
        await this.syncActiveAccountFromAuthFile();
      })
        .then(() => {
          // Even when another window already completed the cooldown-protected
          // sync, refresh this window from the shared index.
          onComplete();
        })
        .catch((error: unknown) => {
          console.warn("[codexManager] deferred startup account sync skipped:", error);
          // Give the owning window a moment to flush the shared index, then
          // refresh this window without attempting another sync.
          const refreshTimer = setTimeout(onComplete, 1_000);
          refreshTimer.unref?.();
          if (!(error instanceof CrossWindowOperationBusyError)) {
            // A genuine failure (rather than another window owning the work)
            // can recover automatically, but never more often than the global
            // five-minute sync cooldown.
            this.scheduleStartupSync(onComplete, 5 * 60 * 1000);
          }
        });
    }, delayMs);
    this.startupSyncTimer.unref?.();
  }

  /** Persist all debounced account-index changes before a cross-window action releases its lock. */
  async flush(): Promise<void> {
    if (this.state.saveDebounceTimer) {
      clearTimeout(this.state.saveDebounceTimer);
      this.state.saveDebounceTimer = null;
    }
    await this.flushPendingSave();
    await this.state.persistChain;
  }

  /**
   * 获取所有账号列表
   */
  async listAccounts(): Promise<CodexManagerAccountRecord[]> {
    try {
      return (await this.readIndex()).accounts;
    } catch (error) {
      if (isIndexHealthError(error)) {
        return [];
      }
      throw error;
    }
  }

  /**
   * Drop this host's short-lived index cache after another VS Code window
   * replaces the shared accounts-index.json. Pending local writes always win.
   */
  invalidateCachedIndex(): void {
    if (this.state.pendingSave || this.state.isDirty) {
      return;
    }
    this.state.cache = null;
  }

  /**
   * 获取单个账号
   */
  async getAccount(accountId: string): Promise<CodexManagerAccountRecord | undefined> {
    try {
      const store = sqliteStoreForFile(this.indexPath);
      if (
        store &&
        hasAccountRows(store) &&
        !this.state.pendingSave &&
        !this.state.isDirty &&
        this.state.indexHealth.status !== "corrupted_unrecoverable"
      )
        return readAccountRow(store, accountId, this.codexHomeStateKey);
      return (await this.readIndex()).accounts.find((item) => item.id === accountId);
    } catch (error) {
      if (isIndexHealthError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async getIndexHealthSummary(): Promise<CodexIndexHealthSummary> {
    try {
      await this.readIndex();
    } catch (error) {
      if (!isIndexHealthError(error)) {
        throw error;
      }
    }

    return {
      ...this.state.indexHealth,
      availableBackups: await countAvailableBackups(this.indexPath, INDEX_BACKUP_COUNT)
    };
  }

  async restoreIndexFromLatestBackup(): Promise<CodexManagerRestoreResult> {
    const restored = await this.tryRestoreFromBackups("backup");
    if (!restored) {
      throw createError.storageIndexRecoveryFailed(this.indexPath, this.state.indexHealth.lastErrorMessage);
    }

    this.switchCoordinator?.onVaultMutation?.(
      "credentials-changed",
      restored.accounts.map((account) => account.id)
    );
    return {
      source: "backup",
      restoredCount: restored.accounts.length,
      restoredEmails: restored.accounts.map((account) => account.email)
    };
  }

  async restoreAccountsFromAuthFile(): Promise<CodexManagerRestoreResult> {
    const auth = await readAuthFile();
    if (!auth) {
      throw new AccountError("Current auth.json was not found", {
        code: ErrorCode.NOT_FOUND,
        i18nKey: "message.accountNotFound"
      });
    }

    if (!auth.tokens?.id_token || !auth.tokens.access_token) {
      throw new AccountError("Current auth.json does not include valid tokens", {
        code: ErrorCode.ACCOUNT_INVALID_DATA
      });
    }

    const restored = await this.upsertFromTokensInternal(
      {
        idToken: auth.tokens.id_token,
        accessToken: auth.tokens.access_token,
        refreshToken: auth.tokens.refresh_token,
        accountId: auth.tokens.account_id
      },
      true,
      {
        allowRecoveryWrite: true,
        persistImmediately: true,
        restoreSource: "auth_json"
      }
    );

    return {
      source: "auth_json",
      restoredCount: 1,
      restoredEmails: [restored.email]
    };
  }

  async restoreAccountsFromSharedJson(
    input: SharedCodexManagerAccountJson | SharedCodexManagerAccountJson[]
  ): Promise<CodexManagerRestoreResult> {
    let restored: CodexManagerAccountRecord[];
    try {
      restored = await this.importSharedAccountsInternal(input, {
        allowRecoveryWrite: true,
        persistImmediately: true,
        restoreSource: "shared_json"
      });
    } catch (error) {
      this.state.pendingSave = null;
      this.state.isDirty = false;
      this.state.cache = this.state.indexHealth.status === "corrupted_unrecoverable" ? null : this.state.cache;
      throw error;
    }

    return {
      source: "shared_json",
      restoredCount: restored.length,
      restoredEmails: restored.map((account) => account.email)
    };
  }

  /**
   * 获取账号的令牌
   */
  async getTokens(accountId: string, options: { bypassCache?: boolean } = {}): Promise<CodexTokens | undefined> {
    try {
      if (this.disposed) throw new Error("Account repository is closed.");
      // 内存缓存命中直接返回，避免 Dashboard 刷新时重复读 Keychain
      const cached = this.tokenCache.get(accountId);
      if (!options.bypassCache && cached && Date.now() - cached.cachedAt < TOKEN_CACHE_TTL_MS) {
        return cached.tokens;
      }

      const previousRead = !options.bypassCache && this.tokenReads.get(accountId);
      if (previousRead) return await previousRead;
      const read = this.secretStore.getTokens(accountId);
      this.tokenReads.set(accountId, read);
      try {
        const storedTokens = await read;
        if (!this.disposed && this.tokenReads.get(accountId) === read) {
          if (this.tokenCache.size >= 256) this.tokenCache.delete(this.tokenCache.keys().next().value!);
          this.tokenCache.set(accountId, { tokens: storedTokens, cachedAt: Date.now() });
        }
        return storedTokens;
      } finally {
        if (this.tokenReads.get(accountId) === read) this.tokenReads.delete(accountId);
      }
    } catch (cause) {
      throw new StorageError(`Failed to get tokens for ${accountId}`, {
        code: ErrorCode.STORAGE_SECRET_ACCESS_FAILED,
        cause
      });
    }
  }

  async refreshAccountTokens(
    accountId: string,
    options: { force?: boolean; skewSeconds?: number } = {}
  ): Promise<CodexTokens> {
    const initial = await this.getTokens(accountId, { bypassCache: true });
    if (!initial) throw createError.accountNotFound(accountId);
    return runCrossWindowJoined(
      sharedResourceKey("token-renewal-request", [accountId, toComparableTokenSnapshot(initial), options]),
      "Token refresh",
      () =>
        runCrossWindowExclusive(
          sharedResourceKey("token-renewal", accountId),
          "Token refresh",
          async () => {
            const current = await this.getTokens(accountId, { bypassCache: true });
            if (!current || !(await this.getAccount(accountId))) throw createError.accountNotFound(accountId);
            if (
              !areTokenCredentialsEqual(initial, current) ||
              (!options.force && !needsTokenRefresh(current, options.skewSeconds))
            )
              return current;
            if (!current.refreshToken) throw new Error("No refresh token is available. Reauthorize this account.");
            const refreshed = await refreshTokens(current.refreshToken, current.idToken);
            const next = { ...refreshed, accountId: refreshed.accountId ?? current.accountId };
            await this.updateTokens(accountId, next, current);
            return next;
          },
          { waitMs: 120_000 }
        )
    );
  }

  private withAccountCredentials<T>(accountId: string, task: () => Promise<T>, flush = true): Promise<T> {
    return runCrossWindowExclusive(
      sharedResourceKey("account-credentials", accountId),
      "Account credentials",
      async () => {
        this.invalidateCachedIndex();
        return flush ? this.runAndFlush(task) : task();
      },
      { waitMs: 500 }
    );
  }

  async updateTokens(
    accountId: string,
    tokens: CodexTokens,
    expectedTokens?: CodexTokens
  ): Promise<CodexManagerAccountRecord> {
    return runCodexHomeOperation(
      "Update account credentials",
      () =>
        this.withAccountCredentials(accountId, async () => {
          const index = await this.readIndex();
          const account = index.accounts.find((item) => item.id === accountId);

          if (!account) {
            throw createError.accountNotFound(accountId);
          }

          const effectiveTokens = {
            ...tokens,
            accountId: tokens.accountId ?? account.accountId
          };

          const previousTokens = await this.secretStore.getTokens(accountId);
          if (expectedTokens && (!previousTokens || !areTokenCredentialsEqual(previousTokens, expectedTokens))) {
            throw new Error("Account credentials changed during refresh. The newer credentials were preserved.");
          }
          const credentialsChanged = !previousTokens || !areTokenCredentialsEqual(previousTokens, effectiveTokens);
          await this.secretStore.setTokens(accountId, effectiveTokens);
          this.invalidateTokenCacheForAccount(accountId);
          if (credentialsChanged) clearQuotaCacheForAccount(accountId);

          let shouldWriteIndex = false;
          if (credentialsChanged) {
            account.credentialUpdatedAt = Date.now();
            account.updatedAt = account.credentialUpdatedAt;
            shouldWriteIndex = true;
          }
          if (effectiveTokens.accountId && effectiveTokens.accountId !== account.accountId) {
            account.accountId = effectiveTokens.accountId;
            account.updatedAt = Date.now();
            shouldWriteIndex = true;
          }

          if (getQuotaIssueKind(account.quotaError) === "auth") {
            account.quotaError = undefined;
            account.dismissedHealthIssueKey = undefined;
            account.updatedAt = Date.now();
            shouldWriteIndex = true;
          }

          if (account.isActive) {
            await writeAuthFile({
              ...effectiveTokens,
              accountId: account.accountId ?? effectiveTokens.accountId
            });
          }

          if (shouldWriteIndex) {
            this.writeIndex(index);
          }
          if (credentialsChanged) {
            this.switchCoordinator?.onVaultMutation?.("credentials-changed", [account.id]);
          }

          return account;
        }),
      2_000
    );
  }

  async refreshAccountProfileMetadata(accountId: string): Promise<CodexManagerAccountRecord> {
    const index = await this.readIndex();
    const account = index.accounts.find((item) => item.id === accountId);
    if (!account) {
      throw createError.accountNotFound(accountId);
    }

    const tokens = await this.getTokens(accountId);
    if (!tokens) {
      throw new AccountError(`Tokens missing for account ${account.email}`, {
        code: ErrorCode.AUTH_TOKEN_MISSING
      });
    }
    const remoteProfile = await fetchRemoteAccountProfile(tokens, {
      forceRefresh: true,
      preferredAccountName: account.accountName,
      preferredAccountStructure: account.accountStructure
    });
    if (!remoteProfile) {
      throw new AccountError(`No remote profile returned for ${account.email}`, {
        code: ErrorCode.ACCOUNT_INVALID_DATA
      });
    }

    return this.withAccountCredentials(accountId, async () => {
      const freshIndex = await this.readIndex();
      const freshAccount = freshIndex.accounts.find((item) => item.id === accountId);
      const freshTokens = await this.getTokens(accountId, { bypassCache: true });
      if (!freshAccount || !freshTokens || !areTokenCredentialsEqual(tokens, freshTokens)) {
        throw new Error("The account changed while its profile was refreshing. Refresh the account and try again.");
      }
      const profileRequestAt = remoteProfile.requestStartedAt ?? Date.now();
      if (profileRequestAt < (freshAccount.profileRequestAt ?? 0)) return freshAccount;
      freshAccount.profileRequestAt = profileRequestAt;

      if (
        applyRemoteProfileFromTokens({
          account: freshAccount,
          tokens,
          remoteProfile,
          planType: freshAccount.planType,
          allowAccountIdRepair: true
        })
      ) {
        freshAccount.updatedAt = Date.now();
        freshAccount.dismissedHealthIssueKey = undefined;
      }
      this.writeIndex(freshIndex);

      return freshAccount;
    });
  }

  async dismissHealthIssue(accountId: string, issueKey?: string): Promise<CodexManagerAccountRecord> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = dismissAccountHealthIssue(index, accountId, issueKey, Date.now());
      if (!account) {
        throw createError.accountNotFound(accountId);
      }

      this.writeIndex(index);
      return account;
    });
  }

  async previewSharedAccountsImport(
    input: SharedCodexManagerAccountJson | SharedCodexManagerAccountJson[]
  ): Promise<CodexImportPreviewSummary> {
    const entries = toSharedEntries(input);
    const existing = await this.readIndex().catch(() => createEmptyIndex());
    return previewSharedAccountsImportEntries(entries, new Set(existing.accounts.map((account) => account.id)));
  }

  /**
   * 插入或更新账号 (从令牌)
   *
   * @param tokens - 认证令牌
   * @param forceActive - 是否强制设为激活状态
   * @returns 账号记录
   */
  async upsertFromTokens(tokens: CodexTokens, forceActive = false): Promise<CodexManagerAccountRecord> {
    const recovering = (await this.getIndexHealthSummary()).status === "corrupted_unrecoverable";
    return this.upsertFromTokensInternal(
      tokens,
      forceActive,
      recovering ? { allowRecoveryWrite: true, persistImmediately: true, restoreSource: "oauth" } : undefined
    );
  }

  private async upsertFromTokensInternal(
    tokens: CodexTokens,
    forceActive = false,
    options: {
      allowRecoveryWrite?: boolean;
      fromCurrentAuth?: boolean;
      persistImmediately?: boolean;
      restoreSource?: CodexManagerRestoreResult["source"];
      addedVia?: CodexManagerAccountRecord["addedVia"];
      identityFallback?: {
        email?: string;
        accountId?: string;
        organizationId?: string;
      };
      credentialUpdatedAt?: number;
    } = {}
  ): Promise<CodexManagerAccountRecord> {
    let claims: ReturnType<typeof extractClaims>;
    try {
      claims = extractClaims(tokens.idToken, tokens.accessToken);
    } catch (error) {
      // Shared exports from older clients can contain an opaque/non-JWT ID
      // token. If the export includes its own account identity, keep the
      // import actionable instead of labeling the account invalid solely due
      // to a token format that is not needed for storage.
      if (!options.identityFallback?.email) {
        throw error;
      }
      claims = {};
    }
    const email = claims.email ?? options.identityFallback?.email;
    if (!email) {
      throw new AccountError("Unable to extract email from id_token", {
        code: ErrorCode.ACCOUNT_INVALID_DATA
      });
    }
    const claimsWithEmail = {
      ...claims,
      email,
      accountId: claims.accountId ?? tokens.accountId ?? options.identityFallback?.accountId,
      organizationId: claims.organizationId ?? options.identityFallback?.organizationId
    };

    // 异步获取远程配置，不阻塞主要流程
    const optionalProfile = options.identityFallback || options.fromCurrentAuth ? undefined : await this.readOptionalAccountProfile(tokens);
    const remoteProfile = optionalProfile?.profile;

    const id = buildAccountStorageId(claimsWithEmail.email, claimsWithEmail.accountId, claimsWithEmail.organizationId);
    const saved = await runCodexHomeOperation("Save account credentials", () =>
      this.withAccountCredentials(
        id,
        async () => {
          if (options.fromCurrentAuth) {
            const auth = await readAuthFile();
            const current = auth?.tokens ? { idToken: auth.tokens.id_token, accessToken: auth.tokens.access_token, refreshToken: auth.tokens.refresh_token, accountId: auth.tokens.account_id } : undefined;
            if (toComparableTokenSnapshot(current) !== toComparableTokenSnapshot(tokens)) throw new Error('Codex authentication changed during import. The current login was kept; retry.');
          }
          const index = options.allowRecoveryWrite ? await this.readIndexForRecovery() : await this.readIndex();
          const previousActiveId = index.currentAccountId;
          const existing = index.accounts.find((item) => item.id === id);
          const previousTokens = existing ? await this.secretStore.getTokens(id) : undefined;
          const now = Date.now();
          const account = buildAccountRecordDraft({
            storageId: id,
            claims: claimsWithEmail,
            tokens,
            existing,
            existingAccounts: index.accounts,
            remoteProfile,
            addedVia: options.addedVia ?? "oauth",
            forceActive,
            now
          });
          if (!existing || !previousTokens || !areTokenCredentialsEqual(previousTokens, tokens)) {
            account.credentialUpdatedAt = options.credentialUpdatedAt ?? now;
          }

          // 替换或添加账号
          index.accounts = index.accounts.filter((item) => item.id !== id);
          index.accounts.push(account);

          if (forceActive) {
            markActive(index, id, Date.now(), this.codexHomeStateKey);
            reconcileStatusBarSelections(index, id, previousActiveId);
          }

          // 保存令牌
          const storedTokens = {
            ...tokens,
            accountId: account.accountId ?? tokens.accountId
          };
          await this.secretStore.setTokens(id, storedTokens);
          this.invalidateTokenCache();
          if (!options.fromCurrentAuth && account.isActive && (!previousTokens || !areTokenCredentialsEqual(previousTokens, storedTokens)))
            await writeAuthFile(storedTokens);

          if (options.persistImmediately) {
            await this.persistRecoveredIndex(index, options.restoreSource ?? "shared_json");
            if (!existing) {
              this.switchCoordinator?.onAccountsMutated?.({ addedAccountIds: [id], removedAccountIds: [] });
            }
          } else if (options.allowRecoveryWrite) {
            markRecoveryPending(this.state, index);
          } else {
            this.writeIndex(index);
          }
          if (existing && (!previousTokens || !areTokenCredentialsEqual(previousTokens, storedTokens))) {
            this.switchCoordinator?.onVaultMutation?.("credentials-changed", [id]);
          }

          return account;
        },
        !options.allowRecoveryWrite || options.persistImmediately === true
      )
    );
    if (optionalProfile?.pending) this.applyDeferredAccountProfile(saved.id, tokens, optionalProfile.pending);
    return saved;
  }

  /**
   * 导入当前 auth.json
   */
  async importCurrentAuth(): Promise<CodexManagerAccountRecord> {
    const auth = await readAuthFile();
    if (!auth) {
      throw new AccountError("Current auth.json was not found", {
        code: ErrorCode.NOT_FOUND,
        i18nKey: "message.accountNotFound"
      });
    }

    if (!auth.tokens?.id_token || !auth.tokens.access_token) {
      throw new AccountError("Current auth.json does not include valid tokens", {
        code: ErrorCode.ACCOUNT_INVALID_DATA
      });
    }

    const recovering = (await this.getIndexHealthSummary()).status === "corrupted_unrecoverable";
    return this.upsertFromTokensInternal(
      {
        idToken: auth.tokens.id_token,
        accessToken: auth.tokens.access_token,
        refreshToken: auth.tokens.refresh_token,
        accountId: auth.tokens.account_id
      },
      true,
      {
        addedVia: "local",
        fromCurrentAuth: true,
        ...(recovering
          ? { allowRecoveryWrite: true, persistImmediately: true, restoreSource: "auth_json" as const }
          : {})
      }
    );
  }

  /** Inspect the active auth.json without mutating the saved account index. */
  async inspectCurrentAuth(): Promise<{ email?: string; alreadyAdded: boolean }> {
    const auth = await readAuthFile();
    if (!auth?.tokens?.id_token || !auth.tokens.access_token) {
      return { alreadyAdded: false };
    }
    try {
      const claims = extractClaims(auth.tokens.id_token, auth.tokens.access_token);
      const email = claims.email?.trim();
      if (!email) return { alreadyAdded: false };
      const id = buildAccountStorageId(email, claims.accountId ?? auth.tokens.account_id, claims.organizationId);
      const accounts = await this.listAccounts();
      return {
        email,
        alreadyAdded: accounts.some(
          (account) => account.id === id || account.email.trim().toLowerCase() === email.toLowerCase()
        )
      };
    } catch {
      return { alreadyAdded: false };
    }
  }

  async exportSharedAccounts(accountIds: string[]): Promise<SharedCodexManagerAccountJson[]> {
    const uniqueIds = Array.from(new Set(accountIds));
    if (uniqueIds.length === 0) {
      return [];
    }

    const index = await this.readIndex();
    const accounts = index.accounts.filter((account) => uniqueIds.includes(account.id));
    const sharedAccounts: SharedCodexManagerAccountJson[] = [];

    for (const account of accounts) {
      const tokens = await this.secretStore.getTokens(account.id);
      if (!tokens?.idToken || !tokens.accessToken) {
        continue;
      }

      sharedAccounts.push(toSharedAccountJson(account, tokens));
    }

    return sharedAccounts;
  }

  setAccountSwitchCoordinator(coordinator: AccountSwitchCoordinator): void {
    this.switchCoordinator = coordinator;
  }

  async exportAuthFile(accountId: string): Promise<string | undefined> {
    const account = await this.getAccount(accountId);
    if (!account) return undefined;
    const tokens = await this.secretStore.getTokens(account.id);
    if (!tokens?.idToken || !tokens.accessToken) return undefined;
    return JSON.stringify(buildCodexAuthFile(tokens), null, 2);
  }

  async importSharedAccounts(
    input: SharedCodexManagerAccountJson | SharedCodexManagerAccountJson[]
  ): Promise<CodexManagerAccountRecord[]> {
    if ((await this.getIndexHealthSummary()).status === "corrupted_unrecoverable") {
      const result = await this.restoreSharedAccountsWithSummary(input);
      if (result.successCount === 0) {
        throw new Error(result.failures[0]?.message ?? "No accounts could be recovered from the JSON input.");
      }
      return (await this.listAccounts()).filter((account) => result.importedEmails.includes(account.email));
    }
    return this.importSharedAccountsInternal(input);
  }

  async importSharedAccountsWithSummary(
    input: SharedCodexManagerAccountJson | SharedCodexManagerAccountJson[]
  ): Promise<CodexImportResultSummary> {
    if ((await this.getIndexHealthSummary()).status === "corrupted_unrecoverable") {
      return this.restoreSharedAccountsWithSummary(input);
    }
    const entries = toSharedEntries(input);
    const preview = await this.previewSharedAccountsImport(entries);
    const failures: CodexImportResultIssue[] = [];
    const importedEmails: string[] = [];
    let successCount = 0;

    for (const [index, entry] of entries.entries()) {
      try {
        const imported = await this.importSharedAccountsInternal(entry);
        const first = imported[0];
        if (!first) {
          failures.push(createSharedImportIssue(entry, index, "Import returned no account"));
          continue;
        }
        successCount += 1;
        importedEmails.push(first.email);
      } catch (error) {
        failures.push(createSharedImportIssue(entry, index, error));
      }
    }

    return {
      total: entries.length,
      successCount,
      overwriteCount: preview.overwriteCount,
      failedCount: failures.length,
      importedEmails,
      failures
    };
  }

  /** Rebuild a damaged canonical index from independently encrypted account files. */
  async restoreSharedAccountsWithSummary(
    input: SharedCodexManagerAccountJson | SharedCodexManagerAccountJson[]
  ): Promise<CodexImportResultSummary> {
    const entries = toSharedEntries(input);
    const preview = await this.previewSharedAccountsImport(entries);
    const failures: CodexImportResultIssue[] = [];
    const importedEmails: string[] = [];
    let successCount = 0;

    for (const [entryIndex, entry] of entries.entries()) {
      try {
        const imported = await this.importSharedAccountsInternal(entry, { allowRecoveryWrite: true });
        const first = imported[0];
        if (!first) {
          failures.push(createSharedImportIssue(entry, entryIndex, "Recovery returned no account"));
          continue;
        }
        successCount += 1;
        importedEmails.push(first.email);
      } catch (error) {
        failures.push(createSharedImportIssue(entry, entryIndex, error));
      }
    }

    if (successCount > 0) {
      const recovered = await this.readIndexForRecovery();
      await this.persistRecoveredIndex(recovered, "shared_json");
    }

    return {
      total: entries.length,
      successCount,
      overwriteCount: preview.overwriteCount,
      failedCount: failures.length,
      importedEmails,
      failures
    };
  }

  private async importSharedAccountsInternal(
    input: SharedCodexManagerAccountJson | SharedCodexManagerAccountJson[],
    options: {
      allowRecoveryWrite?: boolean;
      persistImmediately?: boolean;
      restoreSource?: CodexManagerRestoreResult["source"];
    } = {}
  ): Promise<CodexManagerAccountRecord[]> {
    const entries = toSharedEntries(input);
    const imported: CodexManagerAccountRecord[] = [];

    for (const entry of entries) {
      const incomingStorageId = previewSharedEntry(entry).storageId;
      if (!incomingStorageId) throw new Error("The imported account identity is missing.");
      await runCodexHomeOperation("Import account credentials", () =>
        this.withAccountCredentials(
          incomingStorageId,
          async () => {
            const restoredTokens = restoreSharedTokens(entry);
            const identityFallback = resolveSharedAccountIdentity(entry);
            const beforeImportIndex = options.allowRecoveryWrite
              ? await this.readIndexForRecovery()
              : await this.readIndex();
            const accountExistedBeforeImport = Boolean(
              incomingStorageId && beforeImportIndex.accounts.some((account) => account.id === incomingStorageId)
            );
            const previousTokens = incomingStorageId ? await this.secretStore.getTokens(incomingStorageId) : undefined;
            const credentialsChanged =
              accountExistedBeforeImport &&
              (!previousTokens || !areTokenCredentialsEqual(previousTokens, restoredTokens));
            const created = await this.upsertFromTokensInternal(restoredTokens, false, {
              allowRecoveryWrite: options.allowRecoveryWrite,
              persistImmediately: false,
              addedVia: "json",
              identityFallback,
              credentialUpdatedAt:
                normalizeEpochMs(entry.credential_updated_at) ??
                normalizeEpochMs(entry.last_used) ??
                normalizeEpochMs(entry.added_at ?? undefined)
            });
            const index = options.allowRecoveryWrite ? await this.readIndexForRecovery() : await this.readIndex();
            const account = index.accounts.find((item) => item.id === created.id);
            if (!account) throw createError.accountNotFound(created.id);

            applySharedAccountEntry(account, entry);
            // Encrypted sync intentionally omits device-local quota errors. When it
            // delivers genuinely different credentials, an auth error produced by
            // the replaced token is stale and must not keep this PC in Reauthorize.
            // Preserve quota and service errors, and do nothing for an unchanged
            // import so a still-invalid credential remains visible.
            if (credentialsChanged && getQuotaIssueKind(account.quotaError) === "auth") {
              account.quotaError = undefined;
              account.dismissedHealthIssueKey = undefined;
            }

            const storedTokens = {
              ...restoredTokens,
              accountId: account.accountId ?? restoredTokens.accountId
            };
            await this.secretStore.setTokens(account.id, storedTokens);
            this.invalidateTokenCache();
            if (account.isActive && credentialsChanged) await writeAuthFile(storedTokens);

            if (options.persistImmediately) {
              await this.persistRecoveredIndex(index, options.restoreSource ?? "shared_json");
            } else if (options.allowRecoveryWrite) {
              markRecoveryPending(this.state, index);
            } else {
              this.writeIndex(index);
            }
            imported.push({ ...account });
          },
          !options.allowRecoveryWrite || options.persistImmediately === true
        )
      );
    }

    return imported;
  }

  /**
   * 切换账号
   *
   * @param accountId - 目标账号 ID
   * @returns 切换后的账号记录
   */
  beginManualAccountSelection(): Promise<number> {
    this.latestManualSwitch = undefined;
    return sharedReadGeneration(`account:manual-selection:${this.codexHomeStateKey}`, true);
  }

  readManualAccountSelectionGeneration(): Promise<number> {
    return sharedReadGeneration(`account:manual-selection:${this.codexHomeStateKey}`);
  }

  async switchAccount(
    accountId: string,
    options: {
      forceTokenRefresh?: boolean;
      expectedActiveAccountId?: string | null;
      manual?: boolean;
      manualSelectionGeneration?: number;
      verifyBeforeCommit?: () => Promise<void>;
    } = {}
  ): Promise<CodexManagerAccountRecord> {
    const manual = options.manual ?? options.expectedActiveAccountId === undefined;
    const implicitManual = manual && options.manualSelectionGeneration === undefined;
    const share = !options.verifyBeforeCommit && !implicitManual;
    const key = JSON.stringify([accountId, options.expectedActiveAccountId, manual, options.manualSelectionGeneration]);
    const latest = this.latestManualSwitch;
    if (implicitManual && !options.verifyBeforeCommit && latest?.key === key) {
      if (await this.readManualAccountSelectionGeneration() === await latest.generation) return latest.operation;
      const generation = await this.beginManualAccountSelection();
      return this.switchAccount(accountId, { ...options, manualSelectionGeneration: generation });
    }
    const existing = share ? this.switchInFlight.get(key) : undefined;
    if (existing) return existing;
    cancelCodexSessionAutoResume();
    const selection = options.manualSelectionGeneration !== undefined ? Promise.resolve(options.manualSelectionGeneration)
      : manual ? this.beginManualAccountSelection() : this.readManualAccountSelectionGeneration();
    const operation = selection.then(async generation => {
      const verifySelection = async () => {
        if (await this.readManualAccountSelectionGeneration() !== generation) {
          throw new Error("This switch was cancelled because a newer manual account selection replaced it.");
        }
      };
      await verifySelection();
      await this.prepareSwitchTokens(accountId, manual);
      return runCrossWindowExclusive(`account:switch:${this.codexHomeStateKey}`, "Account switch", () =>
        this.withAccountCredentials(accountId, async () => {
          await verifySelection();
          this.state.cache = null;
          this.invalidateTokenCache();
          if (options.expectedActiveAccountId !== undefined) {
            const active = (await this.listAccounts()).find((candidate) => candidate.isActive)?.id ?? null;
            if (active !== options.expectedActiveAccountId)
              throw new Error("The active account changed. Automatic switching was cancelled; refresh and retry.");
          }
          if (!manual && isAutoSwitchLocked((await this.listAccounts()).find(candidate => candidate.isActive)?.id))
            throw new Error('Auto Switch is locked for the active account. Unlock it from More or wait for the lock to expire.');
          const parallelMode = isCrossWindowAccountModeEnabled();
          let previousAccountId: string | undefined;
          if (parallelMode) {
            const current = (await this.listAccounts()).find((candidate) => candidate.isActive);
            previousAccountId = current?.id;
            await claimCrossWindowAccount(accountId);
          }
          let switched: Awaited<ReturnType<AccountsRepository['switchAccountLocked']>>;
          let authChanged = false;
          let selectionSaved = false;
          try {
            await this.switchCoordinator?.prepareAccountSwitch(accountId);
            switched = await this.switchAccountLocked(accountId, options.forceTokenRefresh === true, () => {
              authChanged = true;
            }, async () => {
              await options.verifyBeforeCommit?.();
              await verifySelection();
            });
            await this.flush();
            selectionSaved = true;
            if (manual) await lockAutoSwitchForManualSelection(switched.account);
          } catch (error) {
            if (authChanged) {
              throw new Error(
                `The Codex credentials changed, but ${selectionSaved ? 'the Auto Switch lock' : 'the account selection'} could not be saved: ${error instanceof Error ? error.message : String(error)}. Check storage and the active account before retrying.`
              );
            }
            try {
              await this.switchCoordinator?.cancelAccountSwitch(accountId);
            } catch {
              void vscode.window.showWarningMessage(
                "The switch failed and its account claim could not be released. Reconnect and sync claims before retrying."
              );
            }
            if (parallelMode && previousAccountId !== accountId) {
              try {
                if (previousAccountId) await claimCrossWindowAccount(previousAccountId);
                else await releaseCrossWindowAccount(accountId);
              } catch (claimError) {
                throw new Error(`${error instanceof Error ? error.message : String(error)}. The previous account claim could not be restored: ${claimError instanceof Error ? claimError.message : String(claimError)}`);
              }
            }
            throw error;
          }
          try {
            await this.switchCoordinator?.completeAccountSwitch(accountId);
            if (parallelMode && previousAccountId && previousAccountId !== accountId) {
              await releaseCrossWindowAccount(previousAccountId);
            }
          } catch (error) {
            throw new Error(`Switched to ${switched.account.email}, but account ownership could not be confirmed: ${error instanceof Error ? error.message : String(error)}. Check the active account before retrying.`);
          }
          if (switched.keychainWarning) throw new Error(`Switched to ${switched.account.email} in Manager, but ${switched.keychainWarning}`);
          if (switched.rotate) void switched.rotate();
          return switched.account;
        }, false),
        { waitMs: manual ? 2_000 : 0 }
      );
    });
    if (implicitManual && !options.verifyBeforeCommit) this.latestManualSwitch = { key, generation: selection, operation };
    if (share) this.switchInFlight.set(key, operation);
    return operation.finally(() => {
      if (this.latestManualSwitch?.operation === operation) this.latestManualSwitch = undefined;
      if (this.switchInFlight.get(key) === operation) this.switchInFlight.delete(key);
    });
  }

  async lockAutoSwitchForManualSelection(accountId: string, generation?: number): Promise<boolean> {
    generation ??= await this.beginManualAccountSelection();
    return runCrossWindowExclusive(`account:switch:${this.codexHomeStateKey}`, 'Manual account selection', () => this.withAccountCredentials(accountId, async () => {
      if (await this.readManualAccountSelectionGeneration() !== generation) {
        throw new Error("This switch was cancelled because a newer manual account selection replaced it.");
      }
      this.invalidateCachedIndex();
      const index = await this.readIndex(), account = index.accounts.find(item => item.id === accountId);
      if (!account) throw createError.accountNotFound(accountId);
      if (!account.isActive) return false;
      await lockAutoSwitchForManualSelection(account);
      return true;
    }, false), { waitMs: 2_000 });
  }

  private async prepareSwitchTokens(accountId: string, manual: boolean): Promise<void> {
    const tokens = await this.getTokens(accountId, { bypassCache: true });
    if (!tokens || !needsTokenRefresh(tokens, 0)) return;
    if (!tokens.refreshToken)
      throw new Error("The saved credentials have expired. Reauthorize the account before switching.");
    if (manual) {
      const message = "The selected account's credentials expired. Renewing them before switching.";
      publishDashboardRealtime({ type: "dashboard:notice", level: "info", message });
      if (!shouldSuppressDashboardNotifications()) void vscode.window.showInformationMessage(message);
    }
    const renewal = this.refreshAccountTokens(accountId, { force: true });
    try {
      await waitWithin(
        renewal,
        manual ? MANUAL_SWITCH_TOKEN_REFRESH_WAIT_MS : ACCOUNT_SWITCH_TOKEN_REFRESH_WAIT_MS,
        "Account credentials are still refreshing. The account was not switched; retry in a moment."
      );
    } catch (error) {
      const latest = await this.getTokens(accountId, { bypassCache: true });
      if (latest && !needsTokenRefresh(latest, 0)) {
        return;
      }
      void renewal.catch((lateError) =>
        console.warn("[codexManager] pending switch credential refresh failed", lateError)
      );
      throw error;
    }
  }

  private async switchAccountLocked(
    accountId: string,
    forceTokenRefresh: boolean,
    onAuthWritten: () => void,
    verifyBeforeCommit: () => Promise<void>
  ): Promise<{ account: CodexManagerAccountRecord; keychainWarning?: string; rotate?: () => Promise<void> }> {
    let index = await this.readIndex();
    assertWriteAllowed(this.state);
    const account = index.accounts.find((item) => item.id === accountId);

    if (!account) {
      throw createError.accountNotFound(accountId);
    }

    const tokens = await this.getTokens(accountId);
    if (!tokens) {
      throw new AccountError(`Tokens missing for account ${account.email}`, {
        code: ErrorCode.AUTH_TOKEN_MISSING
      });
    }

    // 切号前按需刷新 token，避免写入过期 token 导致 codex 登录失败（对齐 cockpit switch_account_managed）
    const effectiveTokens = {
      ...tokens,
      accountId: account.accountId ?? tokens.accountId
    };

    let backgroundRotation: (() => Promise<void>) | undefined;
    if (needsTokenRefresh(tokens, 0)) {
      throw new Error(
        `The credentials for ${account.email} changed or expired during switching. Refresh or reauthorize the account and retry.`
      );
    } else if (forceTokenRefresh && tokens.refreshToken) {
      const accountSnapshot = account;
      // Manual switching must remain immediate. Rotate in the background after
      // the new auth file is written; updateTokens will rewrite auth.json only
      // if this account is still active when the rotation completes.
      backgroundRotation = async () => {
        try {
          await this.refreshAccountTokens(accountId, { force: true });
        } catch (error) {
          console.warn(`[codexManager] token rotation failed after switching ${accountSnapshot.email}:`, error);
          const message = `Switched to ${accountSnapshot.email}, but its token refresh failed: ${error instanceof Error ? error.message : String(error)}. Refresh or reauthorize this account if Codex cannot connect.`;
          publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
          if (!shouldSuppressDashboardNotifications()) void vscode.window.showWarningMessage(message);
        }
      };
    }

    await verifyBeforeCommit();
    const keychainWarning = await writeAuthFile(effectiveTokens);
    onAuthWritten();
    index = await this.readIndex();

    const nextAccount = switchActiveAccount(index, accountId, Date.now(), this.codexHomeStateKey);
    if (!nextAccount) {
      throw createError.accountNotFound(accountId);
    }

    this.writeIndex(index);
    return { account: nextAccount, keychainWarning, rotate: backgroundRotation };
  }

  /** Persist before redemption so crash/reconnect cannot blindly consume another credit. */
  async beginResetCreditAttempt(accountId: string, requestId: string, availableBefore: number): Promise<void> {
    if (!requestId || requestId.length > 128 || !Number.isSafeInteger(availableBefore) || availableBefore <= 0) {
      throw new Error("Invalid quota reset request metadata.");
    }
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = index.accounts.find((item) => item.id === accountId);
      if (!account) throw createError.accountNotFound(accountId);
      if (account.resetCreditAttempt)
        throw new Error("A previous reset has an unverified outcome. Refresh quota before attempting another reset.");
      account.resetCreditsGeneration = await sharedReadGeneration(resetCreditsGenerationKey(account.accountId), true);
      account.resetCreditAttempt = { requestId, attemptedAt: Date.now(), availableBefore };
      this.writeIndex(index);
      await this.flush();
    });
  }

  async completeResetCreditAttempt(accountId: string, requestId: string): Promise<void> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = index.accounts.find((item) => item.id === accountId);
      if (account?.resetCreditAttempt?.requestId !== requestId) return;
      account.resetCreditAttempt = undefined;
      this.writeIndex(index);
      await this.flush();
    });
  }

  /**
   * 移除账号
   */
  async removeAccount(accountId: string): Promise<void> {
    return runCodexHomeOperation("Remove account", () =>
      this.withAccountCredentials(accountId, async () => {
        const index = await this.readIndex();
        if (index.accounts.find((account) => account.id === accountId)?.resetCreditAttempt)
          throw new Error("Verify the pending quota reset before removing this account.");
        const account = index.accounts.find(item => item.id === accountId);
        const store = getSqliteStateStore();
        if (account && store) retainDailyUsageAccountLabel(store, accountId, account.email);
        if (!removeAccountFromIndex(index, accountId)) {
          return;
        }

        await this.secretStore.deleteTokens(accountId);
        this.invalidateTokenCache();
        clearQuotaCacheForAccount(accountId);
        this.writeIndex(index);
      })
    );
  }

  /**
   * 设置状态栏可见性
   *
   * @param accountId - 账号 ID
   * @param visible - 是否可见
   * @returns 更新后的账号记录
   */
  async setStatusBarVisibility(accountId: string, visible: boolean): Promise<CodexManagerAccountRecord> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = setStatusBarVisibilityOnIndex(index, accountId, visible, Date.now());

      if (!account) {
        throw createError.accountNotFound(accountId);
      }
      this.writeIndex(index);

      return account;
    });
  }

  /** Include or exclude a saved account from automated work on this PC only. */
  async setAccountEnabled(accountId: string, enabled: boolean): Promise<CodexManagerAccountRecord> {
    await this.switchCoordinator?.prepareAccountEnablement?.(accountId, enabled);
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = setAccountEnabledOnIndex(index, accountId, enabled, Date.now());

      if (!account) {
        throw createError.accountNotFound(accountId);
      }
      // Enablement remains local in the account index. Encrypted sync publishes
      // only the ownership registry, never this machine-specific field itself.
      this.writeIndex(index, { notifyAccountSync: false });
      await this.switchCoordinator?.completeAccountEnablement?.(accountId, enabled);
      return account;
    });
  }

  /** Apply a local safety fence without publishing a new ownership claim. */
  async setAccountEnabledFromSync(accountId: string, enabled: boolean): Promise<CodexManagerAccountRecord> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = setAccountEnabledOnIndex(index, accountId, enabled, Date.now());

      if (!account) {
        throw createError.accountNotFound(accountId);
      }
      this.writeIndex(index, { notifyAccountSync: false });
      return account;
    });
  }

  /** Set whether this PC prioritizes an account in its automatic switching queue. */
  async setAccountQueuePriority(accountId: string, queuePriority: boolean): Promise<CodexManagerAccountRecord> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = setAccountQueuePriorityOnIndex(index, accountId, queuePriority, Date.now());

      if (!account) {
        throw createError.accountNotFound(accountId);
      }
      this.writeIndex(index, { notifyAccountSync: false });
      await this.flush();
      return account;
    });
  }

  /** Enable or disable background token refresh for one account. */
  async setAccountAutoResetAllowed(accountId: string, allowed: boolean): Promise<CodexManagerAccountRecord> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = index.accounts.find(item => item.id === accountId);
      if (!account) throw createError.accountNotFound(accountId);
      account.autoResetAllowed = allowed;
      this.writeIndex(index, { notifyAccountSync: false });
      await this.flush();
      return account;
    });
  }

  async setAccountTags(accountId: string, tags: string[], expectedTags?: string[]): Promise<CodexManagerAccountRecord> {
    const next = normalizeAccountTags(tags);
    const expected = expectedTags === undefined ? undefined : normalizeAccountTags(expectedTags);
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = index.accounts.find(item => item.id === accountId);
      if (!account) throw createError.accountNotFound(accountId);
      const current = normalizeAccountTags(account.tags ?? []);
      if (JSON.stringify(current) === JSON.stringify(next)) return { ...account, tags: [...current] };
      if (expected && JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('Tags changed in another window. Close and reopen this editor before saving. Your draft has been kept.');
      account.tags = next;
      account.updatedAt = Math.max(Date.now(), account.updatedAt + 1);
      this.writeIndex(index, { notifyAccountSync: false });
      await this.flush();
      return { ...account, tags: [...next] };
    });
  }

  /** Enable or disable background token refresh for one account. */
  async setAccountTokenRefreshEnabled(accountId: string, enabled: boolean): Promise<CodexManagerAccountRecord> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const previous = index.accounts.find((item) => item.id === accountId)?.tokenRefreshEnabled === true;
      const account = setAccountTokenRefreshEnabledOnIndex(index, accountId, enabled, Date.now());
      if (!account) {
        throw createError.accountNotFound(accountId);
      }
      this.writeIndex(index);
      if (previous !== enabled) {
        this.switchCoordinator?.onVaultMutation?.("token-refresh-setting-changed", [accountId]);
      }
      return account;
    });
  }

  /**
   * 更新配额信息
   *
   * @param accountId - 账号 ID
   * @param quotaSummary - 配额摘要
   * @param quotaError - 配额错误信息
   * @param updatedTokens - 更新后的令牌
   * @param updatedPlanType - 更新后的计划类型
   * @returns 更新后的账号记录
   */
  async updateQuota(
    accountId: string,
    quotaSummary?: CodexQuotaSummary,
    quotaError?: CodexManagerAccountRecord["quotaError"],
    updatedTokens?: CodexTokens,
    updatedPlanType?: string,
    updatedSubscriptionActiveUntil?: string,
    expectedTokens?: CodexTokens
  ): Promise<CodexManagerAccountRecord> {
    const storedTokens = updatedTokens ?? (await this.secretStore.getTokens(accountId));
    const before = await this.getAccount(accountId);
    const optionalProfile = storedTokens && before && shouldAttemptRemoteProfileRepair(before, updatedPlanType ?? before.planType)
      ? await this.readOptionalAccountProfile(storedTokens) : undefined;
    const remoteProfile = optionalProfile?.profile;
    const saved = await runCodexHomeOperation(
      "Update quota credentials",
      () =>
        this.withAccountCredentials(accountId, async () => {
          const latestTokens = await this.getTokens(accountId, { bypassCache: true });
          if (
            expectedTokens &&
            (!latestTokens ||
              (!areTokenCredentialsEqual(latestTokens, expectedTokens) &&
                (!updatedTokens || !areTokenCredentialsEqual(latestTokens, updatedTokens))))
          ) {
            throw new Error("Account credentials changed while quota was loading. The outdated result was discarded.");
          }
          // Apply the quota to the latest index after optional network work finishes.
          const index = await this.readIndex();
          const account = index.accounts.find((item) => item.id === accountId);

          if (!account) {
            throw createError.accountNotFound(accountId);
          }

          const now = Date.now();
          const effectivePlanType = applyQuotaUpdate({
            account,
            quotaSummary,
            quotaError,
            updatedPlanType,
            updatedSubscriptionActiveUntil,
            now
          });
          const previousStoredAccountId = storedTokens?.accountId;
          if (storedTokens) {
            syncLoginAtFromTokens(account, storedTokens);
          }

          if (storedTokens && remoteProfile) {
            applyRemoteProfileFromTokens({
              account,
              tokens: storedTokens,
              remoteProfile,
              planType: effectivePlanType
            });
          }

          const nextStoredTokens =
            updatedTokens ?? (account.accountId !== previousStoredAccountId ? storedTokens : undefined);
          if (storedTokens && nextStoredTokens) {
            const effectiveNextTokens = {
              ...nextStoredTokens,
              accountId: account.accountId ?? storedTokens.accountId
            };
            await this.secretStore.setTokens(accountId, effectiveNextTokens);
            this.invalidateTokenCache();
            if (account.isActive) {
              await writeAuthFile(effectiveNextTokens);
            }
          }

          this.writeIndex(index);

          return account;
        }),
      500
    );
    if (optionalProfile?.pending && storedTokens) this.applyDeferredAccountProfile(accountId, storedTokens, optionalProfile.pending);
    return saved;
  }

  private async readOptionalAccountProfile(tokens: CodexTokens): Promise<{
    profile?: Awaited<ReturnType<typeof fetchRemoteAccountProfile>>;
    pending?: Promise<Awaited<ReturnType<typeof fetchRemoteAccountProfile>>>;
  }> {
    const key = toComparableTokenSnapshot(tokens);
    let entry = this.optionalProfiles.get(key);
    if (!entry) {
      if (this.disposed || this.optionalProfiles.size >= 8) return {};
      const controller = new AbortController();
      const startedAt = Date.now();
      const result = waitWithin(fetchRemoteAccountProfile(tokens, { signal: controller.signal }),
        30_000, 'Account profile refresh timed out.', controller.signal)
        .then(profile => profile ? { ...profile, requestStartedAt: profile.requestStartedAt ?? startedAt } : undefined)
        .catch(error => {
          if (!this.disposed) console.warn('[codexManager] Optional account profile refresh failed; saved account details were retained.', error);
          return undefined;
        }).finally(() => {
          controller.abort();
          if (this.optionalProfiles.get(key)?.controller === controller) this.optionalProfiles.delete(key);
        });
      entry = { controller, result };
      this.optionalProfiles.set(key, entry);
    }
    // Give a cached/fast response a short budget without cancelling slower network work.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const pending = entry.result;
      return await Promise.race([
        pending.then(profile => ({ profile })),
        new Promise<{ pending: typeof pending }>(resolve => {
          timer = setTimeout(() => resolve({ pending }), 500);
        })
      ]);
    } finally { clearTimeout(timer); }
  }

  private applyDeferredAccountProfile(accountId: string, tokens: CodexTokens,
    pending: Promise<Awaited<ReturnType<typeof fetchRemoteAccountProfile>>>): void {
    void pending.then(async remoteProfile => {
      if (!remoteProfile || this.disposed) return;
      await this.withAccountCredentials(accountId, async () => {
        if (this.disposed) return;
        const index = await this.readIndex();
        const account = index.accounts.find(item => item.id === accountId);
        const current = await this.getTokens(accountId, { bypassCache: true });
        if (!account || !current || !areTokenCredentialsEqual(tokens, current)) return;
        if (!applyRemoteProfileFromTokens({ account, tokens, remoteProfile })) return;
        account.updatedAt = Date.now();
        this.writeIndex(index);
      });
    }).catch(error => {
      if (!this.disposed) console.warn('[codexManager] Deferred profile update failed; local account changes were retained.', error);
    });
  }

  /**
   * 同步激活账号状态 (从 auth.json)
   */
  async syncActiveAccountFromAuthFile(): Promise<void> {
    await runCodexHomeOperation("Account auth sync", () =>
      this.runAndFlush(() => this.syncActiveAccountFromAuthFileInternal())
    );
  }

  private async syncActiveAccountFromAuthFileInternal(): Promise<void> {
    const auth = await readAuthFile();
    if (auth?.tokens && (!auth.tokens.id_token || !auth.tokens.access_token)) return;
    const index = await this.readIndex();
    const previousActiveId = index.currentAccountId;

    const claims = auth?.tokens ? extractClaims(auth.tokens.id_token, auth.tokens.access_token) : undefined;
    const derivedId = claims?.email
      ? buildAccountStorageId(claims.email, claims.accountId ?? auth?.tokens?.account_id, claims.organizationId)
      : undefined;
    let changed = this.homeScopeMigrationPending;
    changed = syncActiveAccountState(index, derivedId, Date.now(), this.codexHomeStateKey) || changed;
    if (derivedId && previousActiveId !== derivedId) {
      reconcileStatusBarSelections(index, derivedId, previousActiveId);
      changed = true;
    }

    if (auth?.tokens?.id_token && auth.tokens.access_token && derivedId) {
      const account = index.accounts.find((item) => item.id === derivedId);
      if (account) {
        const nextTokens: CodexTokens = {
          idToken: auth.tokens.id_token,
          accessToken: auth.tokens.access_token,
          refreshToken: auth.tokens.refresh_token,
          accountId: auth.tokens.account_id ?? claims?.accountId ?? account.accountId
        };
        const storedTokens = await this.secretStore.getTokens(derivedId);

        if (shouldSyncTokensFromAuthFile(storedTokens, nextTokens)) {
          await this.secretStore.setTokens(derivedId, nextTokens);
          this.invalidateTokenCache();
          clearQuotaCacheForAccount(derivedId);

          if (nextTokens.accountId && nextTokens.accountId !== account.accountId) {
            account.accountId = nextTokens.accountId;
          }

          if (getQuotaIssueKind(account.quotaError) === "auth") {
            account.quotaError = undefined;
            account.dismissedHealthIssueKey = undefined;
          }

          syncLoginAtFromTokens(account, nextTokens);
          account.updatedAt = Date.now();
          account.credentialUpdatedAt = account.updatedAt;
          changed = true;
          this.switchCoordinator?.onVaultMutation?.("credentials-changed", [derivedId]);
        }
      }
    }

    if (changed) {
      this.writeIndex(index);
    }
  }

  private async runAndFlush<T>(task: () => Promise<T>): Promise<T> {
    let result: T;
    try {
      result = await task();
    } catch (error) {
      try {
        await this.flush();
      } catch (flushError) {
        throw new AggregateError(
          [error, flushError],
          `${error instanceof Error ? error.message : String(error)}. Pending changes could not be saved.`
        );
      }
      throw error;
    }
    await this.flush();
    return result;
  }

  /**
   * 刷新订阅状态（对齐 cockpit refresh_subscription_state）。
   * 先调 accounts/check，不够再降级到 subscriptions。失败后 30min 回退重试。
   */
  async refreshSubscriptionState(accountId: string, force = false): Promise<void> {
    const index = await this.readIndex();
    const account = index.accounts.find((item) => item.id === accountId);
    if (!account) {
      return;
    }

    // 归一化：若当前已有有效 subscription，清除重试标记。
    // 这里不能直接返回；force=true 时仍需重新查询，才能纠正已缓存但属于其他 workspace 的有效时间。
    if (!subscriptionMissingOrExpired(account.subscriptionActiveUntil)) {
      clearSubscriptionRetryPending(account);
      this.writeIndex(index);
    }

    if (!shouldAttemptSubscriptionRefresh(account, force)) {
      return;
    }

    const tokens = await this.getTokens(accountId);
    if (!tokens?.accessToken) {
      markSubscriptionRetryPending(account, "No access token available");
      this.writeIndex(index);
      return;
    }

    const effectiveAccountId = account.accountId ?? undefined;
    const requestStartedAt = Date.now();
    let snapshotResult:
      | { planType?: string; subscriptionActiveUntil?: string; accountId?: string; requestStartedAt?: number }
      | undefined;
    let fetchError: string | undefined;
    try {
      snapshotResult = await fetchSubscriptionStatus(
        tokens.accessToken,
        effectiveAccountId,
        account.organizationId,
        account.accountName,
        account.accountStructure
      );
    } catch (error) {
      fetchError = error instanceof Error ? error.message : String(error);
    }

    // 网络返回后重读 index，避免覆盖期间其他操作（updateQuota/switchAccount）的并发修改
    return this.withAccountCredentials(accountId, async () => {
      const freshIndex = await this.readIndex();
      const freshAccount = freshIndex.accounts.find((item) => item.id === accountId);
      if (!freshAccount) {
        return;
      }

      const freshTokens = await this.getTokens(accountId, { bypassCache: true });
      if (!freshTokens || !areTokenCredentialsEqual(tokens, freshTokens)) {
        throw new Error(
          "Account credentials changed while subscription details were loading. The outdated result was discarded."
        );
      }
      const fetchedAt = snapshotResult?.requestStartedAt ?? requestStartedAt;
      if (fetchedAt < (freshAccount.subscriptionRequestAt ?? 0)) return;
      freshAccount.subscriptionRequestAt = fetchedAt;

      if (fetchError) {
        markSubscriptionRetryPending(freshAccount, fetchError);
      } else if (snapshotResult) {
        let changed = false;
        if (snapshotResult.accountId && snapshotResult.accountId !== freshAccount.accountId) {
          freshAccount.accountId = snapshotResult.accountId;
          changed = true;
        }
        if (snapshotResult.planType && snapshotResult.planType !== freshAccount.planType) {
          freshAccount.planType = snapshotResult.planType;
          changed = true;
        }
        if (
          snapshotResult.subscriptionActiveUntil &&
          snapshotResult.subscriptionActiveUntil !== freshAccount.subscriptionActiveUntil
        ) {
          freshAccount.subscriptionActiveUntil = snapshotResult.subscriptionActiveUntil;
          changed = true;
        }

        freshAccount.subscriptionQueryLastAttemptAt = Date.now();

        if (subscriptionMissingOrExpired(freshAccount.subscriptionActiveUntil)) {
          markSubscriptionRetryPending(freshAccount, "订阅接口未返回有效订阅时间");
        } else {
          clearSubscriptionRetryPending(freshAccount);
        }

        if (changed) {
          freshAccount.updatedAt = Date.now();
        }
      }

      this.writeIndex(freshIndex);
    });
  }

  /**
   * 更新重置次数快照（由后台 fetchResetCredits 拉取后调用）。
   */
  async updateResetCreditsSnapshot(
    accountId: string,
    availableCount: number,
    nextExpiresAt?: number,
    availableIds?: string[],
    requestStartedAt = Date.now(),
    generation?: number
  ): Promise<boolean> {
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = index.accounts.find((item) => item.id === accountId);
      if (!account?.quotaSummary) {
        return false;
      }
      if (requestStartedAt < Math.max(account.resetCreditsRequestAt ?? 0, account.resetCreditAttempt?.attemptedAt ?? 0))
        return false;
      if (generation !== undefined && generation < (account.resetCreditsGeneration ?? 0)) return false;
      account.resetCreditsRequestAt = requestStartedAt;
      if (generation !== undefined) account.resetCreditsGeneration = generation;
      const summary = account.quotaSummary;
      const count = normalizeUsableResetCount(availableCount);
      summary.resetCreditsAvailable = count;
      summary.resetCreditsNextExpiresAt = count > 0 ? normalizeResetCreditExpiry(nextExpiresAt) : undefined;
      summary.resetCreditsAvailableIds =
        count > 0
          ? normalizeResetCreditIds(availableIds)?.filter((id) => !summary.resetCreditsExcludedIds?.includes(id))
          : [];
      account.updatedAt = Date.now();
      this.writeIndex(index);
      return true;
    });
  }

  /** Permanently fences one provider reset credit after an ineligible response. */
  async excludeResetCredit(accountId: string, resetId: string): Promise<void> {
    const normalizedId = resetId.trim();
    if (!normalizedId) {
      return;
    }
    return this.withAccountCredentials(accountId, async () => {
      const index = await this.readIndex();
      const account = index.accounts.find((item) => item.id === accountId);
      if (!account?.quotaSummary) {
        return;
      }
      const summary = account.quotaSummary;
      const excluded = new Set(normalizeResetCreditIds(summary.resetCreditsExcludedIds) ?? []);
      if (excluded.has(normalizedId)) {
        return;
      }
      const wasAvailable =
        summary.resetCreditsAvailableIds === undefined || summary.resetCreditsAvailableIds.includes(normalizedId);
      excluded.add(normalizedId);
      summary.resetCreditsExcludedIds = Array.from(excluded);
      if (summary.resetCreditsAvailableIds) {
        summary.resetCreditsAvailableIds = summary.resetCreditsAvailableIds.filter((id) => id !== normalizedId);
      }
      summary.resetCreditsAvailable = Math.max(
        0,
        normalizeUsableResetCount(summary.resetCreditsAvailable) - Number(wasAvailable)
      );
      // The rejected credit may own the recorded earliest expiry. Without a
      // per-credit expiry map, clear it and let the next snapshot derive it.
      if (wasAvailable) summary.resetCreditsNextExpiresAt = undefined;
      account.updatedAt = Date.now();
      this.writeIndex(index);
    });
  }

  /**
   * 兼容旧调用：仅更新最近到期时间。
   */
  async updateResetCreditsExpiry(accountId: string, nextExpiresAt: number): Promise<void> {
    const index = await this.readIndex();
    const account = index.accounts.find((item) => item.id === accountId);
    if (!account?.quotaSummary) {
      return;
    }
    await this.updateResetCreditsSnapshot(
      accountId,
      account.quotaSummary.resetCreditsAvailable ?? 0,
      nextExpiresAt,
      account.quotaSummary.resetCreditsAvailableIds
    );
  }

  /**
   * 打开 Codex Home 目录
   */
  async openCodexHome(): Promise<void> {
    await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path.join(getCodexHome(), "auth.json")));
  }

  /**
   * 读取索引 (带缓存)
   */
  private async readIndex(): Promise<CodexManagerIndex> {
    if (this.disposed) throw new Error("Account repository is closed.");
    const pending =
      this.indexReadInFlight ??
      this.readIndexInternal()
        .then((index) => {
          if (this.disposed) throw new Error("Account repository is closed.");
          if (scopeActiveAccountState(index, this.codexHomeStateKey)) {
            this.homeScopeMigrationPending = true;
          }
          return index;
        })
        .finally(() => {
          if (this.indexReadInFlight === pending) this.indexReadInFlight = undefined;
        });
    this.indexReadInFlight = pending;
    const index = cloneIndex(await pending);
    this.indexBases.set(index, cloneIndex(index));
    return index;
  }

  private async readIndexInternal(): Promise<CodexManagerIndex> {
    if (this.state.indexHealth.status === "corrupted_unrecoverable") {
      throw createError.storageWriteBlocked("Accounts index is corrupted and must be restored before continuing.");
    }

    const store = sqliteStoreForFile(this.indexPath);
    if (store) {
      const revision = store.revision("accounts");
      if (revision !== this.cachedAccountRevision) this.state.cache = null;
      this.cachedAccountRevision = revision;
    }
    const cached = readPendingOrCachedIndex(this.state, CACHE_TTL_MS);
    if (cached) {
      return cached;
    }

    try {
      const snapshot = await readIndexSnapshot(this.indexPath);
      if (this.disposed) throw new Error("Account repository is closed.");
      if (sqliteStoreForFile(this.indexPath)) this.state.persistedIndex = cloneIndex(snapshot);
      this.state.cache = {
        data: snapshot,
        timestamp: Date.now()
      };
      this.state.indexHealth = {
        ...this.state.indexHealth,
        status: this.state.indexHealth.status === "restored_from_backup" ? "restored_from_backup" : "healthy",
        availableBackups: await countAvailableBackups(this.indexPath, INDEX_BACKUP_COUNT)
      };
      return cloneIndex(snapshot);
    } catch (cause) {
      if (this.disposed) throw cause;
      if (sqliteStoreForFile(this.indexPath) && isSqliteError(cause)) throw cause;
      if (isFileNotFoundError(cause)) {
        if (sqliteStoreForFile(this.indexPath)) this.state.persistedIndex = createEmptyIndex();
        const interrupted = await readLatestValidTempIndex(this.indexPath, INDEX_TEMP_SUFFIX);
        const legacy = interrupted ? undefined : await this.readLegacyIndex();
        const migrated = interrupted ?? legacy?.index;
        if (migrated) {
          let persisted = false;
          try {
            await persistIndexWithBackups({
              state: this.state,
              indexPath: this.indexPath,
              index: migrated,
              tempSuffix: INDEX_TEMP_SUFFIX,
              backupCount: INDEX_BACKUP_COUNT
            });
            persisted = true;
          } catch (restoreError) {
            console.warn(
              "[codexManager] restored account metadata in memory; canonical index write failed:",
              restoreError
            );
          }
          if (persisted && legacy && !sqliteStoreForFile(this.indexPath)) {
            await fs.unlink(legacy.filePath).catch((error) => {
              if (!isFileNotFoundError(error)) {
                console.warn(
                  `[codexManager] migrated legacy index could not be removed from ${legacy.filePath}:`,
                  error
                );
              }
            });
          }
          this.state.cache = { data: cloneIndex(migrated), timestamp: Date.now() };
          this.state.indexHealth = { ...this.state.indexHealth, status: "healthy" };
          return cloneIndex(migrated);
        }
        return restoreMissingIndex(this.state, this.indexPath, INDEX_BACKUP_COUNT);
      }

      console.error("[codexManager] failed to read accounts index, attempting recovery:", cause);
      const interrupted = await readLatestValidTempIndex(this.indexPath, INDEX_TEMP_SUFFIX);
      if (interrupted) {
        await this.persistRecoveredIndex(interrupted, "backup");
        return cloneIndex(interrupted);
      }
      const restored = await this.tryRestoreFromBackups("backup", cause);
      if (restored) {
        return cloneIndex(restored);
      }

      return markUnrecoverableIndex({
        state: this.state,
        indexPath: this.indexPath,
        backupCount: INDEX_BACKUP_COUNT,
        cause
      });
    }
  }

  private async readIndexForRecovery(): Promise<CodexManagerIndex> {
    return readIndexForRecovery(this.state, async () => this.readIndex());
  }

  /**
   * 写入索引 (带防抖)
   */
  private writeIndex(index: CodexManagerIndex, options: { notifyAccountSync?: boolean } = {}): void {
    assertWriteAllowed(this.state);
    const base = this.indexBases.get(index);
    const current = this.state.pendingSave ?? this.state.cache?.data;
    if (base && current) index = mergeAccountsIndexChanges(base, index, current, this.codexHomeStateKey);
    this.homeScopeMigrationPending = false;
    const previousIndex = this.state.pendingSave ?? this.state.cache?.data;
    const previousIds = new Set(previousIndex?.accounts.map((account) => account.id) ?? []);
    const nextIds = new Set(index.accounts.map((account) => account.id));
    if (options.notifyAccountSync !== false) {
      this.switchCoordinator?.onAccountsMutated?.({
        addedAccountIds: [...nextIds].filter((accountId) => !previousIds.has(accountId)),
        removedAccountIds: [...previousIds].filter((accountId) => !nextIds.has(accountId))
      });
    }
    markPendingSave(this.state, index, sqliteStoreForFile(this.indexPath) ? 0 : DEBOUNCE_DELAY_MS, () => {
      void this.flushPendingSave();
    });
  }

  private async flushPendingSave(): Promise<void> {
    await flushPendingSave(this.state, async (index) => this.persistIndex(index));
  }

  private async persistIndex(index: CodexManagerIndex): Promise<void> {
    await persistIndexWithBackups({
      state: this.state,
      indexPath: this.indexPath,
      index,
      tempSuffix: INDEX_TEMP_SUFFIX,
      backupCount: INDEX_BACKUP_COUNT,
      activeCodexHomeKey: this.codexHomeStateKey
    });
  }

  private async readLegacyIndex(): Promise<{ index: CodexManagerIndex; filePath: string } | undefined> {
    for (const legacyPath of this.legacyIndexPaths) {
      try {
        return { index: await readIndexSnapshot(legacyPath), filePath: legacyPath };
      } catch (error) {
        if (!isFileNotFoundError(error)) {
          console.warn(`[codexManager] legacy account metadata could not be migrated from ${legacyPath}:`, error);
        }
      }
    }
    return undefined;
  }

  private async persistRecoveredIndex(
    index: CodexManagerIndex,
    source: CodexManagerRestoreResult["source"]
  ): Promise<void> {
    await persistRecoveredIndex({
      state: this.state,
      index,
      source,
      indexPath: this.indexPath,
      tempSuffix: INDEX_TEMP_SUFFIX,
      backupCount: INDEX_BACKUP_COUNT
    });
  }

  private async tryRestoreFromBackups(
    source: CodexManagerRestoreResult["source"],
    originalError?: unknown
  ): Promise<CodexManagerIndex | undefined> {
    return tryRestoreFromBackups({
      state: this.state,
      indexPath: this.indexPath,
      backupCount: INDEX_BACKUP_COUNT,
      tempSuffix: INDEX_TEMP_SUFFIX,
      source,
      originalError
    });
  }
}

function shouldSyncTokensFromAuthFile(current: CodexTokens | undefined, next: CodexTokens): boolean {
  return toComparableTokenSnapshot(current) !== toComparableTokenSnapshot(next);
}

function toComparableTokenSnapshot(tokens: CodexTokens | undefined): string {
  if (!tokens) {
    return "";
  }

  return JSON.stringify({
    idToken: tokens.idToken ?? "",
    accessToken: tokens.accessToken ?? "",
    refreshToken: tokens.refreshToken ?? "",
    accountId: tokens.accountId ?? ""
  });
}

function areTokenCredentialsEqual(left: CodexTokens, right: CodexTokens): boolean {
  return (
    left.idToken === right.idToken &&
    left.accessToken === right.accessToken &&
    (left.refreshToken ?? "") === (right.refreshToken ?? "") &&
    (left.accountId ?? "") === (right.accountId ?? "")
  );
}

/**
 * 协调状态栏选择
 */
