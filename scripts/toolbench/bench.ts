/**
 * The bench of the tools behind cg, and of the app's image library under them: cases whose right answer is known, through the real locked Python and the app's own services. It asks no model and sends nothing.
 *   npx vite-node scripts/toolbench/bench.ts -- [--short] [--times 2,12,48] [--only "recolor,clear | ball"] [--out <folder>] [--keep]
 * `quality.md` has one row a case: right or wrong, the number from 0 to 100, and whether the tool told the truth of itself (.ok, and .sure where it has one); the same bytes each time. `times.md` has seconds and memory and is another each time.
 * With TOOLBENCH_BUSY=<file>, a call during which that file says "on" does not count: it is left out, and the same command with the same folder measures only what is still missing.
 * To hold two versions against each other, give both runs --things <folder>: the things out of photos are cut out once, by the first run, and the same for both; else another cutter would move the truth too. --against <quality.json of the other> then writes `against.md`: what is better, worse, and newly said falsely.
 * Each judge stands a trial on the scene of each row (decoys.py). Where it fails, the row is NOT PROVEN, counts nowhere, and the bench ends with exit 1.
 * --short takes one or two easy cases of each tool, and the seconds at 2 megapixels of some. --keep lays photo, truth and result of each case beside each other in `seen`, and below them truth and result at the worst place, enlarged.
 */
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';

import { trialTools } from '../../desktop/scripts/askHarness/pyDeskTools';
import { openPyDesk, type CellResult, type PyDesk } from '../../desktop/scripts/pydesk/pyDesk';

const HERE = import.meta.dirname, SAMPLES = resolve(HERE, '../../src/ui/hub/samples'), P3 = '/System/Library/ColorSync/Profiles/Display P3.icc', MB = 1024;
const { values: asked } = parseArgs({ args: process.argv.slice(process.argv.indexOf('--') + 1 || 2), options: { short: { type: 'boolean' }, times: { type: 'string' }, only: { type: 'string' }, out: { type: 'string' }, keep: { type: 'boolean' }, things: { type: 'string' }, against: { type: 'string' }, 'no-quality': { type: 'boolean' } } });
const out = resolve(asked.out ?? 'toolbench-out'), run = promisify(execFile), SOME_TIMED = ['cutout', 'lay', 'recolor', 'shadow on a ground'];
/** More than the desk allows, so that a tool that needs too much is measured and not stopped. */
const LIMITS = { ms: 175_000, mb: 20_000 };
type Row = Readonly<Record<string, string | number | boolean | null>>;
/** Whether its judge stood the trial of decoys.py and could tell right from wrong here. */
const counts = ({ right, unproven }: Row): boolean => !unproven && right !== null;

const wanted = (name: string): boolean => !asked.only || asked.only.split(',').some((one) => name.includes(one.trim()));
const python = (name: string): string => readFileSync(join(HERE, name), 'utf8');
const quoted = (value: string): string => JSON.stringify(value);
/** What a cell wrote down for the bench (write_down in scenes.py): what it prints is cut short where it is long. */
function saidBy({ stopped, why }: CellResult, desk: string): Record<string, unknown> {
  const path = join(at, desk, 'work/bench-said.json');
  if (!existsSync(path)) return { why: stopped ? `stopped: ${stopped}` : why ?? 'no word' };
  try { return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>; } finally { rmSync(path); }
}

/** All processes under this one, by what they hold: the Python of the desk, and the app with its helpers. */
async function held(): Promise<{ readonly python: number; readonly app: number }> {
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,ppid=,rss=,comm=']), rows = stdout.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u.exec(line)).filter((one) => one !== null).map(([, pid, parent, rss, name]) => ({ pid: Number(pid), parent: Number(parent), rss: Number(rss), name: name! }));
  const mine = new Set([process.pid]);
  for (let before = 0; before !== mine.size;) { before = mine.size; for (const one of rows) if (mine.has(one.parent)) mine.add(one.pid); }
  const own = rows.filter(({ name, pid }) => mine.has(pid) && !name.endsWith('/ps')), sum = (some: typeof own): number => Math.round(some.reduce((all, { rss }) => all + rss, 0) / MB), isPython = ({ name }: { readonly name: string }): boolean => /python/iu.test(name);
  return { python: sum(own.filter(isPython)), app: sum(own.filter((one) => !isPython(one))) };
}
async function watched<T>(work: () => Promise<T>): Promise<{ readonly made: T; readonly before: Awaited<ReturnType<typeof held>>; readonly most: Awaited<ReturnType<typeof held>> }> {
  const before = await held(), most = { ...before };
  let isOver = false;
  const watching = (async () => { while (!isOver) { const now = await held(); most.python = Math.max(most.python, now.python); most.app = Math.max(most.app, now.app); await new Promise((done) => { setTimeout(done, 40); }); } })();
  try { return { made: await work(), before, most }; } finally { isOver = true; await watching; }
}

