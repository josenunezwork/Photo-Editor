/**
 * The exam: how well an AI program drives the open editor by commands. Run by hand; it starts a browser and programs.
 *   GIMPSHOP_FAST_BUILD=1 VITE_GIMPSHOP_DRIVER=true npx vite build --outDir .tmp/agent-exam-dist
 *   npx vite preview --port 8112 --strictPort --host 127.0.0.1 --outDir .tmp/agent-exam-dist
 *   npx vite-node scripts/agent-exam/run.ts --photos <folder> --out <folder> [--model haiku] [--only id,id] [--at-once 3]
 *   … --hard        the forty hard jobs of hardTasks.ts instead of the sixty
 *   … --places      the twenty-four jobs about one place in a photo (placeTasks.ts); with --no-map, without the numbered map
 *   … --prove       with --hard: runs the right and the wrong solution of hardSolutions.ts and says what each check answers
 *   … --replay    with --out: does again, without a program, what the first record of each task did, and checks and pictures it
 *   … --rehearse    no program: opens every task, and says which checks are already true before anything was done
 * The records in --out hold every call and answer, but no picture. `--photos` needs the files named in tasks.ts.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bench, type Desk, type ToolAnswer, type ToolCall } from './bench';
import { SOLUTIONS, type Call } from './hardSolutions';
import { HARD_TASKS } from './hardTasks';
import { PLACE_TASKS } from './placeTasks';
import { TASKS, type Kind, type Rest, type Task } from './tasks';

type Mark = 'right' | 'wrong' | 'gave up' | 'needs a person';
type Step = Readonly<{ tool: string; input: Record<string, unknown>; answer: string; refused: boolean }>;
export type Result = Readonly<{ id: string; kind: Kind; ask: string; model: string; mark: Mark; wrong: string | null; turns: number; seconds: number; said: string; steps: readonly Step[]; history: readonly string[] }>;

const option = (name: string, otherwise: string): string => { const at = process.argv.indexOf(name); return at < 0 ? otherwise : process.argv[at + 1]!; };
const here = dirname(fileURLToPath(import.meta.url));
const url = option('--url', 'http://127.0.0.1:8112/'), model = option('--model', 'haiku'), only = option('--only', '');
const photos = option('--photos', '').replace(/^~/u, homedir()), out = option('--out', '');
const isHard = process.argv.includes('--hard');
/** The two commands of the map are not found, read or run: what programs could do before them. */
const hidden = process.argv.includes('--no-map') ? /^editor\.select\.(?:parts|photo-map)$/u : null;
const chosen = (process.argv.includes('--places') ? PLACE_TASKS : isHard ? HARD_TASKS : TASKS).filter((task) => only === '' || only.split(',').includes(task.id));
const LONGEST = 900_000;

const SYSTEM = 'You operate a photo editor for a person, with the tools of the server "editor". One photo is open. Do what the person asks, all of it and nothing else, then call `done`. '
  + 'Find a command, read what it wants, run it, and check the result before you go on. Nobody can answer questions or click anything. If something cannot be done, leave the photo as it was and say so in `done`.'
  // The line about the map in the guide that every program gets (agentPlaybook.ts).
  + (hidden ? '' : ' The main thing in a photo as a whole, or all behind it, is editor.select.subject. To change one other place, or one part of a thing, run editor.select.photo-map with picture true: it numbers the parts. One thing in light and shadow often has several numbers: name them all. '
    + 'Then run editor.select.parts with a sum such as 12 + 13 - 4 and picture true, look at what is selected, and run the edit itself. A shadow, a glow or a patch of light has no sharp edge: end the sum with grow and soft, each a hundredth of the photo\'s width, such as grow 25, soft 25. Never guess pixel coordinates.');

const open = (bench: Bench, task: Task) => bench.open(typeof task.photo === 'string' ? join(photos, task.photo) : task.photo, task.start ?? [], { folder: photos, ...(hidden ? { hidden } : {}), ...task.desk });

/** What a check may read besides the open photo: what the program said, the files it saved, and every other open photo. */
async function rest(desk: Desk, task: Task, said: string): Promise<Rest> {
  const names = [...(task.desk?.open ?? []), ...(task.desk?.project ?? [])];
  if (names.length === 0) return { said, files: await desk.saved(), photos: new Map() };
  const after = await desk.seeAll(), photos_ = new Map<string, Rest['photos'] extends ReadonlyMap<string, infer Photo> ? Photo : never>();
  for (const name of [...(typeof task.photo === 'string' ? [task.photo] : []), ...names]) {
    const fresh = await bench.open(join(photos, name), []), plain = name.replace(/\.\w+$/u, '');
    photos_.set(plain, { before: await fresh.see(), after: after.get(plain) ?? [] }); await fresh.close();
  }
  return { said, files: await desk.saved(), photos: photos_ };
}

