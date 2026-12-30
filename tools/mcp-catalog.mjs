/** What each Manager action does and the payload it reads, so a client never has to guess.
 *  test/mcpCatalog.test.ts compares this file with the action handler and the shared types. */

/** Names every action accepts: routing to a connected PC, and the project or session it belongs to. */
export const commonFields = ['targetDeviceId', 'projectPath', 'sessionId', 'confirmed'];

export const fields = {
  accountIds: 'array of account IDs',
  adaptiveEffort: 'text',
  apiAccount: 'object: provider (openai or anthropic), name, apiKey, baseUrl. The user enters the key in the dashboard; never ask for it in chat.',
  apiAccountId: 'text: account to replace',
  apiAccountRevision: 'number: revision last read',
  attachments: 'array of attachments',
  autoApprove: 'boolean',
  autoResetAllowed: 'boolean',
  autoResumeEnabled: 'boolean',
  automatic: 'boolean: true for a background read',
  callbackUrl: 'text',
  claudeContextWindows: 'object',
  claudeMapping: 'object',
  codexAnswers: 'object: question ID to answer text',
  codexDecision: 'approve or decline',
  codexModelRequest: 'object: operation (save, load or test), ids, expected, model',
  codexRequestId: 'text: ID from codexRequests in a session read',
  comment: 'object: id (new UUID), taskId, text, author, uploads',
  commitMessage: 'text',
  confirmed: 'boolean: true only after the user approved this exact action',
  coordinationRequest: 'object: see the manager_coordination tool',
  copyDashboardLink: 'boolean',
  currentPassphrase: 'secret: the user enters it in the dashboard',
  days: 'whole number from 1 to 30',
  deferSync: 'boolean',
  destinationProjectPath: 'text: absolute folder',
  enabled: 'boolean',
  expectedAdaptiveEffort: 'text: value last read',
  expectedApiToken: 'object: token record last read',
  expectedClaudeContextWindows: 'object: value last read',
  expectedClaudeMapping: 'object: value last read',
  expectedTags: 'array of tags last read',
  expectedTurnId: 'text: steerTurnId from the session read',
  fileContent: 'text: complete new file content',
  fileDownloadNative: 'boolean',
  fileDownloadOffset: 'number: byte offset for a chunked download',
  fileDownloadRevision: 'text: revision from the first chunk',
  filePath: 'text: path inside the project',
  fileRevision: 'text: revision from readWorkspaceFile; omit only for a new file',
  filename: 'text',
  folderName: 'text',
  forceReload: 'boolean',
  gitHistory: 'object: history page to read',
  gitRequest: 'object: operation (read, diff, init, addRemote, authStart, authStatus, authCancel, stage, unstage, discard, fetch, pull, push, commit, switch, createBranch, renameBranch, deleteBranch, merge, abortMerge, stash, applyStash, popStash, dropStash), operationId, revision (from read), path, ref, name, remote, message, staged',
  githubRequest: 'object: operation (read, connect, detail, create, comment, close, reopen, merge, review, cancelRun, rerun, dispatch, publishRelease, deleteRelease), section (pulls, issues, actions or releases), operationId, page, state, number, title, body, head, base, expectedHead, expectedUpdatedAt, draft, method, review, ref, tag, prerelease, inputs',
  goalStatus: 'active, paused or clear',
  includeBranchDiff: 'boolean',
  issueKey: 'text',
  jsonText: 'text: shared account JSON. It contains credentials, so the user supplies it in the dashboard.',
  lockMinutes: 'number',
  maintenanceIds: 'array of IDs from the preview',
  maintenanceInspection: 'startup, projects, large-sessions or storage',
  maintenanceJobId: 'text',
  maintenanceOffset: 'number',
  maintenanceOperation: 'delete or restore',
  maintenanceProjectPath: 'text',
  maintenanceQuery: 'text',
  maintenanceToken: 'text: token from previewMaintenance',
  maintenanceTool: 'archives, sessions, goals, snapshots or large-sessions',
  masterUsername: 'text',
  model: 'text: model ID from listCodexCliSessions (cliComposerConfig)',
  newMasterUsername: 'text',
  oauthSessionId: 'text: ID from prepareOAuthSession',
  openInVsCode: 'boolean',
  panelLocalOnly: 'boolean',
  panelRequest: 'object: see the manager_workspace tool',
  parentFolder: 'text: absolute folder',
  passphrase: 'secret: the user enters it in the dashboard',
  passphraseConfirmation: 'secret: the user enters it in the dashboard',
  path: 'text',
  privacyMode: 'boolean',
  projectName: 'text',
  projectPath: 'text: absolute project folder',
  queueEnabled: 'boolean',
  queuePriority: 'boolean',
  reasoningEffort: 'text: low, medium, high or another level the model supports',
  recoveryMode: 'boolean',
  runtimeRequest: 'object: provider (codex, claude or antigravity), operation (check, checkUpdate, enable or update)',
  providerAccountRequest: 'object: provider (claude or antigravity), operation (signIn, status, submitCode or cancel), code (for submitCode; the user copies it from the sign-in page)',
  sandboxMode: 'read-only, workspace-write or danger-full-access',
  sessionHistory: 'object: before (cursor from olderThan), includeMedia',
  sessionId: 'text: session ID',
  sessionQueuePriority: 'number',
  shareBoardConfig: 'object: showArchive, view, columns, stageFilter',
  shareDays: 'number',
  sharePermissions: 'array: activities, files, changes, comments, submissions, embed',
  shareToken: 'text: existing share to update',
  tagName: 'text',
  tagOperation: 'rename, remove, enable or disable',
  tagReplacement: 'text',
  tags: 'array of text',
  targetDeviceId: 'text: connected PC from manager_state.connectedPeers; omit for this PC',
  task: 'object: id (new UUID to create), title, prompt, stage (idea, planned, running or completed), expectedRevision (0 to create), parentTaskId, archived, hidden, uploads',
  taskBefore: 'text: cursor',
  taskId: 'text',
  taskRevision: 'number: revision from getProjectBoard',
  taskSavedOnly: 'boolean',
  taskStage: 'idea, planned, running or completed',
  taskToBoard: 'boolean',
  taskView: 'activities, files, changes or overview',
  teamSettingsRequest: 'object: path, method, body',
  terminalId: 'text',
  terminalName: 'text',
  terminalProfile: 'default, powershell, cmd or bash',
  terminalRequest: 'object: operation (create, read, input, resize, claim, rename or close), clientId (your own UUID, kept for the whole terminal), operationId, epoch and sequence (from read, needed for input), data, cols, rows, takeControl',
  text: 'text',
  tokenId: 'text',
  tokenName: 'text',
  tokenPermissions: 'array: *, state, settings, aiProxy or action names',
  tokenProjectPaths: 'array of project folders',
  tokenRefreshEnabled: 'boolean',
  url: 'text',
  usageGraph: 'object: mode (quota or tokens), from and to in epoch milliseconds',
  artifactRequest: 'object: see the manager_session_artifact tool',
  browserRequest: 'object: see the manager_browser tool',
  command: 'text: one shell command'
};