const THINGS = ['dog'], thingFile = (kind: string): string => `bench-thing-${kind}.png`;
const at = realpathSync(mkdtempSync(join(tmpdir(), 'toolbench-')));
const photos = [...['bowl', 'mug', 'shoe', 'backpack', 'lamp', 'vase'].map((name) => join(SAMPLES, `sample-product-${name}.jpg`)), join(SAMPLES, 'sample-photo-dog.jpg'), resolve(HERE, '../../src/lib/image/sample-lake.jpg')];
async function open(name: string): Promise<PyDesk> {
  const folder = join(at, name), own = asked.things ? THINGS.map((kind) => join(resolve(asked.things!), thingFile(kind))).filter((path) => existsSync(path)) : [], desk = await openPyDesk({ folder, photos: [...photos, ...own], tools: trialTools(join(folder, 'cuts')), limits: LIMITS });
  const first = await desk.run(`P3 = bytes.fromhex(${quoted(existsSync(P3) ? readFileSync(P3).toString('hex') : '')})\n${['scenes.py', 'eye.py', 'cases.py', 'pages.py', 'decoys.py', 'times.py'].map(python).join('\n')}`);
  if (!first.ok) throw new Error(`The bench does not load: ${first.why ?? ''}`);
  return desk;
}

/** Cuts the things out of their photos for all runs that are held against each other. */
async function cutThings(): Promise<void> {
  const folder = resolve(asked.things!);
  if (THINGS.every((kind) => existsSync(join(folder, thingFile(kind))))) return;
  const desk = await open('things');
  mkdirSync(folder, { recursive: true });
  for (const kind of THINGS) {
    const made = await desk.run(`cg.save(cut_of(${quoted(kind)}), ${quoted(thingFile(kind))})`), path = join(at, 'things/work', thingFile(kind));
    if (!made.ok || !existsSync(path)) throw new Error(`${kind} was not cut out: ${made.why ?? 'no file'}`);
    cpSync(path, join(folder, thingFile(kind)));
  }
  await desk.close();
}

const ONE = (name: string, isKept: boolean): string => `
name = ${quoted(name)}
c = CASES[name]
row = {'tool': c.tool, 'case': c.name, 'score': None, 'right': False, 'ok': None, 'note': ''}
s = c.build()
before = cg.link.desk.steps[:]
try:
    made = c.call(s)
except Exception as error:
    kind, why = type(error).__name__, str(error).splitlines()[0][:150]
    row['right'] = bool(c.expects and kind in c.expects)
    row['score'], row['note'] = 100 if row['right'] else 0, ('' if row['right'] else 'raised ') + f'{kind}: {why}'
else:
    said = False if getattr(made, 'sure', None) is False else getattr(made, 'ok', None)
    row['ok'] = None if said is None else bool(said)
    told = c.judge(s, made)
    row['score'] = round(float(told['score']), 1)
    word = verdict(told)
    row['right'] = None if word is None else bool(word) and not c.expects
    if word is None:
        # What only an eye can judge has no number.
        row['score'] = None
    row['note'] = '; '.join(one for one in (told.get('note', ''), told.get('note_more', '')) if one)
    row['why'] = str(getattr(made, 'why', '') or '')[:400]
    if ${isKept ? 'True' : 'False'} and isinstance(made, np.ndarray) and made.ndim == 3 and made.shape[2] == 4:
        lay_beside(s, np.asarray(made), 'seen.jpg')
row['unproven'] = 'its trial was not finished'
write_down({**row, 'right': None})
against = prove(name, c, s)
del row['unproven']
if against:
    # Its judge lets a wrong picture through or refuses the right one, so its word is worth nothing.
    row['right'], row['unproven'] = None, '; '.join(against)
write_down(row)
`;