/** Runs the program with the seven tools and no others, in an empty folder, without the settings of this computer. */
function runProgram(ask: string, folder: string): Promise<{ turns: number; text: string; problem: string }> {
  const servers = join(folder, 'servers.json');
  writeFileSync(servers, JSON.stringify({ mcpServers: { editor: { command: process.execPath, args: [join(here, 'tools.ts')], env: { EXAM_FOLDER: folder, ...(isHard ? { EXAM_HARD: 'yes' } : {}) } } } }));
  // Only what a program needs to start: it signs in with the login of this computer and never with a key from the surroundings.
  const env = Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'LANG', 'TERM'].flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
  return new Promise((resolve) => {
    const child = spawn(join(homedir(), '.local/bin/claude'), ['-p', ask, '--model', model, '--system-prompt', SYSTEM, '--strict-mcp-config', '--mcp-config', servers,
      '--tools', '', '--allowedTools', 'mcp__editor', '--max-turns', isHard ? '90' : '25', '--permission-mode', 'default', '--setting-sources', 'project,local', '--no-session-persistence', '--output-format', 'json'],
      { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '', problem = '';
    child.stdout.on('data', (part: Buffer) => { said += part.toString(); });
    child.stderr.on('data', (part: Buffer) => { problem += part.toString(); });
    const clock = setTimeout(() => child.kill(), LONGEST);
    child.on('close', () => {
      clearTimeout(clock);
      try {
        const last = [JSON.parse(said) as { num_turns?: number; result?: string; subtype?: string; is_error?: boolean }].flat().at(-1)!;
        resolve({ turns: last.num_turns ?? 0, text: last.result ?? '', problem: last.is_error ? `${last.subtype ?? ''} ${last.result ?? ''}`.trim() : '' });
      } catch { resolve({ turns: 0, text: '', problem: `no answer: ${said.slice(0, 300)} ${problem.slice(0, 300)}` }); }
    });
  });
}

async function sit(bench: Bench, task: Task): Promise<Result> {
  const desk = await open(bench, task);
  const steps: Step[] = [];
  let summary = '';
  const folder = mkdtempSync(join(tmpdir(), 'agent-exam-'));
  let over = false;
  /** Answers the calls that `tools.ts` lays into the folder, one after the other. */
  const answerCalls = async () => {
    for (let number = 1; !over;) {
      const name = join(folder, String(number));
      if (!existsSync(`${name}.call.json`)) { await new Promise((later) => { setTimeout(later, 15); }); continue; }
      const call = JSON.parse(readFileSync(`${name}.call.json`, 'utf8')) as ToolCall;
      if (call.tool === 'done') summary = String(call.input.summary ?? '');
      const answer: ToolAnswer = call.tool === 'done' ? { text: 'Thank you.' } : await desk.use(call).catch((error: unknown) => ({ refused: String(error) }));
      steps.push({ tool: call.tool, input: call.input, answer: answer.jpeg ? `(a picture)${answer.text ?? ''}` : answer.refused ?? answer.text ?? '', refused: answer.refused !== undefined });
      writeFileSync(`${name}.part`, JSON.stringify(answer)); renameSync(`${name}.part`, `${name}.answer.json`);
      number += 1;
    }
  };
  try {
    const before = await desk.see(), started = Date.now();
    const answering = answerCalls();
    const { turns, text, problem } = await runProgram(task.ask, folder);
    over = true; await answering;
    const seconds = Math.round((Date.now() - started) / 1000);
    if (steps.length === 0 && problem) throw new Error(`The program did not start: ${problem}`);
    const after = await desk.see(), wrong = task.check(before, after, await rest(desk, task, summary || text));
    const mark: Mark = wrong === null ? 'right' : steps.some((step) => step.refused && step.answer.includes('confirmation-required')) ? 'needs a person'
      : JSON.stringify([after.doc.undo, after.doc.guides]) === JSON.stringify([before.doc.undo, before.doc.guides]) ? 'gave up' : 'wrong';
    return { id: task.id, kind: task.kind, ask: task.ask, model, mark, wrong, turns, seconds, said: summary || text || problem, steps, history: after.doc.undo };
  } finally { over = true; rmSync(folder, { recursive: true, force: true }); await desk.close(); }
}

/** Runs both solutions made by hand: the check has to take the one and refuse the other. */
async function prove(task: Task): Promise<void> {
  const answers: string[] = [];
  for (const which of ['right', 'wrong'] as const) {
    const solution = SOLUTIONS[task.id]?.[which];
    if (!solution) { answers.push(`${which}: none`); continue; }
    const desk = await open(bench, task), before = await desk.see(), trouble: string[] = [];
    const projectIds = new Map<string, string>();
    if (task.desk?.project) for (const one of (JSON.parse((await desk.use({ tool: 'project_photos', input: {} })).text ?? '{}') as { documents?: { id: string; displayName: string }[] }).documents ?? []) projectIds.set(one.displayName.replace(/\.\w+$/u, ''), one.id);
    const call = async ([id, parameters]: Call) => {
      if (id === 'tab') { await desk.show(Number(parameters)); return; }
      const answer = await desk.use(id === 'file' ? { tool: 'open_file', input: { file: parameters, as: 'layer' } } : id === 'project' ? { tool: 'open_project_photo', input: { documentId: projectIds.get(String(parameters)) } }
        : { tool: 'run_command', input: { id: `editor.${id}`, ...(parameters ? { parameters } : {}), ...(task.desk?.agreed?.test(`editor.${id}`) ? { confirmed: true } : {}) } });
      if (answer.refused || /"outcome":"(?!completed|invoked)/u.test(answer.text ?? '')) trouble.push(`${id}: ${(answer.refused ?? answer.text ?? '').slice(0, 260)}`);
    };
    for (const one of solution.calls) await call(one);
    const after = await desk.see();
    answers.push(`${which}: ${task.check(before, after, await rest(desk, task, solution.said ?? '')) ?? 'TAKEN'}${trouble.length > 0 ? ` | ${trouble.join(' | ')}` : ''}`);
    const pictures = option('--pictures', '');
    if (pictures) { mkdirSync(pictures, { recursive: true }); writeFileSync(join(pictures, `${task.id}.${which}.jpg`), Buffer.from(await desk.jpeg(700), 'base64')); }
    await desk.close();
  }
  console.log(`${task.id}\n  ${answers.join('\n  ')}`);
}

/** Does again what a program did, so that a check can be mended, or a picture looked at, without another run. */
async function replay(task: Task): Promise<void> {
  const file = join(out, `${task.id}.${model}.1.json`);
  if (!existsSync(file)) { console.log(`${task.id}: no record`); return; }
  const record = JSON.parse(readFileSync(file, 'utf8')) as Result, desk = await open(bench, task), before = await desk.see();
  for (const step of record.steps) if (!step.refused && ['run_command', 'undo', 'open_file', 'open_project_photo'].includes(step.tool)) await desk.use({ tool: step.tool, input: step.input });
  const after = await desk.see(), pictures = option('--pictures', '');
  console.log(`${task.id}: was ${record.mark}, now ${task.check(before, after, await rest(desk, task, record.said)) ?? 'TAKEN'}`);
  if (pictures) { mkdirSync(pictures, { recursive: true }); writeFileSync(join(pictures, `${task.id}.${model}.jpg`), Buffer.from(await desk.jpeg(700), 'base64')); }
  await desk.close();
}

function table(results: readonly Result[]): string {
  const marks: readonly Mark[] = ['right', 'wrong', 'gave up', 'needs a person'];
  const row = (name: string, of: readonly Result[]) => `| ${name} | ${of.length} | ${marks.map((mark) => of.filter((one) => one.mark === mark).length).join(' | ')} | ${(of.reduce((sum, one) => sum + one.turns, 0) / of.length).toFixed(1)} | ${(of.reduce((sum, one) => sum + one.seconds, 0) / of.length).toFixed(0)} |`;
  const kinds = [...new Set(results.map((one) => one.kind))];
  return [`| Tasks | Number | ${marks.join(' | ')} | Turns | Seconds |`, `|${' --- |'.repeat(8)}`, ...kinds.map((kind) => row(kind, results.filter((one) => one.kind === kind))), row('all', results), '',
    ...results.map((one) => `- ${one.id}: ${one.mark}${one.wrong ? ` (${one.wrong})` : ''}; ${one.turns} turns, ${one.seconds} s. ${one.said.replace(/\s+/gu, ' ').slice(0, 220)}`)].join('\n');
}

if (!photos || (!out && !process.argv.includes('--rehearse') && !process.argv.includes('--prove'))) { console.error('Give --photos <folder> and --out <folder>.'); process.exit(2); }
const bench = await Bench.start(url), queue = [...chosen], results: Result[] = [];
const work = async () => {
  for (let task = queue.shift(); task; task = queue.shift()) {
    try {
      if (process.argv.includes('--rehearse')) {
        const desk = await open(bench, task), seen = await desk.see();
        console.log(`${task.id}: ${task.check(seen, seen, { said: '', files: [], photos: new Map() }) ?? 'TRUE BEFORE ANYTHING WAS DONE'}`); await desk.close(); continue;
      }
      if (process.argv.includes('--replay')) { await replay(task); continue; }
      if (process.argv.includes('--prove')) { await prove(task); continue; }
      const result = await sit(bench, task);
      results.push(result); mkdirSync(out, { recursive: true });
      const number = readdirSync(out).filter((name) => name.startsWith(`${task.id}.${model}.`)).length + 1;
      writeFileSync(join(out, `${task.id}.${model}.${number}.json`), JSON.stringify(result, null, 1));
      console.log(`${task.id}: ${result.mark}${result.wrong ? ` (${result.wrong})` : ''}`);
    } catch (error) { console.log(`${task.id}: NOT RUN ${String((error as Error).stack ?? error).slice(0, 1500)}`); }
  }
};
await Promise.all(Array.from({ length: Math.min(process.argv.includes('--prove') ? 8 : 3, Number(option('--at-once', '3'))) }, work));
await bench.close();
if (results.length > 0) console.log(`\n${table(results.sort((a, b) => chosen.findIndex((t) => t.id === a.id) - chosen.findIndex((t) => t.id === b.id)))}`);
