export function isCliSessionWatchPath(filename: string | Buffer | null): boolean {
  if (filename === null) return true;
  const normalized = String(filename).replace(/\\/g, "/").toLowerCase();
  return (
    normalized === "session_index.jsonl" ||
    /^(?:state|goals)_\d+\.sqlite(?:-wal)?$/.test(normalized) ||
    normalized.startsWith("sessions/") ||
    normalized.startsWith("archived_sessions/") ||
    normalized.startsWith("thread-writer-locks/")
  );
}
