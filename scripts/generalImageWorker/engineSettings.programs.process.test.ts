import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_HEADER, parseGeneralImageEngineProblemHeader } from '@/lib/automation/generalImage/engineProblem';
import type { EngineSettings } from './engineSettings';

// The real engine program with stand-in tools: each writes down every start and the names of the variables it got.
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const ORIGIN = 'http://127.0.0.1:5173';
const KEYS = ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY'];
const PASSED_ON = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'NO_COLOR', 'AGY_CLI_DISABLE_AUTO_UPDATE', 'CODEX_HOME'];
const OLD = `5:${'0'.repeat(64)}:0.9`;
interface Start { readonly tool: string; readonly argument: string; readonly names: readonly string[] }
interface Tools { readonly planner: string; readonly critic: string }

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)); });
});

// An engine with an online model reads that provider's model list for its status: here nothing leaves this computer.
const OFFLINE = `--import=data:text/javascript,${encodeURIComponent("globalThis.fetch = async () => { throw new Error('offline test'); };")}`;

/** Starts the engine, asks its status once (which checks both tools), stops it, and returns what was started and refused. */
async function run(usual: (tools: Tools) => EngineSettings, other?: (tools: Tools) => EngineSettings): Promise<{ starts: Start[]; problem: string | null }> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-programs-'));
  roots.push(root);
  const log = join(root, 'starts'), home = join(root, 'home'), bin = join(root, 'bin'), config = join(home, '.config', 'gimpshop');
  await writeFile(log, '');
  await mkdir(config, { recursive: true });
  await mkdir(bin);
  const place = async (path: string, tool: string) => {
    // `__CF_USER_TEXT_ENCODING` is added by macOS itself.
    await writeFile(path, `#!${process.execPath}
const names = Object.keys(process.env).filter(name => name !== '__CF_USER_TEXT_ENCODING');
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ tool: ${JSON.stringify(tool)}, argument: process.argv[2] ?? '', names }) + '\\n');
if (process.argv[2] === '--version') { console.log('1.0.0'); process.exit(0); }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line);
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? { protocolVersion: 1 } : method === 'session/new' ? { sessionId: 's' } : {} }));
}).on('close', () => process.exit(0));
`);
    await chmod(path, 0o700);
    return path;
  };
  const tools = { planner: await place(join(root, 'planner-tool'), 'planner'), critic: await place(join(root, 'critic-tool'), 'critic') };
  // Found by name, too: nothing may look a tool up on the search path.
  for (const name of ['agy', 'codex', 'claude']) await place(join(bin, name), `path:${name}`);
  const save = async (path: string, settings: EngineSettings) => writeFile(path, JSON.stringify({ sandbox: 'optional', 'docker-socket': join(root, 'no-docker.sock'), 'image-provider': 'none', ...settings }));
  await save(join(config, 'engine.json'), usual(tools));
  if (other) await save(join(root, 'other.json'), other(tools));
  const port = await freePort();
  const child = spawn(join(process.cwd(), 'node_modules', '.bin', 'vite-node'), ['scripts/generalImageWorker/engine.ts', '--port', String(port)], {
    env: {
      PATH: [bin, process.env.PATH ?? ''].join(delimiter), HOME: home, TMPDIR: root,
      ...Object.fromEntries(KEYS.map(name => [name, `fake-${name.toLowerCase()}`])), NODE_OPTIONS: OFFLINE,
      ...(other ? { GIMPSHOP_ENGINE_SETTINGS: join(root, 'other.json') } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = new Promise<void>(resolve => { child.once('close', () => resolve()); });
  const starts = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Start);
  try {
    let output = '';
    const token = await new Promise<string>((resolve, reject) => {
      const read = (chunk: Buffer) => { output += chunk.toString('utf8'); const found = /#engine=([a-f0-9]+)\n/.exec(output); if (found) resolve(found[1]!); };
      child.stdout.on('data', read); child.stderr.on('data', read);
      child.once('close', () => reject(new Error(`The engine did not start:\n${output}`)));
    });
    const response = await fetch(`http://127.0.0.1:${String(port)}/v1/status`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` } });
    expect(response.status).toBe(200);
    const problem = parseGeneralImageEngineProblemHeader(response.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER))?.kind ?? null;
    // A tool that was accepted is also started for work before the first request.
    if ((await starts()).length > 0) await expect.poll(async () => (await starts()).some(start => start.argument === 'acp'), { timeout: 60_000 }).toBe(true);
    return { problem, starts: await starts() };
  } finally {
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 20_000);
    await closed;
    clearTimeout(force);
    await rm(join(process.cwd(), '.artifacts', 'image-engine', String(port)), { recursive: true, force: true });
  }
}

const agyPlans = ({ planner }: Tools): EngineSettings => ({ 'planner-provider': 'agy-cli', 'planner-executable': planner });
const agyReviews = (by: string) => ({ critic }: Tools): EngineSettings => ({ 'planner-provider': by, 'critic-provider': 'agy-cli', 'critic-executable': critic }) as EngineSettings;
const codexPlans = ({ planner }: Tools): EngineSettings => ({ 'planner-provider': 'codex-cli', 'planner-executable': planner, 'planner-executable-profile': OLD });

describe('which planner and reviewer programs a start of the engine runs, and what they see', () => {
  it.each<readonly [string, (tools: Tools) => EngineSettings]>([
    ['a planner that is not its fixed version', tools => ({ ...agyPlans(tools), 'planner-executable-profile': OLD })],
    ['a planner that is not the reviewed version', agyPlans],
    ['a reviewer that is not its fixed version', tools => ({ ...agyReviews('gemini')(tools), 'critic-executable-profile': OLD })],
    ['a reviewer that is not the reviewed version', agyReviews('openai')],
    ['neither side its fixed version', tools => ({ ...codexPlans(tools), ...agyReviews('codex-cli')(tools), 'critic-executable-profile': OLD })],
  ])('never starts %s', async (_name, usual) => {
    expect(await run(usual)).toEqual({ problem: 'cli-not-accepted', starts: [] });
  }, 120_000);

  it.each<readonly [string, (tools: Tools) => EngineSettings, ((tools: Tools) => EngineSettings) | undefined]>([
    ['on its own', () => ({ 'planner-provider': 'openai', 'critic-provider': 'gemini' }), undefined],
    ['beside a usual settings file that names accepted tools for both sides', tools => ({ ...agyPlans(tools), 'planner-executable-profile': 'installed', 'critic-provider': 'codex-cli', 'critic-executable': tools.critic }), () => ({ 'planner-provider': 'openai' })],
  ])('an engine that uses only online models starts no program: %s', async (_name, usual, other) => {
    expect(await run(usual, other)).toEqual({ problem: 'sandbox-down', starts: [] });
  }, 120_000);

  it.each<readonly [string, string, (tools: Tools) => EngineSettings]>([
    ['planner', 'planner', tools => ({ ...agyPlans(tools), 'planner-executable-profile': 'installed', 'critic-provider': 'openai' })],
    ['reviewer', 'critic', tools => ({ ...agyReviews('gemini')(tools), 'critic-executable-profile': 'installed' })],
    ['reviewer beside a planner that is not its fixed version', 'critic', tools => ({ ...codexPlans(tools), ...agyReviews('codex-cli')(tools), 'critic-executable-profile': 'installed' })],
  ])('starts only the accepted installed %s, and shows it no key', async (_name, side, usual) => {
    const result = await run(usual);
    expect(new Set(result.starts.map(start => start.tool))).toEqual(new Set([side]));
    expect(result.starts[0]!.argument).toBe('--version');
    for (const { argument, names } of result.starts) expect(names.filter(name => !PASSED_ON.includes(name)), argument).toEqual([]);
  }, 120_000);
});