const a = (description, payload = '', account = false) => ({ description, payload: payload ? payload.split(' ') : [], ...(account ? { account: true } : {}) });
const account = (description, payload) => a(description, payload, true);

/** A trailing ! marks a required field. */
export const groups = {
  sessions: {
    listCodexCliSessions: a('List Codex, Claude and Antigravity sessions, with the available models.', 'automatic'),
    startCodexCliSession: a('Start a session. The model decides the provider: claude-code/… for Claude, antigravity/… for Antigravity, otherwise Codex.', 'text! projectPath! model reasoningEffort sandboxMode autoApprove attachments'),
    getCodexCliSessionMessages: a('Read one session: status, messages, live output and requests waiting for an answer.', 'sessionId! projectPath sessionHistory'),
    getCodexSubAgentMessages: a('Read a sub-agent conversation.', 'sessionId!'),
    sendCodexCliSessionMessage: a('Continue an idle session. It answers when the turn finishes; a running turn is steered instead.', 'sessionId! text! projectPath model reasoningEffort sandboxMode attachments'),
    steerCodexCliSessionTurn: a('Guide the running turn.', 'sessionId! expectedTurnId! text! projectPath model reasoningEffort attachments'),
    cancelCodexCliSessionTurn: a('Stop the running turn.', 'sessionId!'),
    respondCodexServerRequest: a('Answer an approval or question that is blocking a turn.', 'codexRequestId! codexDecision! codexAnswers'),
    setCodexSessionAccess: a('Change permissions or automatic approval for later turns.', 'sessionId! sandboxMode autoApprove projectPath'),
    setCodexSessionGoalStatus: a('Resume, pause or clear a goal.', 'sessionId! goalStatus! confirmed'),
    setCodexSessionAutoResume: a('Turn automatic recovery on or off for one session.', 'sessionId! autoResumeEnabled!'),
    setCodexSessionQueue: a('Queue a session for quota recovery.', 'sessionId! queueEnabled! sessionQueuePriority'),
    resumeCodexSessions: a('Resume interrupted work, for one session or all of them.', 'sessionId'),
    renameCodexCliSession: a('Rename a session.', 'sessionId! text!'),
    forkCodexCliSession: a('Copy a session into a new one.', 'sessionId!'),
    archiveCodexCliSession: a('Archive a session.', 'sessionId!'),
    unarchiveCodexCliSession: a('Restore an archived session.', 'sessionId!'),
    deleteCodexCliSession: a('Permanently delete a session.', 'sessionId! confirmed!'),
    moveCodexCliSession: a('Move a session to another project folder.', 'sessionId! projectPath! destinationProjectPath!'),
    openCodexCliSession: a('Show a session in the dashboard or VS Code.', 'sessionId! openInVsCode'),
    openNewCodexWebview: a('Open a new Codex panel in VS Code.'),
    coordinateCodexSessions: a('Messages, status and handover between sessions. Prefer manager_coordination.', 'projectPath! sessionId coordinationRequest!'),
    getCodexSkills: a('List skills available to a project.', 'projectPath'),
    manageCodexModels: a('Save, load or test custom Codex model IDs.', 'codexModelRequest!'),
    manageProviderAccount: a('Read the status of a Claude or Antigravity sign-in. Signing in needs the signed-in dashboard.', 'providerAccountRequest!'),
    manageWorkspaceRuntime: a('Check the Codex, Claude or Antigravity runtime. Enabling and updating need the signed-in dashboard.', 'runtimeRequest!')
  },
  projects: {
    browseWorkspaceFolders: a('List folders on this PC.', 'parentFolder'),
    createWorkspaceFolder: a('Create a folder.', 'folderName! parentFolder!'),
    createWorkspaceProject: a('Create or add a project.', 'projectName! parentFolder'),
    renameWorkspaceProject: a('Rename a project in Manager.', 'projectPath! projectName!'),
    removeWorkspaceProject: a('Remove a project from Manager. Its files stay on disk.', 'projectPath! confirmed!'),
    getWorkspaceEnvironment: a('Read branch, changes and project details.', 'projectPath! includeBranchDiff gitHistory'),
    workspacePanel: a('Live workspace surfaces. Prefer manager_workspace.', 'projectPath! panelRequest! panelLocalOnly'),
    workspaceBrowser: a('Shared browser tabs. Prefer manager_browser.', 'projectPath! browserRequest!'),
    sessionArtifact: a('Share links for a session. Prefer manager_session_artifact.', 'sessionId! artifactRequest! projectPath confirmed')
  },
  files: {
    listWorkspaceFiles: a('List project files.', 'projectPath!'),
    readWorkspaceFile: a('Read a project file and its revision.', 'projectPath! filePath! fileDownloadOffset fileDownloadRevision fileDownloadNative taskId'),
    saveWorkspaceFile: a('Create a file, or save it against the revision you read.', 'projectPath! filePath! fileContent! fileRevision'),
    deleteWorkspaceFile: a('Delete the file revision you read.', 'projectPath! filePath! fileRevision!')
  },
  git: {
    workspaceGit: a('Read and change the repository. Start with {operation:"read"}; pass its revision and a new operationId to change something.', 'projectPath! gitRequest! confirmed'),
    workspaceGitHub: a('Pull requests, issues, workflow runs and releases.', 'projectPath! githubRequest! confirmed'),
    commitWorkspaceChanges: a('Commit all project changes.', 'projectPath! commitMessage! confirmed!'),
    pushWorkspaceBranch: a('Push the current branch.', 'projectPath! confirmed!')
  },
  terminal: {
    listWorkspaceTerminals: a('List terminals.'),
    createWorkspaceTerminal: a('Create a command terminal.', 'projectPath! terminalProfile terminalName'),
    runWorkspaceTerminalCommand: a('Run one command. On a standalone host it only starts the command: read the screen with workspaceTerminal.', 'projectPath! command! terminalId'),
    cancelWorkspaceTerminalCommand: a('Stop the running command.', 'terminalId!'),
    focusWorkspaceTerminal: a('Show a terminal.', 'terminalId!'),
    closeWorkspaceTerminal: a('Close a terminal.', 'terminalId!'),
    workspaceTerminal: a('Interactive terminal: create, read the screen, type, resize and close.', 'projectPath! terminalRequest! terminalId terminalProfile terminalName')
  },
  tasks: {
    getProjectBoard: a('Read the task board.', 'projectPath! taskSavedOnly'),
    getProjectTaskDetails: a('Read one task.', 'projectPath! taskId! taskView taskBefore'),
    saveProjectTask: a('Create or edit a task.', 'projectPath! task!'),
    moveProjectTask: a('Move a task to another stage.', 'projectPath! taskId! taskRevision! taskStage! taskToBoard'),
    startProjectTask: a('Start a session for a task.', 'projectPath! taskId! taskRevision! text'),
    startProjectSubtask: a('Start a subtask session.', 'projectPath! taskId! taskRevision! text!'),
    resetProjectTaskStart: a('Clear an unconfirmed task start.', 'projectPath! taskId! taskRevision! confirmed!'),
    addProjectComment: a('Comment on a task.', 'projectPath! comment!'),
    deleteProjectTask: a('Delete a task.', 'projectPath! taskId! taskRevision!'),
    shareProjectBoard: a('Create a public board link.', 'projectPath! sharePermissions! shareDays shareBoardConfig shareToken'),
    revokeProjectShares: a('Revoke every public board link.', 'projectPath!')
  },
  accounts: {
    switch: account('Use this account for new turns.', 'passphrase'),
    refresh: account('Refresh quota for one account.'),
    refreshAll: a('Refresh quota for every account.'),
    batchRefresh: a('Refresh quota for selected accounts.', 'accountIds!'),
    batchResyncProfile: a('Reload profiles for selected accounts.', 'accountIds!'),
    batchRemove: a('Remove selected accounts.', 'accountIds! confirmed!'),
    batchSetAccountAutoResetAllowed: a('Allow or block automatic reset credits.', 'accountIds! autoResetAllowed!'),
    enableAllValid: a('Enable every valid account.'),
    disableAll: a('Disable every account.'),
    details: account('Open account details.'),
    toggleAccountEnabled: account('Enable or disable an account.', 'enabled'),
    setAccountQueuePriority: account('Star or unstar an account.', 'queuePriority!'),
    setAccountTags: account('Replace account tags.', 'tags! expectedTags'),
    manageAccountTag: account('Rename, remove, enable or disable a tag. The account is optional.', 'tagName! tagOperation! tagReplacement accountIds confirmed'),
    clearCapacityTags: account('Clear capacity tags. The account is optional.'),
    setAccountTokenRefreshEnabled: account('Allow or block login renewal.', 'tokenRefreshEnabled!'),
    setAccountAutoResetAllowed: account('Allow or block automatic reset credits.', 'autoResetAllowed!'),
    setAutoSwitchLock: account('Hold automatic switching.', 'lockMinutes accountIds'),
    refreshToken: account('Renew the login token.'),
    resyncProfile: account('Reload the account profile.'),
    reauthorize: account('Sign in again. The user completes it in the browser.'),
    dismissHealthIssue: account('Dismiss a health notice.', 'issueKey'),
    remove: account('Remove an account.', 'confirmed!'),
    getResetCredits: account('Read available quota reset credits.'),
    consumeResetCredit: account('Spend one reset credit. This cannot be undone.', 'confirmed!'),
    addAccount: a('Start account sign-in. The user completes it.'),
    importCurrent: a('Import the logins Codex, Claude and Antigravity already use on this system.'),
    inspectCurrentAuth: a('Check the login Codex uses now.'),
    unloadAuth: a('Remove the active login from this PC and disable its account. Without accountId this is the Codex login; give accountId for a Claude or Antigravity account.'),
    reloadPrompt: a('Reload Codex after an account change.', 'confirmed forceReload'),
    prepareOAuthSession: a('Prepare a sign-in.'),
    startOAuthAutoFlow: a('Open the prepared sign-in in the browser.', 'oauthSessionId!'),
    completeOAuthSession: a('Finish a sign-in from its callback address.', 'oauthSessionId! callbackUrl!'),
    cancelOAuthSession: a('Cancel a sign-in.', 'oauthSessionId!'),
    saveApiAccount: a('Verify and save an API-key account.', 'apiAccount! apiAccountId apiAccountRevision')
  },
  usage: {
    getDailyUsage: account('Read daily token use for an account.', 'days automatic'),
    getUsageGraph: a('Read quota or token history.', 'usageGraph!'),
    clearUsageHistory: a('Clear saved usage history.')
  },
  backup: {
    shareTokens: a('Copy selected accounts with their credentials. Only at the user’s request.', 'accountIds!'),
    exportBackup: a('Export an account backup.'),
    exportAuthFile: account('Export one login file.'),
    restoreFromBackup: a('Restore accounts from a backup the user picks.'),
    restoreFromAuthJson: a('Restore accounts from a login file the user picks.'),
    previewImportSharedJson: a('Check shared account JSON before importing.', 'jsonText! recoveryMode'),
    importSharedJson: a('Import shared account JSON.', 'jsonText! recoveryMode'),
    downloadJsonFile: a('Save JSON text to a file.', 'text! filename!')
  },
  sync: {
    configureEncryptedSync: a('Set the encrypted sync password. The user enters it in the dashboard.', 'passphrase! passphraseConfirmation! currentPassphrase deferSync'),
    syncNow: a('Synchronize now.'),
    setCrossPcSyncEnabled: a('Turn connected-PC sync on or off.', 'enabled!'),
    setEncryptedSyncRegistryOverride: a('Override the shared account registry.', 'enabled! passphrase')
  },
  maintenance: {
    inspectMaintenanceStorage: a('Run a read-only check.', 'maintenanceInspection'),
    previewMaintenance: a('Preview a cleanup and get its token.', 'maintenanceTool!'),
    getMaintenancePage: a('Page through a preview.', 'maintenanceToken! maintenanceQuery maintenanceOffset'),
    runMaintenance: a('Run the previewed cleanup. Deletes data.', 'maintenanceToken! confirmed! maintenanceIds maintenanceOperation'),
    getMaintenanceStatus: a('Read cleanup progress. Give the job ID, or the preview token.', 'maintenanceJobId maintenanceToken'),
    cancelMaintenance: a('Cancel a cleanup. Give the job ID, or the preview token.', 'maintenanceJobId maintenanceToken'),
    dismissMaintenanceProject: a('Hide a missing project from the report.', 'maintenanceProjectPath!'),
    viewLogs: a('Read diagnostic logs.'),
    downloadLogs: a('Save diagnostic logs.'),
    clearLogs: a('Clear diagnostic logs.'),
    openNetworkLogs: a('Open the network log.')
  },
  host: {
    refreshView: a('Refresh dashboard state.'),
    openDashboard: a('Open the VS Code dashboard.'),
    openWebDashboard: a('Open the web dashboard, or copy its link.', 'copyDashboardLink path'),
    openExternalUrl: a('Open a link in the user’s browser.', 'url!'),
    copyText: a('Copy text to the user’s clipboard.', 'text!'),
    reopenCodexUi: a('Reopen the Codex panel.'),
    setPrivacyMode: a('Hide or show account details.', 'privacyMode!'),
    completeOnboarding: a('Finish first-time setup. The user does this in the dashboard.', 'newMasterUsername passphrase passphraseConfirmation'),
    checkSystemStartup: a('Check start-with-system registration.'),
    enableSystemStartup: a('Enable start before sign-in.'),
    enableWindowsStartup: a('Enable start with Windows sign-in.'),
    restartManagerHost: a('Restart the Manager host.'),
    getMasterUsername: a('Read the dashboard master username, where permitted.'),
    rotateMasterUsername: a('Change the dashboard master username.', 'masterUsername! confirmed! newMasterUsername'),
    teamSettingsRequest: a('Team settings, managed from the local dashboard.', 'teamSettingsRequest!')
  },
  api: {
    listApiTokens: a('List API tokens without their values.'),
    generateApiToken: a('Create a scoped API token.', 'tokenName! tokenPermissions! tokenProjectPaths projectPath'),
    editApiToken: a('Change a token’s name or scope.', 'tokenId! expectedApiToken! tokenName tokenPermissions tokenProjectPaths projectPath'),
    copyApiToken: a('Copy a token to the user’s clipboard.', 'tokenId!'),
    revokeApiToken: a('Revoke a token.', 'tokenId!'),
    saveApiProxyModelMapping: a('Change model mapping for the AI proxy.', 'claudeMapping expectedClaudeMapping claudeContextWindows expectedClaudeContextWindows adaptiveEffort expectedAdaptiveEffort'),
    clearApiProxyLogs: a('Clear AI proxy logs.')
  }
};

