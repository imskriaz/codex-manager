import { describe, expect, it } from "vitest";
import { isCliSessionWatchPath } from "../src/utils/cliSessionWatchPath";

describe("CLI session watch paths", () => {
  it.each([
    null,
    "session_index.jsonl",
    "SESSION_INDEX.JSONL",
    "state_5.sqlite",
    "state_5.sqlite-wal",
    "goals_1.sqlite",
    "GOALS_12.SQLITE-WAL",
    "sessions/2026/rollout.jsonl",
    "sessions\\2026\\rollout.jsonl",
    "ARCHIVED_SESSIONS\\2026\\rollout.jsonl",
    "thread-writer-locks/session.lock",
    "sessions/",
    Buffer.from("SESSIONS\\2026\\rollout.jsonl")
  ])("refreshes for session metadata: %s", filename => {
    expect(isCliSessionWatchPath(filename)).toBe(true);
  });

  it.each([
    "",
    "auth.json",
    "models_cache.json",
    "state_5.sqlite-shm",
    "goals_1.sqlite-shm",
    "state_x.sqlite",
    "state_5.sqlite-wal.bak",
    "nested/state_5.sqlite",
    "nested/session_index.jsonl",
    "session_index.jsonl.bak",
    "sessions",
    "archived_sessions",
    "thread-writer-locks",
    "sessions-other/rollout.jsonl",
    Buffer.from("auth.json")
  ])("ignores unrelated paths: %s", filename => {
    expect(isCliSessionWatchPath(filename)).toBe(false);
  });
});
