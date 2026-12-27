#!/usr/bin/env node
/* Registers the Manager MCP server for Claude Code, Codex and Antigravity at user scope.
 * Safe to repeat: only an entry Manager created is ever replaced. No credential is stored. */
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const NAME = 'codex-manager';
const OWNER = 'codex-manager-setup';
const LABELS = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };

const claudeConfigFile = (env = process.env) => path.join(env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : os.homedir(), '.claude.json');
const antigravityConfigFile = () => path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');

/** Client output can repeat configured values, so it is never included in an error. */
function runCli(executable, node, args, label) {
  const script = /\.(?:c|m)?js$/i.test(executable);
  const env = { ...process.env };
  delete env.CLAUDECODE;
  return new Promise((resolve, reject) => execFile(script ? node : executable, script ? [executable, ...args] : args,
    { cwd: os.homedir(), env, windowsHide: true, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
    (error, stdout) => error ? reject(new Error(`${label} could not read or update its MCP configuration. Check that its "mcp list" command works, then retry.`)) : resolve(stdout)));
}

async function readJson(file, label) {
  let raw;
  try { raw = await fs.readFile(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`${label} settings could not be read. Existing configuration was preserved.`);
  }
  if (!raw.trim()) return {};
  try {
    const value = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Reported below without the contents. */ }
  throw new Error(`${label} settings are not valid JSON. Existing configuration was preserved.`);
}

function client(name, { executable, node, configFile, run }) {
  const label = LABELS[name];
  const cli = args => run(executable, node, args, label);
  const envArgs = (flag, env) => Object.entries(env).flatMap(([key, value]) => [flag, `${key}=${value}`]);
  if (name === 'claude') {
    const file = configFile ?? claudeConfigFile();
    const read = async () => (await readJson(file, label)).mcpServers?.[NAME];
    return { read, write: async (entry, previous) => {
      if (previous) await cli(['mcp', 'remove', NAME, '-s', 'user']);
      try { await cli(['mcp', 'add', NAME, '-s', 'user', ...envArgs('-e', entry.env), '--', entry.command, ...entry.args]); }
      catch (error) {
        if (previous && !await read().catch(() => previous)) await cli(['mcp', 'add-json', NAME, JSON.stringify(previous), '-s', 'user'])
          .catch(() => { throw new Error('Claude Code removed the previous Codex Manager MCP entry but could not save the new one. Retry setup.'); });
        throw error;
      }
    } };
  }
  if (name === 'codex') return {
    read: async () => {
      let entries;
      try { entries = JSON.parse(await cli(['mcp', 'list', '--json'])); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
      if (!Array.isArray(entries)) throw new Error('Codex returned an invalid MCP server list. Existing configuration was preserved.');
      const entry = entries.find(item => item.name === NAME);
      return entry && { ...entry.transport, disabled: entry.enabled === false };
    },
    write: entry => cli(['mcp', 'add', NAME, ...envArgs('--env', entry.env), '--', entry.command, ...entry.args])
  };
  const file = configFile ?? antigravityConfigFile();
  return {
    read: async () => (await readJson(file, label)).mcpServers?.[NAME],
    write: async entry => {
      const config = await readJson(file, label);
      config.mcpServers = { ...config.mcpServers, [NAME]: entry };
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      try { await fs.writeFile(temporary, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 }); await fs.rename(temporary, file); }
      finally { await fs.rm(temporary, { force: true }); }
    }
  };
}

/** Earlier Manager versions saved entries without the owner mark, always from an installed build or extension folder. */
function managerCreated(entry) {
  const env = entry.env ?? {};
  if (env.CODEX_MANAGER_REGISTERED_BY === OWNER) return true;
  return entry.args?.length === 1 && /[\\/](?:standalone-builds[\\/]build-|extensions[\\/])[^\\/]+[\\/]tools[\\/]codex-manager-mcp\.mjs$/i.test(entry.args[0]) &&
    Object.keys(env).sort().join() === 'CODEX_MANAGER_STORAGE_ROOT,CODEX_MANAGER_TRANSPORT' && env.CODEX_MANAGER_TRANSPORT === 'local';
}

const same = (entry, wanted) => entry?.command === wanted.command && JSON.stringify(entry.args) === JSON.stringify(wanted.args) &&
  Object.keys(entry.env ?? {}).length === Object.keys(wanted.env).length && Object.entries(wanted.env).every(([key, value]) => entry.env[key] === value);

/** Returns { status: 'added' | 'updated' | 'unchanged' | 'preserved' | 'disabled', message }. */
async function setupMcpClient(name, { executable, node, script, storageRoot, configFile, run = runCli }) {
  const label = LABELS[name];
  if (!label) throw new Error('Choose claude, codex or antigravity.');
  await fs.access(script);
  const target = client(name, { executable, node, configFile, run });
  const entry = await target.read();
  if (entry?.disabled) return { status: 'disabled', message: `${label}: the existing codex-manager entry is disabled and was left unchanged. Enable it in ${label} to use it.` };
  if (entry && !managerCreated(entry)) return { status: 'preserved', message: `${label}: an existing user-managed codex-manager entry was preserved.` };
  const wanted = { command: node, args: [script], env: { CODEX_MANAGER_TRANSPORT: 'local', CODEX_MANAGER_STORAGE_ROOT: storageRoot, CODEX_MANAGER_REGISTERED_BY: OWNER } };
  if (same(entry, wanted)) return { status: 'unchanged', message: `${label}: Codex Manager MCP is already registered.` };
  await target.write(wanted, entry);
  if (!same(await target.read(), wanted)) throw new Error(`${label} did not save the Codex Manager MCP entry. Retry setup.`);
  return { status: entry ? 'updated' : 'added', message: `${label}: Codex Manager MCP is registered for new sessions.` };
}

async function findClient(name) {
  const windows = process.platform === 'win32', home = os.homedir();
  const exe = value => windows ? `${value}.exe` : value;
  const [override, command, packaged] = {
    claude: ['CLAUDE_CLI_PATH', 'claude', [['@anthropic-ai', 'claude-code', 'bin', 'claude.exe'], ['@anthropic-ai', 'claude-code', 'cli.js']]],
    codex: ['CODEX_CLI_PATH', 'codex', [['@openai', 'codex', 'bin', 'codex.js']]],
    antigravity: ['ANTIGRAVITY_CLI_PATH', 'agy', []]
  }[name];
  const candidates = [process.env[override], path.join(home, '.local', 'bin', exe(command))];
  for (const root of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean))
    candidates.push(...packaged.map(parts => path.join(root, 'node_modules', ...parts)), path.join(root, exe(command)));
  for (const candidate of candidates) {
    // Windows command shims need a shell, so use the program they start instead.
    if (candidate && !/\.(?:cmd|bat|ps1)$/i.test(candidate) && await fs.stat(candidate).then(stat => stat.isFile(), () => false)) return candidate;
  }
  return undefined;
}

module.exports = { MCP_OWNER: OWNER, setupMcpClient, claudeConfigFile, antigravityConfigFile };

if (require.main === module) {
  (async () => {
    const requested = process.argv.slice(2);
    const unknown = requested.filter(name => !Object.hasOwn(LABELS, name));
    if (unknown.length) throw new Error(`Unknown client: ${unknown.join(', ')}. Choose claude, codex or antigravity, or give none to set up every installed client.`);
    const storageRoot = path.resolve(process.env.CODEX_MANAGER_STORAGE_ROOT || path.join(os.homedir(), '.codex'));
    let found = 0;
    for (const name of requested.length ? requested : Object.keys(LABELS)) {
      const executable = await findClient(name);
      if (!executable) {
        console.log(`${LABELS[name]}: not installed.`);
        if (requested.length) process.exitCode = 1;
        continue;
      }
      found++;
      try { console.log((await setupMcpClient(name, { executable, node: process.execPath, script: path.join(__dirname, 'codex-manager-mcp.mjs'), storageRoot })).message); }
      catch (error) { console.error(error.message); process.exitCode = 1; }
    }
    if (found) console.log('Start a new session in each client to load the server.');
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}