const onOff = 'true or false', percent = 'number, percent', minutes = 'number of minutes', days = 'number of days';
/** Keys accepted by manager_setting. Current values are in manager_state.settings. */
export const settings = {
  dashboardTheme: 'text: theme name', displayLanguage: 'text: language code, or auto', privacyMode: onOff,
  codexModuleEnabled: 'false to disable; enable with manageWorkspaceRuntime', claudeModuleEnabled: 'false to disable; enable with manageWorkspaceRuntime', antigravityModuleEnabled: 'false to disable; enable with manageWorkspaceRuntime',
  cliIntegrationEnabled: onOff, autoResumeEnabled: onOff, autoResumeRuntime: 'original-first or standalone', standaloneQuotaFastResume: onOff, standaloneCapacityRetryDelaySeconds: 'number of seconds',
  autoSwitchEnabled: onOff, autoSwitchDelayMinutes: minutes, autoSwitchWaitForSessionsEnabled: onOff, autoSwitchHourlyThreshold: percent, autoSwitchWeeklyThreshold: percent, autoSwitchRefreshAllBeforeSwitchEnabled: onOff, autoSwitchLockMinutes: minutes,
  autoResetEnabled: onOff, autoResetWeeklyThreshold: percent, crossWindowAccountModeEnabled: onOff,
  modelCapacityAutoSwitchEnabled: onOff, modelCapacityTagsEnabled: onOff, modelCapacityFailureCount: 'number', modelCapacityCooldownMinutes: minutes,
  autoRefreshMinutes: minutes, autoRefreshCurrentMinutes: minutes, quotaWarningEnabled: onOff, quotaWarningThreshold: percent, quotaWarningWeeklyThreshold: percent, quotaGreenThreshold: percent, quotaYellowThreshold: percent,
  dailyTokenUsageEnabled: onOff, dailyTokenUsageIntervalMinutes: minutes, usageHistoryRetentionDays: days, capacityHistoryRetentionDays: days, tokenHistoryRetentionDays: days,
  persistentLoggingEnabled: onOff, persistentLogLevel: 'debug, info, warning or error', persistentLogRetentionDays: days,
  workspaceFileLimitMb: 'number of MB', workspaceTextFileLimitMb: 'number of MB',
  webDashboardEnabled: onOff, webSocketServerEnabled: onOff, apiAccessEnabled: onOff, cloudflaredDomain: 'text: public HTTPS address', alwaysActive: onOff, alwaysActiveStartWithWindows: 'false to disable; enable with enableWindowsStartup', alwaysActiveStartWithSystem: 'false to disable; enable with enableSystemStartup',
  encryptedSyncEnabled: onOff, encryptedSyncClaimAllAccountsEnabled: onOff, fullCrossPcAccountSyncEnabled: onOff, encryptedSyncVsCodeHeartbeatMinutes: minutes,
  teamWorkspaceEnabled: onOff, officeWorkspaceRoot: 'text: absolute folder', officeDatabaseProvider: 'sqlite or postgres', officePostgresUrl: 'secret: the user enters it in the dashboard'
};

