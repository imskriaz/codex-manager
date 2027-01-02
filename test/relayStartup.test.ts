import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const fixture = vi.hoisted(() => ({ exec: vi.fn(), stat: vi.fn(), unlink: vi.fn(), writeFile: vi.fn(), mkdir: vi.fn() }));
const mac = vi.hoisted(() => ({ install: vi.fn(), remove: vi.fn() }));
const boot = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../src/utils/macRelayStartup', () => ({ installMacRelayStartup: mac.install, removeMacRelayStartup: mac.remove }));
vi.mock('../src/utils/windowsBootTask', () => ({ WINDOWS_BOOT_LAUNCHER: 'always-online-relay-start.cmd', windowsBootTask: boot.run }));
vi.mock("child_process", () => ({ execFile: fixture.exec }));
vi.mock("fs/promises", () => ({ stat: fixture.stat, unlink: fixture.unlink, writeFile: fixture.writeFile, mkdir: fixture.mkdir }));
import { installRelayStartup, migrateRelayStartup, removeRelayStartup, resolveNodeExecutable } from "../src/utils/relayStartup";
import { WINDOWS_BOOT_LAUNCHER } from "../src/utils/windowsBootTask";
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
beforeEach(() => {
  Object.defineProperty(process,"platform", { ...platform, value: "win32" });
  vi.stubEnv("APPDATA", "test-appdata");
  fixture.exec.mockImplementation((_command, _args, _options, callback) => { callback(null); });
  fixture.stat.mockResolvedValue({ isFile: () => true });
  fixture.unlink.mockResolvedValue(undefined);
  fixture.writeFile.mockResolvedValue(undefined);
  fixture.mkdir.mockResolvedValue(undefined);
  boot.run.mockResolvedValue({ elevated: true, registration: 'boot' });
});
afterEach(() => { Object.defineProperty(process,"platform",platform); vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("relay startup without generated files", () => {
  it('routes macOS registration and removal to the per-user LaunchAgent', async () => {
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    await installRelayStartup('config', 'script', 'node');
    expect(mac.install).toHaveBeenCalledWith('config', 'script', 'node');
    await installRelayStartup('config', 'script', 'node', false);
    await removeRelayStartup();
    expect(mac.remove).toHaveBeenCalledTimes(2);
    expect(fixture.exec).not.toHaveBeenCalled();
  });
  it("registers the packaged script and removes the legacy launcher only after success", async () => {
    // Mocking process.platform does not change the host's node:path implementation.
    await installRelayStartup("C:/test home/.codex/always-online-relay.json", "C:\\extension\\tools\\always-online-server.js");
    expect(boot.run).toHaveBeenCalledWith('register', 'C:/test home/.codex');
    expect(fixture.writeFile).toHaveBeenCalledWith(expect.stringContaining(WINDOWS_BOOT_LAUNCHER), expect.stringContaining("Windows boot task triggered"), expect.any(Object));
    expect(fixture.unlink).toHaveBeenCalledTimes(1);
    expect(fixture.unlink).not.toHaveBeenCalledWith(expect.stringContaining('.vbs'));
  });
  it("registers a per-user sign-in launcher without requiring the boot task", async () => {
    await installRelayStartup("C:\\test home\\.codex\\always-online-relay.json", "C:\\extension\\tools\\start-node.cjs", "C:\\node path\\node.exe", true, 'login');
    expect(boot.run).not.toHaveBeenCalled();
    expect(fixture.writeFile).toHaveBeenCalledWith(expect.stringContaining('CodexManagerAlwaysOnline.vbs'), expect.stringContaining('shell.Run'), expect.any(Object));
  });
  it("handles missing entries and reports inconclusive removal", async () => {
    boot.run.mockResolvedValue({ elevated: true, registration: 'missing' });
    await removeRelayStartup();
    expect(boot.run).toHaveBeenCalledWith('remove', expect.any(String));
    expect(fixture.unlink).toHaveBeenCalledWith(expect.stringContaining('always-online-relay-start.cmd'));
    expect(fixture.unlink).toHaveBeenCalledWith(expect.stringContaining('CodexManagerAlwaysOnline.vbs'));
    boot.run.mockRejectedValueOnce(new Error("timeout"));
    fixture.unlink.mockClear();
    await expect(removeRelayStartup()).rejects.toThrow("timeout");
    expect(fixture.unlink).toHaveBeenCalledWith(expect.stringContaining('always-online-relay-start.cmd'));
  });
  it("removes only boot startup when system startup is disabled", async () => {
    boot.run.mockResolvedValue({ elevated: false, registration: 'inaccessible' });
    await installRelayStartup("config", "script", "node", false);
    expect(boot.run).toHaveBeenCalledWith('remove', expect.any(String));
    expect(fixture.unlink).toHaveBeenCalledWith(expect.stringContaining(WINDOWS_BOOT_LAUNCHER));
    expect(fixture.unlink).not.toHaveBeenCalledWith(expect.stringContaining('.vbs'));
  });
  it("migrates an existing startup launcher and does not arm a previously disabled host", async () => {
    fixture.exec.mockImplementation((command, _args, _options, callback) =>
      callback(null, command === 'where.exe' ? '' : JSON.stringify({ version: '24.18.0', executable: 'C:\\node\\node.exe' })));
    await migrateRelayStartup("new-storage", "extension");
    expect(boot.run).not.toHaveBeenCalled();
    expect(fixture.writeFile).toHaveBeenCalledWith(expect.stringContaining('.vbs'), expect.any(String), expect.any(Object));
    fixture.exec.mockClear();
    fixture.stat.mockRejectedValueOnce(Object.assign(new Error("missing"),{code:"ENOENT"}));
    fixture.stat.mockRejectedValueOnce(Object.assign(new Error("missing"),{code:"ENOENT"}));
    await migrateRelayStartup("new-storage", "extension");
    expect(fixture.exec).not.toHaveBeenCalled();
  });
  it("leaves non-Windows hosts alone", async () => {
    Object.defineProperty(process,"platform", { ...platform, value: "linux" });
    await installRelayStartup("config", "script"); await removeRelayStartup();
    expect(fixture.exec).not.toHaveBeenCalled(); expect(fixture.unlink).not.toHaveBeenCalled();
  });
  it("prefers an installed compatible Node and falls back past missing or old runtimes", async () => {
    vi.stubEnv("NODE", "missing-node"); vi.stubEnv("NODE_EXE", "old-node");
    fixture.exec.mockImplementation((executable, _args, options, callback) => {
      expect(options.windowsHide).toBe(true);
      if (executable === 'where.exe') callback(new Error('ENOENT'));
      else if (executable === 'missing-node') callback(new Error('ENOENT'));
      else callback(null, JSON.stringify({ version: executable === 'old-node' ? '20.19.0' : '22.13.0', executable: process.execPath }));
    });
    await expect(resolveNodeExecutable()).resolves.toBe(process.execPath);
    expect(fixture.exec.mock.calls.map(call => call[0])).toEqual(['where.exe', 'missing-node', 'old-node', 'node']);
    fixture.exec.mockImplementation((_executable, _args, _options, callback) => callback(new Error('missing or unsupported')));
    await expect(resolveNodeExecutable()).rejects.toThrow('22.13');
  });
  it("uses a custom Node location discovered through the system PATH with a bounded startup probe", async () => {
    vi.stubEnv('NODE', undefined); vi.stubEnv('NODE_EXE', undefined);
    const custom = 'D:\\Custom Tools\\nodejs\\node.exe';
    fixture.exec.mockImplementation((executable, _args, options, callback) => {
      expect(options.timeout).toBeGreaterThan(0);
      expect(options.timeout).toBeLessThanOrEqual(executable === 'where.exe' ? 1000 : 2000);
      if (executable === 'where.exe') callback(null, `${custom}\r\n`);
      else {
        expect(executable).toBe(custom);
        callback(null, JSON.stringify({ version: '24.18.0', executable: custom }));
      }
    });
    await expect(resolveNodeExecutable()).resolves.toBe(custom);
  });
  it("bounds total discovery even when PATH contains many stalled Node executables", async () => {
    let now = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    fixture.exec.mockImplementation((executable, _args, options, callback) => {
      now += options.timeout;
      if (executable === 'where.exe') callback(null, Array.from({ length: 20 }, (_, index) => `D:\\Node ${index}\\node.exe`).join('\r\n'));
      else callback(Object.assign(new Error('stalled'), { killed: true }));
    });
    try {
      await expect(resolveNodeExecutable()).rejects.toThrow('5 second deadline');
      expect(now).toBeLessThanOrEqual(5000);
      expect(fixture.exec).toHaveBeenCalledTimes(3);
      expect(fixture.exec.mock.calls.at(-1)?.[0]).toBe(process.execPath);
    } finally { clock.mockRestore(); }
  });
  it("reserves a verified VS Code fallback when installed runtime probes use their full timeout", async () => {
    vi.stubEnv('NODE', 'stalled-node'); vi.stubEnv('NODE_EXE', undefined);
    let now = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    fixture.exec.mockImplementation((executable, _args, options, callback) => {
      if (executable === process.execPath) {
        now += 1500;
        expect(options.timeout).toBeGreaterThanOrEqual(1500);
        callback(null, JSON.stringify({version:'24.22.1',executable:process.execPath}));
      } else {
        now += options.timeout;
        callback(executable === 'where.exe' ? null : Object.assign(new Error('stalled'), {killed:true}), executable === 'where.exe' ? 'D:\\Slow Node\\node.exe' : undefined);
      }
    });
    try {
      await expect(resolveNodeExecutable()).resolves.toBe(process.execPath);
      expect(now).toBeLessThanOrEqual(5000);
    } finally { clock.mockRestore(); }
  });
  it("quotes spaces and preserves the startup log in the boot launcher", async () => {
    await installRelayStartup("C:\\user's home\\config.json", "C:\\extension\\start-node.cjs", "C:\\node path\\node.exe");
    const launcher = fixture.writeFile.mock.calls[0]![1];
    expect(launcher).toContain('"C:\\node path\\node.exe"');
    expect(launcher).toContain('"C:\\user\'s home\\config.json"');
    expect(launcher).toContain("always-online-relay-startup.log");
  });
});
