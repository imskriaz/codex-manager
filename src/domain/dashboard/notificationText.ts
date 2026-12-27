export const NOTIFICATION_BODY_LIMIT = 112;

export function shortenNotificationText(message: string, limit = NOTIFICATION_BODY_LIMIT): string {
  const text = message.trim().replace(/\s+/g, " ");
  const characters = Array.from(text);
  if (characters.length <= limit) return text;
  const prefix = characters.slice(0, limit - 1).join("");
  const boundary = prefix.lastIndexOf(" ");
  return `${boundary >= limit * 0.75 ? prefix.slice(0, boundary) : prefix.trimEnd()}…`;
}
