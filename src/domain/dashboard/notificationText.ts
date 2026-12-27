export const NOTIFICATION_BODY_LIMIT = 72;
export const NOTIFICATION_TITLE_LIMIT = 56;

export function quotaRecoveryPausedText(attempts: string | number): string {
  return `Quota recovery paused (${attempts} tries). Review chat.`;
}

/** Use the same short copy for local notices and notices from older peers. */
export function notificationSummary(message: string): string {
  const text = message.trim().replace(/\s+/g, " ");
  const paused = /^(?:Automatic )?quota recovery paused after (\d+) (?:tries|attempts)\b/i.exec(text);
  if (paused?.[1]) return quotaRecoveryPausedText(paused[1]);
  if (/^Running Codex session metadata is missing or incomplete\./i.test(text)) return "Codex session data is incomplete. Retry Reload shortly.";
  if (/^The file did not respond within \d+ seconds?\./i.test(text)) return "File read timed out.";
  return text;
}

export function shortenNotificationText(message: string, limit = NOTIFICATION_BODY_LIMIT): string {
  const text = message.trim().replace(/\s+/g, " ");
  const characters = Array.from(text);
  if (characters.length <= limit) return text;
  const prefix = characters.slice(0, limit - 1).join("");
  const boundary = prefix.lastIndexOf(" ");
  return `${boundary >= limit * 0.75 ? prefix.slice(0, boundary) : prefix.trimEnd()}…`;
}
