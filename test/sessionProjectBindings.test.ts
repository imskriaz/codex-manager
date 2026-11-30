import { describe, expect, it, vi } from "vitest";
import { canonicalProjectPath, stabilizeSessionProjectPaths } from "../src/services/sessionProjectBindings";
import { mkdtemp } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { configureSqliteStateStore, SqliteStateStore } from "../src/storage/sqliteState";
import { removeTestDirectory } from "./testFilesystem";

describe("session project bindings", () => {
  it("merges project bindings from independent SQLite connections without using stale memento caches",async()=>{
    const root=await mkdtemp(path.join(os.tmpdir(),"codex-project-bindings-"));
    const first=await SqliteStateStore.open(path.join(root,"manager.sqlite"));
    const second=await SqliteStateStore.open(first.file);
    const context={globalState:{get:()=>undefined,update:vi.fn()}};
    try {
      configureSqliteStateStore(first);
      await stabilizeSessionProjectPaths(context as never,[{id:"a",title:"A",status:"idle",projectPath:"D:/Projects/A"}]);
      configureSqliteStateStore(second);
      await stabilizeSessionProjectPaths(context as never,[{id:"b",title:"B",status:"idle",projectPath:"D:/Projects/B"}]);
      configureSqliteStateStore(first);
      expect((await stabilizeSessionProjectPaths(context as never,[{id:"a",title:"A",status:"idle"},{id:"b",title:"B",status:"idle"}])).map(item=>item.projectPath)).toEqual(["D:/Projects/A","D:/Projects/B"]);
      expect(context.globalState.update).not.toHaveBeenCalled();
    } finally {configureSqliteStateStore(undefined);first.close();second.close();await removeTestDirectory(root);}
  });
  it.each([null, [], { broken: { projectPath: 42, updatedAt: 1 } }, { broken: null }])
    ("keeps session discovery available with corrupt saved bindings: %j", async (stored) => {
      const context = { globalState: { get: () => stored, update: vi.fn() } };
      await expect(stabilizeSessionProjectPaths(context as never, [{ id: "broken", title: "Session", status: "idle" }]))
        .resolves.toEqual([{ id: "broken", title: "Session", status: "idle" }]);
    });
  it('lists saved and newly discovered paths while another process owns the writer', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "codex-project-bindings-busy-"));
    const view = await SqliteStateStore.open(path.join(root, "manager.sqlite"));
    const writer = await SqliteStateStore.open(view.file);
    const context = { globalState: { get: () => undefined } } as never;
    const a = { id: "a", title: "A", status: "idle" as const, projectPath: "D:/Projects/A" };
    const b = { id: "b", title: "B", status: "idle" as const, projectPath: "D:/Projects/B" };
    try {
      configureSqliteStateStore(view);
      await stabilizeSessionProjectPaths(context, [a]);
      const write = vi.spyOn(view, 'writeTransaction');
      writer.database.exec('BEGIN IMMEDIATE');
      await expect(stabilizeSessionProjectPaths(context, [{ ...a, projectPath: undefined }])).resolves.toEqual([a]);
      expect(write).not.toHaveBeenCalled();
      await expect(stabilizeSessionProjectPaths(context, [b])).resolves.toEqual([b]);
      await expect(stabilizeSessionProjectPaths(context, [b])).resolves.toEqual([b]);
      expect(write).toHaveBeenCalledOnce();
      writer.database.exec('ROLLBACK');
    } finally { configureSqliteStateStore(undefined); view.close(); writer.close(); await removeTestDirectory(root); }
  });
  it("keeps path casing on case-sensitive systems and preserves filesystem roots", async () => {
    const path = await import("node:path");
    const root = path.parse(process.cwd()).root;
    expect(canonicalProjectPath(root)).toBe(root.replace(/\\/g, "/").toLowerCase());
    if (process.platform !== "win32") expect(canonicalProjectPath("/Projects/Upper")).not.toBe(canonicalProjectPath("/projects/upper"));
  });
  it("normalizes Windows device prefixes and separators", () => {
    expect(canonicalProjectPath("\\\\?\\D:\\Projects\\codex-manager\\"))
      .toBe(canonicalProjectPath("D:/Projects/codex-manager"));
  });

  it("persists discovered paths and restores them when a refresh omits project metadata", async () => {
    let stored: Record<string, { projectPath: string; updatedAt: number }> = {};
    const context = {
      globalState: {
        get: vi.fn((_key: string, fallback: unknown) => Object.keys(stored).length ? stored : fallback),
        update: vi.fn(async (_key: string, value: typeof stored) => { stored = value; })
      }
    };
    const projects = [{ id: "project", label: "codex-manager", path: "D:/Projects/codex-manager" }];
    const first = await stabilizeSessionProjectPaths(context as never, [{ id: "session-1", title: "Demo", status: "idle", projectPath: "\\\\?\\D:\\Projects\\codex-manager" }], projects);
    expect(first[0]?.projectPath).toBe("D:/Projects/codex-manager");

    const restored = await stabilizeSessionProjectPaths(context as never, [{ id: "session-1", title: "Demo", status: "idle" }], projects);
    expect(restored[0]?.projectPath).toBe("D:/Projects/codex-manager");
  });
});
