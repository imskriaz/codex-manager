import { isAutoSwitchLocked } from "../../presentation/workbench/autoSwitchState";
import { clearApiAccountSelection, importCurrentApiAccounts, refreshApiAccounts } from '../../services/apiAccounts';
import { runAccountBatch } from "./batch";
import * as path from "path";
import * as vscode from "vscode";
import { loginWithOAuth } from "../../auth";
import { getCodexHome } from "../../codex";
import { getErrorMessage } from "../../core";
import { CodexManagerAccountRecord, SharedCodexManagerAccountJson } from "../../core/types";
import { AccountsRepository } from "../../storage";
import { buildAccountStorageId } from "../../utils/accountIdentity";
import { extractClaims } from "../../utils/jwt";
import { waitWithin } from "../../utils/concurrency";
import { needsWindowReloadForAccount } from "../../presentation/workbench/windowRuntimeAccount";
import { getCommandCopy, getLanguage, logNetworkEvent, resolveLongQuotaLabel, t } from "../../utils";
import { getAutoRefreshMinutes, getCodexManagerConfiguration } from "../../infrastructure/config/extensionSettings";
import { wasAccountQuotaCheckedWithin } from "../../services/quotaCheckCoordination";
import { openDetailsPanel } from "../../ui";
import { openQuotaSummaryPanel } from "../../ui/quotaSummary";
import { redeemAccountResetCredit } from "./resetCreditRedemption";
import {
  RefreshView,
  formatAccountToastLabel,
  maybeAutoSwitchForActiveQuota,
  maybeWarnForActiveQuota,
  refreshImportedAccountQuota,
  refreshSingleQuota,
  refreshSingleQuotaSafely
} from "./quota";
import { compareCodexManagerAccountAutoQueueOrder, getAccountAutoQueuePolicy } from "./autoQueueOrder";
import {
  autoReloadWindowForAccount,
  handleCodexAppRestartPreference,
  promptWindowReloadForAccount
} from "./switchEffects";
import { activateQueuedAccountIfCurrentMissing } from "./queuedAccountActivation";
import { shouldSuppressDashboardNotifications } from "../../utils/notificationPolicy";
import { publishDashboardRealtime } from "../../services/dashboardRealtime";
import type { DashboardBatchResult } from "../../domain/dashboard/types";

export type SwitchAccountCommandResult = {
  status: "switched" | "already-active" | "cancelled";
  account?: Pick<CodexManagerAccountRecord, "id" | "email">;
  reloadNeeded?: boolean;
  reloaded?: boolean;
};