export const actions = Object.fromEntries(Object.entries(groups).flatMap(([group, entries]) => Object.entries(entries).map(([name, entry]) => [name, { group, ...entry }])));

/** Compact line for the overview: description (required, [optional]). */
export function summarize({ description, payload, account }) {
  const names = [...(account ? ['accountId'] : []), ...payload].map(name => name.endsWith('!') ? name.slice(0, -1) : name === 'accountId' ? name : `[${name}]`);
  return names.length ? `${description} (${names.join(', ')})` : description;
}

export function describeAction(name) {
  const entry = actions[name];
  if (!entry) return undefined;
  const required = entry.payload.filter(field => field.endsWith('!')).map(field => field.slice(0, -1));
  return { action: name, group: entry.group, description: entry.description, ...(entry.account ? { accountId: 'account ID from manager_state.accounts, beside action and not inside payload' } : {}),
    payload: Object.fromEntries(entry.payload.map(field => field.replace('!', '')).map(field => [field, `${required.includes(field) ? 'Required. ' : ''}${fields[field]}`])),
    alsoAccepted: commonFields.filter(field => !entry.payload.some(value => value.replace('!', '') === field)) };
}

/** An unread field is reported before anything is sent, so a misspelled option cannot be ignored silently. */
export function unknownFields(name, payload) {
  const entry = actions[name];
  if (!entry) return [];
  const known = new Set([...commonFields, 'automatic', ...entry.payload.map(field => field.replace('!', ''))]);
  return Object.keys(payload).filter(field => !known.has(field));
}
