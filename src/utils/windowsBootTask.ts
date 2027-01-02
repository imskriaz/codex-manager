import { execFile } from 'node:child_process';

// Keep the scheduler action and the generated launcher on the same filename.
// A task can remain registered across extension updates, so a mismatch here
// silently makes Windows start a command file that does not exist.
export const WINDOWS_BOOT_LAUNCHER = 'always-online-relay-start.cmd';

export interface WindowsBootTaskStatus {
  elevated: boolean;
  registration: 'boot' | 'legacy' | 'missing' | 'inaccessible';
}

// Use Task Scheduler's non-interactive logon with the current user's limited
// token so the task runs under the same Windows profile as the Manager host.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$request = $env:CODEX_MANAGER_BOOT_TASK_REQUEST | ConvertFrom-Json
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$scheduler = New-Object -ComObject 'Schedule.Service'
$scheduler.Connect()
$root = $scheduler.GetFolder('\')
$name = 'CodexManagerAlwaysOnline'
$command = Join-Path $env:SystemRoot 'System32\cmd.exe'
$arguments = '/d /v:off /c .\' + '${WINDOWS_BOOT_LAUNCHER}'

function Get-Registration {
  try { $task = $root.GetTask($name) }
  catch {
    switch ($_.Exception.GetBaseException().HResult) {
      (-2147024894) { return 'missing' }
      (-2147024891) { return 'inaccessible' }
      default {
        $message = $_.Exception.GetBaseException().Message
        if ($message -match '(?i)access is denied|unauthorized|permission') { return 'inaccessible' }
        return 'missing'
      }
    }
  }
  $definition = $task.Definition
  $principal = $definition.Principal
  $settings = $definition.Settings
  if (!$task.Enabled -or $principal.LogonType -ne 2 -or $principal.RunLevel -ne 0 -or
      $definition.Triggers.Count -ne 1 -or $definition.Actions.Count -ne 1) { return 'legacy' }
  $sid = $principal.UserId
  if ($sid -notlike 'S-1-*') { $sid = ([Security.Principal.NTAccount]$sid).Translate([Security.Principal.SecurityIdentifier]).Value }
  $trigger = $definition.Triggers.Item(1)
  $action = $definition.Actions.Item(1)
  if ($sid -eq $identity.User.Value -and $trigger.Type -eq 8 -and $trigger.Enabled -and $action.Type -eq 0 -and
      $action.Path -eq $command -and $action.Arguments -eq $arguments -and $action.WorkingDirectory -eq $request.directory -and
      !$settings.DisallowStartIfOnBatteries -and !$settings.StopIfGoingOnBatteries -and $settings.ExecutionTimeLimit -eq 'PT0S') { return 'boot' }
  return 'legacy'
}

$registration = Get-Registration
if ($request.operation -eq 'remove' -and $registration -in @('boot','legacy')) {
  $root.DeleteTask($name, 0)
  $registration = Get-Registration
}
if ($request.operation -eq 'register' -and $registration -ne 'boot') {
  if ($identity.IsSystem) { throw 'Run Manager under your Windows user account before registering startup. Local MCP uses that account to connect.' }
  if (!$elevated) { throw 'Run the Manager host as administrator to register startup before sign-in.' }
  $definition = $scheduler.NewTask(0)
  $definition.RegistrationInfo.Description = 'Start the Codex Manager dashboard before Windows sign-in.'
  $definition.Principal.UserId = $identity.User.Value
  $definition.Principal.LogonType = 2 # S4U
  $definition.Principal.RunLevel = 0 # Limited
  $settings = $definition.Settings
  $settings.DisallowStartIfOnBatteries = $false
  $settings.StopIfGoingOnBatteries = $false
  $settings.ExecutionTimeLimit = 'PT0S'
  $settings.MultipleInstances = 2 # Ignore new instance
  $settings.RestartInterval = 'PT1M'
  $settings.RestartCount = 3
  $null = $definition.Triggers.Create(8) # Boot
  $action = $definition.Actions.Create(0) # Exec
  $action.Path = $command
  $action.Arguments = $arguments
  $action.WorkingDirectory = $request.directory
  $null = $root.RegisterTaskDefinition($name, $definition, 6, $identity.User.Value, $null, 2, $null)
  $registration = Get-Registration
}
@{ elevated = $elevated; registration = $registration } | ConvertTo-Json -Compress
`;

export function windowsBootTask(operation: 'check' | 'register' | 'remove', directory: string): Promise<WindowsBootTaskStatus> {
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    timeout: 15_000,
    env: { ...process.env, CODEX_MANAGER_BOOT_TASK_REQUEST: JSON.stringify({ operation, directory }) }
  }, (error, stdout, stderr) => {
    if (error) {
      const detail = stderr?.trim() || (error.killed ? 'Task Scheduler did not respond within 15 seconds.' : String(error.code ?? 'PowerShell could not be started.'));
      reject(new Error(`Windows Task Scheduler ${operation} failed. ${detail}`));
      return;
    }
    try {
      const status = JSON.parse(stdout) as WindowsBootTaskStatus;
      if (typeof status.elevated !== 'boolean' || !['boot', 'legacy', 'missing', 'inaccessible'].includes(status.registration)) throw new Error();
      resolve(status);
    } catch { reject(new Error('Windows Task Scheduler returned an unknown startup status.')); }
  }));
}