const table = (head: readonly string[], rows: readonly (readonly (string | number)[])[]): string => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.map((one) => String(one).replaceAll('|', '/').replaceAll('\n', ' ')).join(' | ')} |`)].join('\n');
/** What a tool says of itself, held against the truth. */
const honest = ({ ok, right }: Row): string => (ok === null || ok === undefined || right === null ? '-' : ok === right ? 'true' : ok ? 'FALSE FINE' : 'false alarm');

async function quality(): Promise<Row[]> {
  let desk = await open('quality');
  const names = await desk.run(`write_down({'names': list(CASES), 'short': sorted(SHORT)})`), { names: all, short } = saidBy(names, 'quality') as { names: string[]; short: string[] }, rows: Row[] = [];
  const some = all.filter((name) => wanted(name) && (!asked.short || short.includes(name)));
  if (asked.keep) mkdirSync(join(out, 'seen'), { recursive: true });
  for (const [n, name] of some.entries()) {
    const ran = await desk.run(ONE(name, asked.keep === true)), said = saidBy(ran, 'quality'), [tool, title] = name.split(' | ');
    rows.push('tool' in said ? said as Row : { tool: tool!, case: title!, score: null, right: null, ok: null, unproven: `the bench itself failed here: ${String(said.why).split('\n').at(-1) ?? ''}`, note: '' });
    const seen = join(at, 'quality/work/seen.jpg');
    if (asked.keep && existsSync(seen)) { cpSync(seen, join(out, 'seen', `${name.replaceAll(/[^\p{L}\p{N}]+/gu, '-').slice(0, 80)}.jpg`)); rmSync(seen); }
    // What one case ended, the next ones begin anew.
    if (ran.stopped) { await desk.close(); rmSync(join(at, 'quality'), { recursive: true, force: true }); desk = await open('quality'); }
    console.error(`${n + 1}/${some.length} ${name}: ${String(rows.at(-1)!.score)} ${rows.at(-1)!.unproven ? `NOT PROVEN: ${String(rows.at(-1)!.unproven)}` : honest(rows.at(-1)!)}`);
  }
  await desk.close();
  return rows;
}

async function odd(): Promise<Row[]> {
  const desk = await open('odd'), { tools } = saidBy(await desk.run(`write_down({'tools': list(TOOLS)})`), 'odd') as { tools: string[] }, rows: Row[] = [];
  for (const tool of [...tools.filter(wanted), ...(wanted('masks') ? ['masks'] : [])]) {
    const said = saidBy(await desk.run(`write_down({'rows': ${tool === 'masks' ? 'mask_rows()' : `odd_rows(${quoted(tool)})`}})`), 'odd') as { rows?: [string, string, string][]; why?: string };
    for (const [name, way, why] of said.rows ?? [['all', 'broken', String(said.why)]]) rows.push({ tool, case: name, way, note: why });
  }
  await desk.close();
  return rows;
}

/** A file that says "on" while heavy work runs on this Mac: TOOLBENCH_BUSY names it. */
const busy = (): boolean => { const path = process.env.TOOLBENCH_BUSY; return !!path && existsSync(path) && readFileSync(path, 'utf8').trim() === 'on'; };
async function times(sizes: readonly string[]): Promise<Row[]> {
  const path = join(out, 'times.json'), rows: Row[] = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Row[] : [], isThere = (name: string, size: string): boolean => rows.some((one) => one.tool === name && one.size === size);
  for (const size of sizes) {
    if (busy()) { console.error('Other heavy work runs: run the same command again when it is over.'); break; }
    let desk = await open(`times-${size}`), isNew = true;
    const { names } = saidBy(await desk.run(`write_down({'names': list(TIMED)})`), `times-${size}`) as { names: string[] };
    for (const name of names.filter((one) => (asked.short ? SOME_TIMED.includes(one) : wanted(one)) && !isThere(one, size))) {
      if (busy()) break;
      if (isNew) { const made = await desk.run(`s = large_scene(${quoted(size)})\ncg.save(s.img, 'bench-time.jpg')\nif ${quoted(name)}.startswith('layered'): own_page(s)`); if (!made.ok) throw new Error(made.why ?? 'no scene'); isNew = false; }
      const load = loadavg()[0]!, wasBusy = busy(), call = async (): Promise<{ readonly said: Record<string, unknown>; readonly toolMs: number; readonly before: number; readonly python: number; readonly app: number; readonly stopped: boolean }> => {
        const { before, made, most } = await watched(() => desk.run(`timed(${quoted(name)}, s)`));
        return { said: saidBy(made, `times-${size}`), toolMs: made.calls.reduce((all, { ms }) => all + ms, 0), before: before.python, python: most.python, app: most.app, stopped: made.stopped !== null };
      };
      const first = await call();
      let row: Row = { tool: name, size, load: Math.round(load), first: Number(first.said.seconds ?? 0), app: first.toolMs / 1000, python: first.python, python_more: first.python - first.before, app_mb: first.app, up: Number(first.said.up ?? 0) / 1e6, twice: Number(first.said.twice ?? 0) / 1e6, calls: Number(first.said.calls ?? 0), why: String(first.said.why ?? '') };
      if (first.stopped) { await desk.close(); rmSync(join(at, `times-${size}`), { recursive: true, force: true }); desk = await open(`times-${size}`); isNew = true; } else {
        // One pixel of another color is another photo: nothing kept fits, and all is loaded.
        await desk.run(`s.img[0, 0, 0] ^= 64; s.cut[0, 0, 0] ^= 64\nif ${quoted(name)}.startswith('layered'): own_page(s)`);
        const other = await call(), same = other.stopped ? null : await call(), inside = other.stopped ? null : saidBy(await desk.run(`profiled(${quoted(name)}, s)`), `times-${size}`);
        row = { ...row, other: Number(other.said.seconds ?? 0), other_app: other.toolMs / 1000, same: Number(same?.said.seconds ?? 0), python: Math.max(first.python, other.python), app_mb: Math.max(first.app, other.app), inside: JSON.stringify(inside) };
        if (other.stopped) { await desk.close(); rmSync(join(at, `times-${size}`), { recursive: true, force: true }); desk = await open(`times-${size}`); isNew = true; }
      }
      if (wasBusy || busy()) { console.error(`${size} MP ${name}: other heavy work ran, so this does not count`); continue; }
      rows.push(row);
      writeFileSync(path, `${JSON.stringify(rows, null, 1)}\n`);
      console.error(`${size} MP ${name}: first ${String(row.first)} s, other ${String(row.other)} s, same ${String(row.same)} s, python ${String(row.python)} MB, app ${String(row.app_mb)} MB`);
    }
    await desk.close();
  }
  return rows;
}

type Said = { readonly rows: readonly Row[]; readonly strange: readonly Row[] };
/** A step of less than this is none to the eye. */
const STEP = 3;
function against(before: Said, now: Said): string {
  const key = ({ case: name, tool }: Row): string => `${String(tool)} | ${String(name)}`, old = new Map(before.rows.map((one) => [key(one), one])), oldOdd = new Map(before.strange.map((one) => [key(one), one]));
  const pairs = now.rows.flatMap((one) => { const was = old.get(key(one)); return was && counts(one) && counts(was) ? [{ one, was, by: Number(one.score) - Number(was.score) }] : []; });
  const isLost = ({ one, was }: typeof pairs[number]): boolean => was.right === true && one.right !== true, isWon = ({ one, was }: typeof pairs[number]): boolean => was.right !== true && one.right === true;
  const shown = (some: typeof pairs): string => (some.length ? table(['tool', 'case', 'before', 'now', 'it said', 'it says', 'note'], some.map(({ one, was }) => [String(one.tool), String(one.case), `${number(was.score)}${was.right ? '' : ' WRONG'}`, `${number(one.score)}${one.right ? '' : ' WRONG'}`, honest(was), honest(one), `${String(one.note)}${one.why ? ` (it says: ${String(one.why).slice(0, 200)})` : ''}`])) : 'None.');
  const lies = (word: string): typeof pairs => pairs.filter(({ one, was }) => honest(one) === word && honest(was) !== word);
  const odd = now.strange.filter((one) => one.way === 'broken' !== (oldOdd.get(key(one))?.way === 'broken'));
  return `${['# Held against the run before', `${pairs.length} cases are in both and proven in both. Right: ${pairs.filter(({ was }) => was.right).length} before, ${pairs.filter(({ one }) => one.right).length} now. False fine: ${pairs.filter(({ was }) => honest(was) === 'FALSE FINE').length} before, ${pairs.filter(({ one }) => honest(one) === 'FALSE FINE').length} now.`,
    '## Worse', shown(pairs.filter((one) => isLost(one) || (!isWon(one) && one.by <= -STEP))), '## Newly false fine', shown(lies('FALSE FINE')), '## Newly a false alarm', shown(lies('false alarm')), '## Better', shown(pairs.filter((one) => isWon(one) || (!isLost(one) && one.by >= STEP))),
    '## Tells the truth now', shown(pairs.filter(({ one, was }) => honest(one) === 'true' && ['FALSE FINE', 'false alarm'].includes(honest(was)))),
    '## Odd calls that changed', odd.length ? table(['tool', 'given', 'now', 'note'], odd.map((one) => [String(one.tool), String(one.case), String(one.way), String(one.note)])) : 'None.'].join('\n\n')}\n`;
}
/** Of the rows alone whose judge could tell right from wrong. */
const mean = (rows: readonly Row[]): string => { const some = rows.filter(counts); return some.length ? number(some.reduce((all, { score }) => all + Number(score), 0) / some.length) : '-'; };
const number = (value: Row[string] | undefined, digits = 1): string => (typeof value === 'number' ? value.toFixed(digits) : '-');
mkdirSync(out, { recursive: true });
const began = performance.now();
let isShaken = false;
try {
  if (asked.things) await cutThings();
  if (!asked['no-quality']) {
    const rows = await quality(), strange = await odd(), count = (some: readonly Row[], test: (one: Row) => boolean): number => some.filter(test).length, tools = [...new Set(rows.map(({ tool }) => String(tool)))];
    const sum = tools.map((tool) => { const own = rows.filter((one) => one.tool === tool); return [tool, own.length, count(own, ({ right }) => right === true), count(own, ({ right }) => right === false) || '', count(own, ({ right, unproven }) => right === null && !unproven) || '', count(own, ({ unproven }) => !!unproven) || '', mean(own), count(own, (one) => honest(one) === 'FALSE FINE') || '', count(own, (one) => honest(one) === 'false alarm') || '']; });
    const shaken = rows.filter(({ unproven }) => unproven);
    for (const one of shaken) console.error(`NOT PROVEN ${String(one.tool)} | ${String(one.case)}: ${String(one.unproven)}`);
    isShaken = shaken.length > 0;
    const broken = strange.filter(({ way }) => way === 'broken');
    writeFileSync(join(out, 'quality.json'), `${JSON.stringify({ rows, strange }, null, 1)}\n`);
    if (asked.against) writeFileSync(join(out, 'against.md'), against(JSON.parse(readFileSync(resolve(asked.against), 'utf8')) as Said, { rows, strange }));
    writeFileSync(join(out, 'quality.md'), `${['# The tools on cases whose right answer is known', table(['tool', 'cases', 'right', 'wrong', 'by eye', 'not proven', 'mean', 'false fine', 'false alarm'], sum), 'Each judge was first shown pictures that are plainly wrong, and the right one (decoys.py). A row whose judge takes one of them for right, or refuses the right one, is not proven and says nothing.', `Odd pictures, masks and wrong calls: ${strange.length}, of which ${broken.length} broke or were taken without a word.`,
      '## Every case', table(['tool', 'case', 'right', 'number', 'it says', 'what it says is', 'note'], rows.map((one) => [String(one.tool), String(one.case), one.unproven ? 'NOT PROVEN' : one.right === null ? 'by eye' : one.right ? 'right' : 'WRONG', number(one.score), one.ok === null || one.ok === undefined ? '-' : one.ok ? 'fine' : 'not fine', honest(one), `${one.unproven ? `${String(one.unproven)}. ` : ''}${String(one.note)}${one.why && honest(one) === 'false alarm' ? ` (it says: ${String(one.why).slice(0, 160)})` : ''}`])),
      '## What broke on odd pictures, masks and wrong calls', table(['tool', 'given', 'what came'], broken.map((one) => [String(one.tool), String(one.case), String(one.note)]))].join('\n\n')}\n`);
  }
  const sizes = asked.times?.split(',') ?? (asked.short ? ['2'] : []);
  if (sizes.length) {
    const rows = await times(sizes);
    writeFileSync(join(out, 'times.md'), `${['# Seconds and memory', 'first: as the program meets it. other: another photo, all loaded; "app" is the share of the app in it. same: the same call again. MB: the most that lay in memory. up: what went to the app, twice: what of that had gone up in the same call.',
      table(['tool', 'megapixels', 'first s', 'other s', 'of it app s', 'same s', 'Python MB', 'more by the call', 'app MB', 'up MB', 'twice MB', 'calls', 'load', 'why not'], rows.map((one) => [String(one.tool), String(one.size), number(one.first, 2), number(one.other, 2), number(one.other_app, 2), number(one.same, 2), number(one.python, 0), number(one.python_more, 0), number(one.app_mb, 0), number(one.up, 0), number(one.twice, 0), Number(one.calls), Number(one.load), String(one.why)]))].join('\n\n')}\n`);
  }
  console.log(`${readdirSync(out).filter((name) => name.endsWith('.md')).map((name) => join(out, name)).join('\n')}\n${Math.round((performance.now() - began) / 1000)} s`);
} finally { rmSync(at, { recursive: true, force: true }); }
process.exit(isShaken ? 1 : 0);