export class AccountsCommandService {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly repo: AccountsRepository,
    private readonly view: RefreshView,
    private readonly canRefreshAccount: (accountId: string) => boolean = () => true,
    private readonly syncAccountChange?: () => Promise<boolean | undefined>,
    private readonly canAutomateAccount: (accountId: string) => boolean = canRefreshAccount,
    private readonly enableRescueForManualSwitch?: (passphrase: string) => Promise<boolean>
  ) {}

  async addAccount(): Promise<void> {
    const copy = getCommandCopy();
    try {
      logNetworkEvent("account.add", { step: "started" });
      await this.withProgress(
        copy.progressAddAccount,
        async (_progress, cancellationToken) => {
          const tokens = await loginWithOAuth(cancellationToken);
          logNetworkEvent("account.add", {
            step: "oauth-complete",
            hasRefreshToken: Boolean(tokens.refreshToken),
            accountId: tokens.accountId
          });
          const account = await this.repo.upsertFromTokens(tokens, false);
          logNetworkEvent("account.add", {
            step: "account-upserted",
            storedAccountId: account.accountId,
            organizationId: account.organizationId,
            email: account.email,
            planType: account.planType,
            accountName: account.accountName,
            accountStructure: account.accountStructure
          });
          const result = await refreshImportedAccountQuota(this.repo, account.id);
          const queuedActivation = await activateQueuedAccountIfCurrentMissing(this.repo, this.canAutomateAccount);
          if (queuedActivation.status === "activated") {
            this.view.markObservedAuthIdentity?.(queuedActivation.account.id);
          }
          this.view.refresh();
          logNetworkEvent("account.add", {
            step: "initial-refresh-finished",
            accountId: account.id,
            quotaOk: !result.error,
            quotaError: result.error?.message
          });

          const activationSuffix = formatQueuedActivationSuffix(queuedActivation);
          if (result.error || queuedActivation.status === "failed") {
            const message = result.error
              ? copy.addedButQuotaFailed(account.email, result.error.message)
              : copy.addedAndRefreshed(account.email);
            void vscode.window.showWarningMessage(`${message}${activationSuffix}`);
          } else {
            void vscode.window.showInformationMessage(`${copy.addedAndRefreshed(account.email)}${activationSuffix}`);
          }
        },
        { cancellable: true }
      );
    } catch (error) {
      if (isOauthCancelled(error)) {
        logNetworkEvent("account.add", {
          step: "cancelled",
          message: getErrorMessage(error)
        });
        throw error;
      }
      logNetworkEvent("account.add", {
        step: "failed",
        message: getErrorMessage(error)
      });
      throw error;
    }
  }

  async importCurrentAuth(): Promise<void> {
    const apiAccounts = await importCurrentApiAccounts(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
    if (apiAccounts.length) {
      this.view.refresh();
      void vscode.window.showInformationMessage(`Imported ${apiAccounts.length} API account${apiAccounts.length === 1 ? '' : 's'}. The first account for each provider is selected automatically; use the account controls to switch. Refresh verifies the key.`);
      return;
    }
    const copy = getCommandCopy();
    await this.withProgress(copy.progressImportCurrent, async () => {
      const account = await this.repo.importCurrentAuth();
      clearApiAccountSelection('openai');
      this.view.markObservedAuthIdentity?.(account.id);
      const result = await refreshImportedAccountQuota(this.repo, account.id);
      this.view.refresh();
      await promptWindowReloadForAccount(account);
      if (result.error) {
        void vscode.window.showWarningMessage(copy.importedButQuotaFailed(account.email, result.error.message));
      } else {
        void vscode.window.showInformationMessage(copy.importedAndRefreshed(account.email));
      }
    });
  }

  async reauthorizeAccount(item?: CodexManagerAccountRecord): Promise<void> {
    const copy = getCommandCopy();
    const account = item ?? (await this.pickAccount(copy.pickRefreshAccount));
    if (!account) {
      void vscode.window.showInformationMessage("Reauthorization cancelled.");
      return;
    }

    await this.withProgress(
      copy.progressAddAccount,
      async (_progress, cancellationToken) => {
        const tokens = await loginWithOAuth(cancellationToken);
        const claims = extractClaims(tokens.idToken, tokens.accessToken);
        const authorizedId = claims.email
          ? buildAccountStorageId(claims.email, claims.accountId ?? tokens.accountId, claims.organizationId)
          : undefined;

        if (!authorizedId || authorizedId !== account.id) {
          void vscode.window.showWarningMessage(
            `Authorized account does not match ${account.email}. No changes were applied.`
          );
          return;
        }

        const updated = await this.repo.updateTokens(account.id, {
          ...tokens,
          accountId: tokens.accountId ?? account.accountId
        });
        if (account.isActive) {
          this.view.markObservedAuthIdentity?.(updated.id);
        }

        const result = await refreshImportedAccountQuota(this.repo, updated.id);
        const queuedActivation = await activateQueuedAccountIfCurrentMissing(this.repo, this.canAutomateAccount);
        if (queuedActivation.status === "activated") {
          this.view.markObservedAuthIdentity?.(queuedActivation.account.id);
        }
        this.view.refresh();

        // Publish the account change after local validation/profile refresh.
        // The sync manager includes credentials only when the separate full
        // cross-PC account-sync setting is enabled.
        let synced: boolean | undefined;
        if (this.syncAccountChange) {
          try {
            synced = await waitWithin(this.syncAccountChange(), 500, "Cross-PC sync is still pending. Run Sync later to verify it.");
          } catch (error) {
            synced = false;
            console.warn("[codexManager] reauthorization sync did not complete", error);
          }
        }

        if (result.error) {
          const syncSuffix =
            synced === false ? " Cross-PC sync could not be completed; run Sync Cross-PC Claims Now to retry." : "";
          void vscode.window.showWarningMessage(
            `${copy.importedButQuotaFailed(updated.email, result.error.message)}${syncSuffix}${formatQueuedActivationSuffix(queuedActivation)}`
          );
          return;
        }

        if (synced === false) {
          void vscode.window.showWarningMessage(
            `${copy.importedAndRefreshed(updated.email)} Cross-PC sync could not be completed; run Sync Cross-PC Claims Now to retry.${formatQueuedActivationSuffix(queuedActivation)}`
          );
          return;
        }

        if (queuedActivation.status === "failed") {
          void vscode.window.showWarningMessage(
            `${copy.importedAndRefreshed(updated.email)}${formatQueuedActivationSuffix(queuedActivation)}`
          );
          return;
        }

        if (account.isActive && needsWindowReloadForAccount(updated.id)) {
          await promptWindowReloadForAccount(updated);
          return;
        }

        void vscode.window.showInformationMessage(copy.importedAndRefreshed(updated.email));
      },
      { cancellable: true }
    );
  }

  async switchAccount(item?: CodexManagerAccountRecord): Promise<SwitchAccountCommandResult> {
    const copy = getCommandCopy();
    const picked = item ?? (await this.pickSwitchAccount(copy.pickActivateAccount));
    const account = picked ? await this.repo.getAccount(picked.id) : undefined;
    if (picked && !account) {
      throw new Error("That account no longer exists. Refresh the account list and try again.");
    }
    if (!account) {
      void vscode.window.showInformationMessage("Switch account cancelled.");
      return { status: "cancelled" };
    }

    const generation = await this.repo.beginManualAccountSelection?.();
    const alreadyActive = account.isActive && (generation === undefined
      ? await this.repo.lockAutoSwitchForManualSelection?.(account.id)
      : await this.repo.lockAutoSwitchForManualSelection(account.id, generation)) !== false;
    if (alreadyActive && isAutoSwitchLocked(account.id)) {
      void vscode.window.showWarningMessage("Auto Switch is locked for 15 minutes. Unlock it from More to resume earlier.");
    }
    if (alreadyActive && !needsWindowReloadForAccount(account.id)) {
      void vscode.window.showInformationMessage(copy.alreadyActive(formatAccountToastLabel(account)));
      clearApiAccountSelection('openai');
      this.view.refresh();
      return { status: "already-active", account };
    }

    if (!this.canRefreshAccount(account.id)) {
      const passphrase = await vscode.window.showInputBox({
        title: "Switch claimed account",
        prompt: "Enter the shared password to enable Rescue on this PC and switch the claimed account.",
        password: true,
        ignoreFocusOut: true
      });
      if (!passphrase) {
        void vscode.window.showInformationMessage("Claimed account switch cancelled.");
        return { status: "cancelled" };
      }
      if (!this.enableRescueForManualSwitch || !(await this.enableRescueForManualSwitch(passphrase))) {
        throw new Error("The claimed account was not switched. Check the shared password and try again.");
      }
    }

    if (!alreadyActive) {
      try {
        await this.withProgress(copy.progressSwitch(account.email), async () => {
          await this.repo.switchAccount(account.id, {
            forceTokenRefresh: account.tokenRefreshEnabled === true,
            ...(generation !== undefined ? { manualSelectionGeneration: generation } : {})
          });
        });
      } catch (error) {
        this.view.refresh();
        throw error;
      }
    }
    if (!alreadyActive && isAutoSwitchLocked(account.id)) {
      void vscode.window.showWarningMessage("Auto Switch is locked for 15 minutes. Unlock it from More to resume earlier.");
    }
    this.view.markObservedAuthIdentity?.(account.id);

    void handleCodexAppRestartPreference({ allowManualPrompt: true });
    clearApiAccountSelection('openai');
    const reloadNeeded = needsWindowReloadForAccount(account.id);
    this.view.refresh();
    let reloaded = false;
    if (!shouldSuppressDashboardNotifications()) {
      try {
        if (reloadNeeded) {
          void vscode.window.showInformationMessage(`Switched to ${account.email}. Reloading Codex…`);
          reloaded = await autoReloadWindowForAccount(account.id, false);
        } else {
          reloaded = await autoReloadWindowForAccount(account.id, false);
        }
      } catch (error) {
        throw new Error(
          `Switched to ${account.email}, but VS Code could not reload: ${getErrorMessage(error)}. Run Developer: Reload Window to finish applying the account.`
        );
      }
    }
    if (!reloadNeeded) {
      void vscode.window.showInformationMessage(`Switched to ${account.email}.`);
    }
    return { status: "switched", account, reloadNeeded, reloaded };
  }

  async autoSelectAccount(): Promise<void> {
    await maybeAutoSwitchForActiveQuota(this.repo, this.view, {
      userInitiated: true
    });
  }

  async consumeResetCredit(item?: CodexManagerAccountRecord): Promise<void> {
    const picked = item ?? (await this.pickAccount("Select an account to reset"));
    if (!picked) {
      void vscode.window.showInformationMessage("Quota reset cancelled.");
      return;
    }
    const account = await this.repo.getAccount(picked.id);
    if (!account) {
      throw new Error("That account no longer exists. Refresh the account list and try again.");
    }
    const available = account.quotaSummary?.resetCreditsAvailable ?? 0;
    if (available <= 0) {
      throw new Error(`No reset credits available for ${account.email}`);
    }

    const confirm = await vscode.window.showWarningMessage(
      `Reset the rate limit for ${account.email}? You have ${available} reset${available === 1 ? "" : "s"} available.`,
      { modal: true },
      "Reset Rate Limit"
    );
    if (confirm !== "Reset Rate Limit") {
      void vscode.window.showInformationMessage("Quota reset cancelled.");
      return;
    }
    const redeemed = await redeemAccountResetCredit(this.repo, account.id, undefined, async () => {
      const refreshed = await refreshSingleQuota(this.repo, this.view, account.id, {
        announce: false,
        warnQuota: false,
        refreshView: true,
        forceRefresh: true,
        reconcileResetAttempt: false
      });
      if (refreshed.error || refreshed.skipped)
        throw new Error("Reset was submitted, but quota refresh failed. Refresh quota before retrying.");
      return refreshed;
    });
    if (!redeemed)
      throw new Error(
        "Quota reset cancelled because the account or reset credit changed. Refresh quota and try again."
      );
    void vscode.window.showInformationMessage(`Quota reset verified for ${account.email}.`);
  }

  async refreshQuota(item?: CodexManagerAccountRecord) {
    const copy = getCommandCopy();
    const account = item ?? (await this.pickAccount(copy.pickRefreshAccount));
    if (!account) {
      void vscode.window.showInformationMessage("Quota refresh cancelled.");
      return;
    }
    const result = await refreshSingleQuota(this.repo, this.view, account.id, { warnQuota: false });
    if (!result.error && !result.skipped) this.evaluateQuotaAutomation();
    return result;
  }

  async refreshAllQuotas(options?: {
    silent?: boolean;
    forceRefresh?: boolean;
    excludeCurrent?: boolean;
    respectQuotaCheckGap?: boolean;
  }): Promise<DashboardBatchResult | undefined> {
    const copy = getCommandCopy();
    const allAccounts = await this.repo.listAccounts();
    const currentId = options?.excludeCurrent ? allAccounts.find((account) => account.isActive)?.id : undefined;
    const respectQuotaCheckGap = options?.silent && options.respectQuotaCheckGap !== false;
    const quotaCheckGapMs = getAutoRefreshMinutes() * 60_000;
    const accountEligibility = options?.silent ? this.canAutomateAccount : this.canRefreshAccount;
    const accounts = (options?.silent ? allAccounts.filter((account) => account.enabled !== false) : allAccounts)
      .filter((account) => account.id !== currentId)
      .filter((account) => canIncludeInRefreshAll(account, accountEligibility))
      .filter(
        (account) =>
          !respectQuotaCheckGap ||
          quotaCheckGapMs <= 0 ||
          (!wasAccountQuotaCheckedWithin(account, quotaCheckGapMs) &&
            !(typeof account.lastQuotaAt === "number" && Date.now() - account.lastQuotaAt < quotaCheckGapMs))
      );
    let batchResult: DashboardBatchResult = { kind: "batch_refresh", successCount: 0, failedCount: 0, failures: [] };
    const refreshAll = async (progress?: vscode.Progress<{ message?: string; increment?: number }>) => {
      const apiRefresh = refreshApiAccounts(undefined, respectQuotaCheckGap ? quotaCheckGapMs : 0);
      batchResult = await runAccountBatch(this.repo, accounts.map(account => account.id), async id => {
        if (options?.silent) {
          const refreshed = await refreshSingleQuotaSafely(this.repo, this.view, id, {
            allowTokenRefresh: true, forceRefresh: options.forceRefresh, skipDisabled: true, canUseAccount: this.canAutomateAccount
          });
          if (!refreshed) throw new Error('Quota refresh could not be verified.');
          if (vscode.env.appHost === 'node') {
            await maybeAutoSwitchForActiveQuota(this.repo, this.view, { source: "all-accounts-quota-sweep", canUseAccount: this.canAutomateAccount, verifiedOnly: true });
          }
          return;
        }
        const result = await refreshSingleQuota(this.repo, this.view, id, {
          announce: false, forceRefresh: options?.forceRefresh ?? true, refreshView: false, warnQuota: false
        });
        if (result.error || result.skipped) throw new Error(result.error?.message ?? "Quota refresh was skipped.");
        if (vscode.env.appHost === 'node') {
          await maybeAutoSwitchForActiveQuota(this.repo, this.view, { source: "all-accounts-quota-sweep", canUseAccount: this.canAutomateAccount, verifiedOnly: true });
        }
      }, {
        kind: "batch_refresh", background: options?.silent,
        onStart: (id, started, total) => progress?.report({ message: copy.refreshingStep(started, total, accounts.find(account => account.id === id)?.email ?? id) }),
        onComplete: () => this.view.refresh()
      });
      const apiResult = await apiRefresh;
      batchResult.successCount += apiResult.successCount;
      batchResult.failedCount += apiResult.failedCount;
      batchResult.failures.push(...apiResult.failures);
    };

    if (options?.silent) {
      await refreshAll();
    } else {
      await this.withProgress(copy.progressRefreshAll, refreshAll);
    }

    const { successCount: success, failedCount: failed } = batchResult;
    this.view.refresh();
    if (options?.silent) {
      const switched = await maybeAutoSwitchForActiveQuota(this.repo, this.view, { source: "background-quota-sweep-finished", canUseAccount: this.canAutomateAccount });
      if (!switched) await maybeWarnForActiveQuota(this.repo);
    } else this.evaluateQuotaAutomation();
    if (!options?.silent) {
      const message = failed > 0 ? copy.refreshAllSummary(success, failed) : copy.refreshedCount(success);
      if (failed > 0) {
        void vscode.window.showWarningMessage(message);
      } else {
        void vscode.window.showInformationMessage(message);
      }
      return batchResult;
    }
    return undefined;
  }

  private evaluateQuotaAutomation(): void {
    void maybeAutoSwitchForActiveQuota(this.repo, this.view, { source: "manual-quota-refresh-finished" }).then(async (switched) => {
      if (!switched) await maybeWarnForActiveQuota(this.repo);
    }).catch((error: unknown) => {
      const message = `Quota refresh finished, but automatic account selection failed: ${getErrorMessage(error)}`;
      publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
      if (!shouldSuppressDashboardNotifications()) void vscode.window.showWarningMessage(message);
    });
  }

  async removeAccount(item?: CodexManagerAccountRecord): Promise<void> {
    const copy = getCommandCopy();
    const account = item ?? (await this.pickAccount(copy.pickRemoveAccount));
    if (!account) {
      void vscode.window.showInformationMessage("Account removal cancelled.");
      return;
    }

    const confirmed = await vscode.window.showWarningMessage(
      copy.confirmRemove(account.email),
      { modal: true },
      copy.remove
    );
    if (confirmed !== copy.remove) {
      void vscode.window.showInformationMessage("Account removal cancelled.");
      return;
    }

    await this.repo.removeAccount(account.id);
    this.view.refresh();
    void vscode.window.showInformationMessage(`Removed account ${formatAccountToastLabel(account)}.`);
  }

  async toggleStatusBarAccount(item?: CodexManagerAccountRecord): Promise<void> {
    const copy = getCommandCopy();
    const account = item ?? (await this.pickAccount(copy.pickStatusAccount));
    if (!account) {
      void vscode.window.showInformationMessage("Status bar change cancelled.");
      return;
    }

    if (account.isActive) {
      void vscode.window.showInformationMessage(copy.activeAlwaysInStatus);
      return;
    }

    try {
      const updated = await this.repo.setStatusBarVisibility(account.id, !account.showInStatusBar);
      this.view.refresh();
      const accountLabel = formatAccountToastLabel(updated);
      void vscode.window.showInformationMessage(
        updated.showInStatusBar ? copy.addedToStatus(accountLabel) : copy.removedFromStatus(accountLabel)
      );
    } catch (error) {
      void vscode.window.showWarningMessage(getErrorMessage(error));
      throw error;
    }
  }

  async toggleAccountEnabled(item?: CodexManagerAccountRecord): Promise<void> {
    const account = item ?? (await this.pickAccount("Pick an account to enable or disable"));
    if (!account) {
      void vscode.window.showInformationMessage("Account change cancelled.");
      return;
    }

    try {
      await this.repo.setAccountEnabled(account.id, account.enabled === false);
      this.view.refresh();
      const syncEnabled = getCodexManagerConfiguration().get<boolean>("encryptedSyncEnabled", false);
      void vscode.window.showInformationMessage(
        syncEnabled ? "Account updated. Encrypted sync is queued." : "Account updated."
      );
    } catch (error) {
      void vscode.window.showWarningMessage(getErrorMessage(error));
      throw error;
    }
  }

  async openDetails(item?: CodexManagerAccountRecord): Promise<void> {
    const copy = getCommandCopy();
    const account = item ?? (await this.pickAccount(copy.pickInspectAccount));
    if (!account) {
      void vscode.window.showInformationMessage("Open account details cancelled.");
      return;
    }

    openDetailsPanel(this.context, this.repo, account);
  }

  async openCodexHome(): Promise<void> {
    const codexHome = getCodexHome();
    await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path.join(codexHome, "auth.json")));
    void vscode.window.showInformationMessage("Opened Codex auth file location.");
  }

  async showQuotaSummary(): Promise<void> {
    await openQuotaSummaryPanel(this.context, this.repo);
  }

  async restoreAccountsFromBackup(): Promise<void> {
    const translate = t();
    try {
      const restored = await this.repo.restoreIndexFromLatestBackup();
      this.view.refresh();
      void vscode.window.showInformationMessage(
        translate("message.restoreFromBackupSuccess", {
          count: restored.restoredCount
        })
      );
    } catch (error) {
      void vscode.window.showErrorMessage(
        translate("message.restoreFromBackupFailed", {
          message: getErrorMessage(error)
        })
      );
      throw error;
    }
  }

  async restoreAccountsFromAuthJson(): Promise<void> {
    const translate = t();
    try {
      const restored = await this.repo.restoreAccountsFromAuthFile();
      this.view.refresh();
      void vscode.window.showInformationMessage(
        translate("message.restoreFromAuthSuccess", {
          count: restored.restoredCount
        })
      );
    } catch (error) {
      void vscode.window.showErrorMessage(
        translate("message.restoreFromAuthFailed", {
          message: getErrorMessage(error)
        })
      );
      throw error;
    }
  }

  async restoreAccountsFromSharedJson(): Promise<void> {
    const translate = t();
    try {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: false,
        filters: {
          JSON: ["json"]
        },
        openLabel: "Select JSON File"
      });
      if (!picked?.[0]) {
        void vscode.window.showInformationMessage("Restore accounts from JSON cancelled.");
        return;
      }

      const raw = await vscode.workspace.fs.readFile(picked[0]);
      const parsed = JSON.parse(Buffer.from(raw).toString("utf8")) as
        SharedCodexManagerAccountJson | SharedCodexManagerAccountJson[];
      const restored = await this.repo.restoreAccountsFromSharedJson(parsed);
      this.view.refresh();
      void vscode.window.showInformationMessage(
        translate("message.restoreFromSharedSuccess", {
          count: restored.restoredCount
        })
      );
    } catch (error) {
      void vscode.window.showErrorMessage(
        translate("message.restoreFromSharedFailed", {
          message: getErrorMessage(error)
        })
      );
      throw error;
    }
  }

  private async pickAccount(placeHolder: string): Promise<CodexManagerAccountRecord | undefined> {
    const policy = getAccountAutoQueuePolicy();
    const accounts = (await this.repo.listAccounts())
      .slice()
      .sort((left, right) => compareCodexManagerAccountAutoQueueOrder(left, right, policy));
    if (!accounts.length) {
      void vscode.window.showInformationMessage(getCommandCopy().noAccounts);
      return undefined;
    }

    const selected = await vscode.window.showQuickPick(
      accounts.map((account) => ({
        label: account.email,
        description: `${account.planType ?? "unknown"}${account.isActive ? " · active" : ""}`,
        account
      })),
      { placeHolder }
    );

    return selected?.account;
  }

  private async pickSwitchAccount(placeHolder: string): Promise<CodexManagerAccountRecord | undefined> {
    const policy = getAccountAutoQueuePolicy();
    const accounts = (await this.repo.listAccounts())
      .slice()
      .sort((left, right) => compareSwitchPickerOrder(left, right, policy));
    if (!accounts.length) {
      void vscode.window.showInformationMessage(getCommandCopy().noAccounts);
      return undefined;
    }

    const _t = t();
    const selected = await vscode.window.showQuickPick(
      accounts.map((account) => ({
        label: account.email,
        description: buildSwitchPickerDescription(account, _t("account.current")),
        detail: buildSwitchPickerDetail(
          account,
          _t("quota.hourly"),
          resolveLongQuotaLabel(
            account.planType,
            account.quotaSummary?.weeklyWindowMinutes,
            getLanguage(),
            _t("quota.weekly")
          )
        ),
        account
      })),
      {
        placeHolder,
        matchOnDescription: true,
        matchOnDetail: true
      }
    );

    return selected?.account;
  }

  private async withProgress(
    title: string,
    callback: (
      progress: vscode.Progress<{ message?: string; increment?: number }>,
      token: vscode.CancellationToken
    ) => Promise<void>,
    options?: { cancellable?: boolean }
  ): Promise<void> {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title,
        cancellable: options?.cancellable ?? false
      },
      callback
    );
  }
}

