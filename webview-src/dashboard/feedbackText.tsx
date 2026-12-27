import { notificationSummary, shortenNotificationText } from '../../src/domain/dashboard/notificationText';

export function FeedbackText({ message }: { message: string }) {
  const summary = shortenNotificationText(notificationSummary(message));
  return <span class="compact-feedback-text" title={message}>{summary}</span>;
}
