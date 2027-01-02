import { describe, expect, it } from "vitest";
import { readSubAgentMetadata } from "../src/domain/sessionSource";
import { filterCliSessionsBySection, filterCliSessionsByView } from "../webview-src/dashboard/cliSessionsModal";

describe("sub-agent session identity", () => {
  it("recognizes native, serialized, and legacy sources", () => {
    const source = { subagent: { thread_spawn: { parent_thread_id: "parent", agent_path: "/root/reviewer", agent_nickname: "Reviewer" } } };
    expect(readSubAgentMetadata(source)).toEqual({ subAgent: true, parentSessionId: "parent", agentName: "Reviewer" });
    expect(readSubAgentMetadata(JSON.stringify(source))).toEqual(readSubAgentMetadata(source));
    expect(readSubAgentMetadata("subagent")).toEqual({ subAgent: true });
    expect(readSubAgentMetadata("cli")).toEqual({});
  });
  it("recognizes peer summaries and camel-case app-server relationships", () => {
    expect(readSubAgentMetadata({ parentSessionId: "parent", agentName: "Reviewer" })).toEqual({ subAgent: true, parentSessionId: "parent", agentName: "Reviewer" });
    expect(readSubAgentMetadata({ source: { subAgent: { threadSpawn: { parentThreadId: "parent", agentNickname: "Reviewer" } } } })).toEqual({ subAgent: true, parentSessionId: "parent", agentName: "Reviewer" });
    expect(readSubAgentMetadata({ source: "cli" })).toEqual({});
    expect(readSubAgentMetadata({ subAgent: false, source: "cli" })).toEqual({});
  });
  it("excludes inherited child titles and duplicate IDs while preserving different parent chats", () => {
    const parent = { id: "parent", title: "Evaluate", status: "running" as const };
    expect(filterCliSessionsBySection([parent, parent, { ...parent, id: "other" }, { ...parent, id: "child", subAgent: true }, { ...parent, id: "peer-child", parentSessionId: "parent" }, { ...parent, id: "old", archived: true }], "active").map((item) => item.id)).toEqual(["parent", "other"]);
  });
  it("moves MCP sessions between MCP and Archive without changing their identity", () => {
    const mcp = { id: "mcp", title: "MCP task", status: "idle" as const, startedBy: { id: "local-mcp", name: "Local Codex Manager MCP" } };
    const active = { id: "active", title: "Chat", status: "idle" as const };
    const archived = { id: "archived", title: "Old chat", status: "idle" as const, archived: true };
    expect(filterCliSessionsByView([mcp, active, archived], "system").map(item => item.id)).toEqual(["mcp"]);
    expect(filterCliSessionsByView([mcp, active, archived], "active").map(item => item.id)).toEqual(["active"]);
    expect(filterCliSessionsByView([mcp, active, archived], "archived").map(item => item.id)).toEqual(["archived"]);
    expect(filterCliSessionsByView([mcp, active, archived], "all").map(item => item.id)).toEqual(["mcp", "active"]);
    const external = { ...mcp, id: 'external', startedBy: { id: 'token-id', name: 'Client', mcp: true } };
    const stale = { ...external, startedBy: undefined };
    const combined = [external, stale, mcp, active, archived];
    expect(filterCliSessionsByView(combined, "all")).toEqual([external, mcp, active]);
    expect(filterCliSessionsByView(combined, "active")).toEqual([active]);
    expect(filterCliSessionsByView(combined, "system")).toEqual([external, mcp]);
    const archivedMcp = { ...mcp, archived: true };
    const archivedRows = [archivedMcp, active, archived];
    expect(filterCliSessionsByView(archivedRows, "archived")).toEqual([archivedMcp, archived]);
    expect(filterCliSessionsByView(archivedRows, "system")).toEqual([]);
    expect(filterCliSessionsByView(archivedRows, "all")).toEqual([active]);
    const restoredRows = [{ ...archivedMcp, archived: false }, active, archived];
    expect(filterCliSessionsByView(restoredRows, "system").map(item => item.id)).toEqual([mcp.id]);
    expect(filterCliSessionsByView(restoredRows, "archived")).toEqual([archived]);
  });
});