/** Exclude accounts claimed by another PC unless the local rescue override permits access. */
export function canIncludeInRefreshAll(
  account: Pick<CodexManagerAccountRecord, "id">,
  canRefreshAccount: (accountId: string) => boolean
): boolean {
  return canRefreshAccount(account.id);
}

function formatQueuedActivationSuffix(
  result: Awaited<ReturnType<typeof activateQueuedAccountIfCurrentMissing>>
): string {
  if (result.status === "activated") {
    return `. Activated queued account ${formatAccountToastLabel(result.account)} because no current account was available.`;
  }
  if (result.status === "failed") {
    return `. The account was added, but queued-account activation failed: ${result.message}`;
  }
  return "";
}

function isOauthCancelled(error: unknown): boolean {
  return getErrorMessage(error).toLowerCase().includes("cancelled");
}

function buildSwitchPickerDescription(account: CodexManagerAccountRecord, currentLabel: string): string {
  const parts = [account.accountName?.trim(), account.planType?.trim()];
  if (account.isActive) {
    parts.push(currentLabel);
  }

  return parts.filter(Boolean).join(" · ");
}

function buildSwitchPickerDetail(account: CodexManagerAccountRecord, hourlyLabel: string, weeklyLabel: string): string {
  const quota = account.quotaSummary;
  const parts = [
    ...(quota?.hourlyWindowPresent ? [`${hourlyLabel} ${formatQuickPickQuota(quota.hourlyPercentage)}`] : []),
    ...(quota?.weeklyWindowPresent ? [`${weeklyLabel} ${formatQuickPickQuota(quota.weeklyPercentage)}`] : [])
  ];
  return parts.join(" · ");
}

function formatQuickPickQuota(value: number | undefined): string {
  return typeof value === "number" ? `${value}%` : "--";
}

/** Keep the manual switch picker in the same queue order as Auto Select. */
export function compareSwitchPickerOrder(
  left: CodexManagerAccountRecord,
  right: CodexManagerAccountRecord,
  policy = getAccountAutoQueuePolicy()
): number {
  if (left.isActive !== right.isActive) return left.isActive ? -1 : 1;
  if ((left.enabled !== false) !== (right.enabled !== false)) return left.enabled !== false ? -1 : 1;
  return compareCodexManagerAccountAutoQueueOrder(left, right, policy);
}
