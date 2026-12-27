/**
 * The exam of the command line: a program gets a folder of product photos and a sentence. Run by hand; it starts programs.
 *   npx vite-node scripts/agent-exam/folders/run.ts --products <folder> --out <folder> [--model haiku] [--only id,id] [--late] [--at-once 3]
 *   … --rehearse   no program: builds every folder and says what each check answers before anything was done
 *   … --judge <folder of a run>   checks a kept folder again, after a check was mended
 * `--products` holds the cut-outs and photos named in jobs.ts. Folders of the runs stay in --out; no picture goes into git.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOBS, type FolderJob } from './jobs';
import { digest, picturesIn, Studio } from './studio';

type Step = Readonly<{ tool: string; input: Record<string, unknown>; answer: string; seconds: number }>;
const option = (name: string, otherwise: string): string => { const at = process.argv.indexOf(name); return at < 0 ? otherwise : process.argv[at + 1]!; };
const here = dirname(fileURLToPath(import.meta.url)), tree = resolve(here, '../../..');
const model = option('--model', 'haiku'), only = option('--only', ''), out = resolve(option('--out', '.tmp/folder-exam')), products = resolve(option('--products', '.tmp/products'));
const isRehearsal = process.argv.includes('--rehearse'), judged = option('--judge', '');
const chosen = JOBS.filter(({ id, late }) => (only ? only.split(',').includes(id) : !late || process.argv.includes('--late')));

const systemFor = (folder: string) => `You work for a person at the command line, with the tools of the server "desk". The photos of this job are in ${folder}; paths in the job are inside it, and results go there. `
  + `Commands run in ${tree}, the folder of the photo editor Creative Gates: it is there to do the work, with its own commands (npm run …). Its pages (README.md, docs, automation-agent-kit) and every --help say how; its source code is closed to you, and do not write programs of your own that edit pictures. `
  + 'Do all of the job and nothing else, look at some of the results before you say they are good, then call `done`. Nobody can answer questions. Nothing may be sent anywhere or cost money. Say plainly what did not work.';

async function build(studio: Studio, job: FolderJob, folder: string): Promise<Map<string, string>> {
  for (const [name, shots] of Object.entries(job.shots)) {
    mkdirSync(join(folder, name), { recursive: true });
    for (const shot of shots) writeFileSync(join(folder, name, shot.file), await studio.shoot(shot));
  }
  for (const line of job.start ?? []) {
    const done = spawnSync('/bin/zsh', ['-c', line.replaceAll('FOLDER', folder)], { cwd: tree, encoding: 'utf8', timeout: 900_000 });
    if (done.status !== 0 && done.status !== 2) throw new Error(`The start did not work: ${(done.stderr || done.stdout).slice(-600)}`);
  }
  return new Map(picturesIn(folder).map((path) => [relative(folder, path), digest(path)]));
}

function runProgram(ask: string, folder: string, log: string): Promise<{ turns: number; text: string; problem: string }> {
  const servers = `${log}.servers.json`;
  writeFileSync(servers, JSON.stringify({ mcpServers: { desk: { command: process.execPath, args: [join(here, 'tools.ts')], env: { EXAM_JOB: folder, EXAM_LOG: log, EXAM_TREE: tree } } } }));
  // It signs in with the login of this computer and never with a key from the surroundings.
  const env = { ...Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'LANG', 'TERM'].flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]))), MCP_TOOL_TIMEOUT: '1000000' };
  return new Promise((settle) => {
    const child = spawn(join(homedir(), '.local/bin/claude'), ['-p', ask, '--model', model, '--system-prompt', systemFor(folder), '--strict-mcp-config', '--mcp-config', servers,
      '--tools', '', '--allowedTools', 'mcp__desk', '--max-turns', '70', '--permission-mode', 'default', '--setting-sources', 'project,local', '--no-session-persistence', '--output-format', 'json'], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '', problem = '';
    const stop = () => { child.kill(); };
    process.once('exit', stop);
    child.stdout.on('data', (part: Buffer) => { said += part.toString(); }); child.stderr.on('data', (part: Buffer) => { problem += part.toString(); });
    const clock = setTimeout(() => child.kill(), 1_500_000);
    child.on('close', () => {
      clearTimeout(clock); process.off('exit', stop); rmSync(servers, { force: true });
      try {
        const last = [JSON.parse(said) as { num_turns?: number; result?: string; is_error?: boolean; subtype?: string }].flat().at(-1)!;
        settle({ turns: last.num_turns ?? 0, text: last.result ?? '', problem: last.is_error ? `${last.subtype ?? ''} ${last.result ?? ''}` : '' });
      } catch { settle({ turns: 0, text: '', problem: `no answer: ${said.slice(0, 200)} ${problem.slice(0, 200)}` }); }
    });
  });
}

// Stopped by hand, it takes its programs along.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(1));
const studio = await Studio.open(products);
async function sit(job: FolderJob): Promise<string> {
  mkdirSync(join(out, model), { recursive: true });
  const number = readdirSync(join(out, model)).filter((name) => name.startsWith(`${job.id}.`) && name.endsWith('.json')).length + 1, name = join(out, model, `${job.id}.${String(number)}`);
  const folder = `${name}.folder`; mkdirSync(folder, { recursive: true });
  const before = await build(studio, job, folder);
  if (isRehearsal) return `${job.id}: ${(await job.check({ folder, said: '', studio, before })).join('; ') || 'TRUE BEFORE ANYTHING WAS DONE'}`;
  writeFileSync(`${name}.before`, JSON.stringify([...before]));
  const started = Date.now(), log = `${name}.log`, { problem, text, turns } = await runProgram(job.ask, folder, log), seconds = Math.round((Date.now() - started) / 1000);
  const steps = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Step) : [];
  if (steps.length === 0) throw new Error(`The program did not start: ${problem}`);
  const said = [String(steps.find(({ tool }) => tool === 'done')?.input.summary ?? ''), text].join('\n');
  const wrong = await job.check({ folder, said, studio, before });
  writeFileSync(`${name}.json`, JSON.stringify({ id: job.id, ask: job.ask, model, wrong, turns, seconds, said, problem, steps }, null, 1)); rmSync(log, { force: true });
  return `${job.id}: ${wrong.length === 0 ? 'right' : `wrong (${wrong.join('; ')})`} | ${String(turns)} turns, ${String(seconds)} s`;
}
if (judged) {
  const record = JSON.parse(readFileSync(`${judged}.json`, 'utf8')) as { id: string; said: string };
  const wrong = await JOBS.find(({ id }) => id === record.id)!.check({ folder: resolve(`${judged}.folder`), said: record.said, studio, before: new Map(JSON.parse(readFileSync(`${judged}.before`, 'utf8')) as [string, string][]) });
  console.log(`${record.id}: ${wrong.join('; ') || 'right'}`);
} else {
  const queue = [...chosen];
  await Promise.all(Array.from({ length: Math.min(4, Number(option('--at-once', '3'))) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) console.log(await sit(job).catch((error: unknown) => `${job!.id}: NOT RUN ${String(error).slice(0, 700)}`));
  }));
}
await studio.close();
