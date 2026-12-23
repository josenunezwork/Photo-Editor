// What is a "Ready" from the command line worth on real shop photos? One command reruns a private photo set on any
// checkout with catalogue:release and with a saved Look, has a vision model grade each new picture against its
// original, and prints the shares with 90% intervals, beside an earlier run when --against names one.
//
//   npx vite-node scripts/engine-eval/realPhotoScoreboard.ts -- --bank DIR --run NAME
//     [--checkout DIR] [--against NAME] [--judge COMMAND]
//
// Hand-run, in no gate. The bank lies outside the repository and keeps everything that comes from a photo: set.json,
// photos/, runs/<name>/, every reply (verdicts/) and the answers given by eye (eye.json), which beat the model's. This
// file sends nothing: it writes the questions that have no reply yet to questions.json. COMMAND, which is not in the
// repository, is called with the bank and saves each reply as verdicts/<key>.json; it holds the key and the spending
// limit, and it does send the pictures out. A key covers the exact bytes of the original and the picture, so a rerun
// asks only about pictures that changed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const JUDGE = { model: 'claude-sonnet-5-6', effort: 'medium', maxTokens: 4000 };
const REPEATS = 3;
const ROUTES = ['release', 'look'] as const;

interface Photo { readonly id: string; readonly folder: string; readonly file: string; readonly sha256: string; readonly cluster: string }
/** `looks` holds, for each folder, the `method create` arguments of its saved Look. Photos of one product share a cluster. */
interface PhotoSet { readonly photos: readonly Photo[]; readonly looks: Readonly<Record<string, readonly string[]>> }
interface Picture { readonly path: string; readonly sha256: string }
interface Row { readonly photo: Photo; readonly route: typeof ROUTES[number]; readonly ready: boolean; readonly reason: string; readonly picture?: Picture }
interface ReportRow {
  readonly source: string; readonly sourceSha256: string; readonly status: string; readonly verdict?: string; readonly reason?: string;
  readonly outputs?: readonly Picture[]; readonly draft?: { readonly outputs?: readonly Picture[] };
  readonly reasons?: readonly string[]; readonly personCheck?: unknown; readonly methodReasons?: readonly string[] | null; readonly prepareReasons?: readonly string[] | null; readonly failures?: readonly string[];
  readonly smaller?: { readonly review?: boolean }; readonly overEnlarged?: unknown;
}

export function refuseHeldOut(path: string): string {
  if (/hold[-_ ]?out|held[-_ ]?out/iu.test(path)) throw new Error('Refusing a held-out path.');
  return path;
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(refuseHeldOut(path), 'utf8')) as T;

// ---- Intervals ----

const Z90 = 1.644853627, POWER80 = 0.841621234;

/** Mean and standard error; photos of one product are not separate evidence, so their errors add up before squaring. */
function clustered(rows: readonly { cluster: string; value: number }[]): { mean: number; error: number; clusters: number } {
  const n = rows.length, mean = rows.reduce((total, row) => total + row.value, 0) / n, sums = new Map<string, number>();
  for (const row of rows) sums.set(row.cluster, (sums.get(row.cluster) ?? 0) + row.value - mean);
  const k = sums.size, squares = [...sums.values()].reduce((total, sum) => total + sum ** 2, 0);
  return { mean, error: k > 1 ? Math.sqrt(squares * k / (k - 1)) / n : Number.POSITIVE_INFINITY, clusters: k };
}

/** Wilson 90% interval of a share of 0/1 values. */
export function shareInterval(rows: readonly { cluster: string; value: number }[]): { share: number; low: number; high: number } | null {
  if (!rows.length) return null;
  const { mean: p, error, clusters } = clustered(rows), spread = p * (1 - p);
  // All hits or all misses have no spread to measure: count each product once.
  const n = spread > 0 && error > 0 && Number.isFinite(error) ? Math.min(rows.length, spread / error ** 2) : clusters;
  const z2 = Z90 ** 2 / n, centre = (p + z2 / 2) / (1 + z2), half = Z90 * Math.sqrt(spread / n + z2 / (4 * n)) / (1 + z2);
  return { share: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** After minus before on the same photos, its 90% interval, and the smallest difference such a set would find 4 times in 5. */
export function pairedInterval(rows: readonly { cluster: string; before: number; after: number }[]): { difference: number; low: number; high: number; detectable: number } | null {
  if (!rows.length) return null;
  const { mean, error: measured, clusters } = clustered(rows.map(row => ({ cluster: row.cluster, value: row.after - row.before })));
  // When no photo, or only one, comes out differently there is almost no spread to measure: a change in 1 product of 100 could still have been missed.
  const error = Math.max(measured, (1 - 0.05 ** (1 / clusters)) / Z90);
  return { difference: mean, low: mean - Z90 * error, high: mean + Z90 * error, detectable: (Z90 + POWER80) * error };
}

// ---- Device runs ----

/** Runs what this run still lacks. One run holds one revision, so a run that stopped half way is not finished by other code. */
function runDevice(bank: string, run: string, set: PhotoSet, checkout: string): void {
  const git = (...args: string[]) => spawnSync('git', args, { cwd: checkout, encoding: 'utf8' }).stdout.trim(), noted = join(run, 'revision.txt');
  const revision = git('rev-parse', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no') && ' with uncommitted changes');
  const npm = (label: string, args: readonly string[]) => {
    if (!existsSync(noted)) writeFileSync(noted, revision);
    if (readFileSync(noted, 'utf8') !== revision) throw new Error(`This run was started at ${readFileSync(noted, 'utf8')}; give another --run name.`);
    const started = Date.now(), result = spawnSync('npm', ['--silent', 'run', ...args], { cwd: checkout, encoding: 'utf8', maxBuffer: 2 ** 30 });
    writeFileSync(join(run, `${label}.log`), `${result.stdout}\n${result.stderr}`);
    // Exit 2 means finished, with some photos held.
    if (result.status !== 0 && result.status !== 2) throw new Error(`${label} failed (exit ${result.status}); see its log in the run folder.`);
    console.log(`${label}: ${Math.round((Date.now() - started) / 1000)} s`);
  };
  mkdirSync(run, { recursive: true });
  for (const [folder, look] of Object.entries(set.looks)) {
    const photos = join(bank, 'photos', folder), release = join(run, `release-${folder}`), out = join(run, `look-${folder}`), file = `${out}.look.json`;
    const report = join(release, 'report.json');
    if (!existsSync(report) || !readJson<{ complete?: boolean }>(report).complete) npm(`release-${folder}`, ['catalogue:release', '--', '--in', photos, '--out', release, '--concurrency', '4', '--jobs', '4']);
    if (!existsSync(file)) npm(`look-${folder}.create`, ['method', '--', 'create', '--file', file, '--name', 'Scoreboard', ...look]);
    if (!existsSync(join(out, 'receipt.json'))) npm(`look-${folder}`, ['method', '--', 'run', '--method', file, '--in', photos, '--out', out, '--jobs', '4', '--json']);
  }
}

/** The check that stopped a held photo last, without its measurements. The person check runs after both stages and is named only in `reasons`. */
export function holdReason(row: Omit<ReportRow, 'source' | 'sourceSha256' | 'status'>): string {
  const last = (row.personCheck ? row.reasons?.[0] : undefined) ?? row.methodReasons?.[0] ?? row.prepareReasons?.at(-1) ?? row.reason ?? row.failures?.[0] ?? 'unnamed';
  return last.split(/[(;:]/u)[0]!.trim();
}

function readRun(run: string, set: PhotoSet): Row[] {
  return ROUTES.flatMap(route => Object.keys(set.looks).flatMap(folder => {
    const root = join(run, `${route}-${folder}`), report = readJson<{ rows: ReportRow[] }>(join(root, route === 'release' ? 'report.json' : 'receipt.json'));
    return set.photos.filter(photo => photo.folder === folder).map((photo): Row => {
      const row = report.rows.find(item => item.source === basename(photo.file));
      if (row?.sourceSha256 !== photo.sha256) throw new Error(`${route}-${folder} has no row for ${photo.id}, or that photo changed.`);
      // Released with a note to check its size is not Ready: the person still has to look.
      const forReview = Boolean(row.smaller?.review || row.overEnlarged), ready = !forReview && ['released', 'pass'].includes(row.verdict ?? row.status.replace('written', 'pass'));
      const output = (row.outputs?.length ? row.outputs : row.draft?.outputs ?? []).find(file => /\.(?:png|jpe?g|webp)$/iu.test(file.path));
      return { photo, route, ready, reason: ready ? '' : forReview ? 'review-for-size' : holdReason(row), ...(output ? { picture: { path: join(root, output.path), sha256: output.sha256 } } : {}) };
    });
  }));
}

// ---- Questions for the judge ----

const SYSTEM = 'You check product pictures for an online shop before they go live. You look closely at every picture you are given and answer a fixed list. '
  + 'You are strict about damage to the product and about things left behind. You do not invent faults: name a fault only when you can point to where it is.';
const EDIT = 'The edit was meant to do only this: show the same product on a plain white background, whole, centred, with an even margin, at a normal catalogue size. '
  + 'The shop\'s own logo, captions, badges and any lettering laid over the photo should be gone. A soft natural shadow under the product may stay or may be gone; both are fine. '
  + 'Words and logos that belong to the product itself (engraved, printed or on its label) must stay. The product can also be a kit of several parts, a line drawing or a printed sheet.';
const ITEMS = ['product', 'parts', 'old_background', 'marks', 'edges', 'shadow', 'colour', 'framing'] as const;
const GRADE = `${EDIT}

Compare the edited picture with the original photo and grade each item: "good" (no fault you can see), "minor" (a small fault most shops would accept) or "bad" (a careful shop owner would send it back).
- product: the same product, not bent, redrawn, blurred or altered.
- parts: nothing of the product missing, cut off, faded out or filled in, and nothing added.
- old_background: nothing of the old background is left, also not inside openings of the product.
- marks: no logo, caption, badge or lettering that was laid over the photo is left, whole or in part, and no smudge where one was removed.
- edges: a clean outline, not jagged, chewed or with a halo.
- shadow: no hard-edged, dirty or floating patch.
- colour: the product's colours, brightness and fine detail match the original.
- framing: the whole product in the frame, centred, straight and of a sensible size.
Then answer:
- note: what the worst fault is and where, in at most 25 words; empty when there is none.
- worst: the item with the worst fault, or "none".
- publish: would a careful shop owner publish the edited picture as the main product picture with no further work?`;
const CHOOSE = `${EDIT}

Two edited pictures were made from the same original photo. Which one would a careful shop owner rather publish?
- note: the deciding difference and where it is, in at most 25 words.
- better: "first", "second", or "same" when no buyer would notice a difference.`;
const FACTS = `Answer about what this shop photo shows. Do not judge its quality.
- laid_over: is lettering, a logo, a badge or a watermark laid over the product itself, added to the photo afterwards? Words engraved, printed or labelled on the product do not count.
- caption: are there words on the background beside the product, apart from a shop's logo?
- logo: is there a shop's logo on the background beside the product?
- objects: how many separate things for sale that do not touch each other (a sheet of many labels counts as 1; use 9 for 9 or more).
- scene: "plain" (a plain or nearly plain background), "close-up" (the product fills the photo) or "room" (a room, a street or people around it).
- person: is a person or a part of one in the photo?
- cut_off: does the product run out of the photo at an edge, or fade out?
- blends_in: is part of the product's outline nearly the same colour as the background, so that it is hard to see?`;

const choice = (...values: string[]) => ({ type: 'string', enum: values });
const answers = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const yesNo = choice('yes', 'no'), text = { type: 'string' };
const KINDS = {
  grade: { prompt: GRADE, schema: answers({ ...Object.fromEntries(ITEMS.map(item => [item, choice('good', 'minor', 'bad')])), note: text, worst: choice('none', ...ITEMS), publish: yesNo }) },
  choose: { prompt: CHOOSE, schema: answers({ note: text, better: choice('first', 'second', 'same') }) },
  facts: { prompt: FACTS, schema: answers({ laid_over: yesNo, caption: yesNo, logo: yesNo, objects: { type: 'integer' }, scene: choice('plain', 'close-up', 'room'), person: yesNo, cut_off: yesNo, blends_in: yesNo }) },
};
type Answer = Record<string, string | number>;

/** One bank's questions; `ask` returns the saved answer, and notes the question when there is none. */
class Judge {
  readonly open = new Map<string, unknown>();
  constructor(private readonly bank: string) {}

  private ask(kind: keyof typeof KINDS, repeat: number, pictures: readonly { name: string; path: string; sha256: string }[]): Answer | null {
    const { prompt, schema } = KINDS[kind];
    const key = createHash('sha256').update(JSON.stringify([JUDGE, SYSTEM, prompt, schema, repeat, pictures.map(({ name, sha256 }) => [name, sha256])])).digest('hex');
    const file = join(this.bank, 'verdicts', `${key}.json`);
    if (!existsSync(file)) { this.open.set(key, { key, kind, repeat, ...JUDGE, system: SYSTEM, prompt, schema, pictures }); return null; }
    // A reply that stopped early, was refused or does not parse is no answer; it never counts as a fault.
    const reply = readJson<{ stop_reason?: string; content?: { type: string; text?: string }[] }>(file);
    if (reply.stop_reason !== 'end_turn') return null;
    try { return JSON.parse(reply.content?.filter(block => block.type === 'text').at(-1)?.text ?? '') as Answer; } catch { return null; }
  }

  private original(photo: Photo) { return { name: 'Original photo', path: join(this.bank, 'photos', refuseHeldOut(photo.file)), sha256: photo.sha256 }; }

  /** The two pictures change places with each repeat, so a habit of preferring one place shows up as disagreement. */
  grades(row: Row): (Answer | null)[] {
    if (!row.picture) return [];
    const pictures = [this.original(row.photo), { name: 'Edited picture', ...row.picture }];
    return Array.from({ length: REPEATS }, (_, repeat) => this.ask('grade', repeat, repeat % 2 ? [...pictures].reverse() : pictures));
  }

  facts(photo: Photo): (Answer | null)[] { return Array.from({ length: REPEATS }, (_, repeat) => this.ask('facts', repeat, [this.original(photo)])); }

  /** Which of two pictures of one photo is better, asked in both orders; only the same answer twice counts. */
  better(then: Row, now: Row): 'then' | 'now' | 'same' | 'undecided' | 'not asked' {
    if (!then.picture || !now.picture) return 'not asked';
    const pair = [{ who: 'then', ...then.picture }, { who: 'now', ...now.picture }] as const;
    const picks = [pair, [pair[1], pair[0]] as const].map((order, repeat) => {
      const reply = this.ask('choose', repeat, [this.original(now.photo), ...order.map(({ path, sha256 }, i) => ({ name: `${i ? 'Second' : 'First'} edited picture`, path, sha256 }))]);
      return reply && (reply.better === 'same' ? 'same' : order[reply.better === 'first' ? 0 : 1].who);
    });
    return picks.includes(null) ? 'not asked' : picks[0] === picks[1] ? picks[0]! : 'undecided';
  }
}

// ---- Scoreboard ----

/** What the original must show for a hold reason to be true. A reason that is not here names the tool's own limit, which a photo cannot prove. */
const CLAIMS: Readonly<Record<string, (facts: Answer) => boolean>> = {
  'overlay-text': facts => facts.laid_over === 'yes',
  'possible-overlay-text': facts => facts.laid_over === 'yes',
  'margin-text': facts => facts.caption === 'yes',
  'adjacent-text-or-marks': facts => facts.caption === 'yes' || facts.laid_over === 'yes',
  'edge-text-or-marks': facts => facts.caption === 'yes' || facts.laid_over === 'yes',
  'mark-not-on-plain-background': facts => facts.laid_over === 'yes' || facts.logo === 'yes' && facts.scene !== 'plain',
  'logo-uncertain': facts => facts.logo === 'yes' || facts.laid_over === 'yes',
  'more-than-one-product': facts => Number(facts.objects) > 1,
  'room-scene': facts => facts.scene === 'room' || facts.person === 'yes',
  'cropped-at-source-frame': facts => facts.cut_off === 'yes',
  'not-separated': facts => facts.blends_in === 'yes' || facts.scene !== 'plain',
  'low-contrast': facts => facts.blends_in === 'yes',
  'no-subject': facts => facts.blends_in === 'yes',
};

interface Judged extends Row { readonly fine: boolean | null; readonly worst: string }

function majority(votes: readonly boolean[]): boolean | null {
  const yes = votes.filter(Boolean).length;
  return yes * 2 === votes.length ? null : yes * 2 > votes.length;
}

/** `eye` maps "<original sha256> <picture sha256>" to an answer given by eye. A photo held without a picture borrows the other route's verdict. */
function gradeRows(judge: Judge, rows: readonly Row[], eye: Readonly<Record<string, { fine: boolean; worst: string } | undefined>>): Judged[] {
  const judged = rows.map((row): Judged => {
    const replies = judge.grades(row).filter(reply => reply !== null), fine = majority(replies.map(reply => reply.publish === 'yes'));
    const worst = String(replies.find(reply => (reply.publish === 'yes') === fine)?.worst ?? '');
    return { ...row, fine, worst, ...eye[`${row.photo.sha256} ${row.picture?.sha256}`] };
  });
  return judged.map(row => {
    const other = row.picture ? undefined : judged.find(item => item.picture && item.photo.id === row.photo.id);
    return other ? { ...row, fine: other.fine, worst: other.worst } : row;
  });
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

function share(rows: readonly Judged[], hit: (row: Judged) => boolean): string {
  const interval = shareInterval(rows.map(row => ({ cluster: row.photo.cluster, value: Number(hit(row)) })));
  return interval ? `${rows.filter(hit).length} of ${rows.length}, ${percent(interval.share)} (${percent(interval.low)} to ${percent(interval.high)})` : 'none';
}

const MEASURES: readonly (readonly [string, (row: Judged) => boolean])[] = [
  ['Ready', row => row.ready],
  ['Ready and right', row => row.ready && row.fine === true],
  ['Ready but wrong', row => row.ready && row.fine === false],
  ['held though a picture was fine', row => !row.ready && row.fine === true],
];
const known = (row: Judged) => row.fine !== null || !row.picture;

function printRun(judge: Judge, rows: readonly Judged[]): void {
  for (const route of ROUTES) {
    const all = rows.filter(row => row.route === route), mine = all.filter(known), ready = mine.filter(row => row.ready), faults = new Map<string, string[]>(), reasons = new Map<string, Judged[]>();
    console.log(`\n${route}: ${all.length} photos of ${new Set(all.map(row => row.photo.cluster)).size} products; ${all.length - mine.length} left out for want of a verdict. Shares with 90% intervals`);
    console.log(`  precision of Ready: ${share(ready, row => row.fine === true)}`);
    for (const folder of new Set(ready.map(row => row.photo.folder))) console.log(`    folder ${folder}: ${share(ready.filter(row => row.photo.folder === folder), row => row.fine === true)}`);
    for (const [label, hit] of MEASURES) console.log(`  ${label}, of all photos: ${share(mine, hit)}`);
    for (const row of ready) if (!row.fine) faults.set(row.worst, [...faults.get(row.worst) ?? [], row.photo.id]);
    console.log(`  worst fault where Ready was wrong: ${[...faults].sort((a, b) => b[1].length - a[1].length).map(([fault, ids]) => `${fault} ${ids.length} (${ids.join(' ')})`).join(', ') || 'none'}`);
    console.log(`  of the holds that were needed, lettering or a logo is the worst fault in: ${share(mine.filter(row => !row.ready && row.fine === false), row => row.worst === 'marks')}`);
    for (const row of mine) if (!row.ready) reasons.set(row.reason, [...reasons.get(row.reason) ?? [], row]);
    console.log(`  held without a picture on this route, so judged by the other route's: ${mine.filter(row => !row.picture && row.fine !== null).length}`);
    for (const [reason, held] of [...reasons].sort((a, b) => b[1].length - a[1].length)) {
      const claim = CLAIMS[reason], told = (row: Judged) => row.fine !== null;
      const truth = claim && held.map(row => ({ ...row, fine: majority(judge.facts(row.photo).filter(reply => reply !== null).map(claim)) })).filter(told);
      console.log(`  held, ${reason} (${held.length}): hold needed ${share(held.filter(told), row => !row.fine)}; reason true of the photo ${truth ? share(truth, row => row.fine === true) : 'cannot be told'}`);
    }
  }
  const same: boolean[] = [], publish: number[][] = [[], []];
  for (const row of new Map(rows.map(item => [`${item.photo.sha256} ${item.picture?.sha256}`, item])).values()) {
    const votes = judge.grades(row).map(reply => reply && Number(reply.publish === 'yes'));
    votes.forEach((vote, i) => {
      if (vote === null) return;
      publish[i % 2]!.push(vote);
      for (const other of votes.slice(i + 1)) if (other !== null) same.push(vote === other);
    });
  }
  const mean = (votes: readonly (number | boolean)[]) => percent(votes.reduce<number>((total, vote) => total + Number(vote), 0) / Math.max(1, votes.length));
  console.log(`\njudge: two answers about one picture agree in ${mean(same)} of ${same.length} pairs; "publish" ${mean(publish[0]!)} with the original first, ${mean(publish[1]!)} with it second`);
}

function printComparison(judge: Judge, before: readonly Judged[], after: readonly Judged[], name: string): void {
  for (const route of ROUTES) {
    const pairs = after.filter(row => row.route === route).map(now => ({ now, then: before.find(row => row.route === route && row.photo.id === now.photo.id)! }));
    const both = pairs.filter(({ now, then }) => known(now) && known(then)), changed = pairs.filter(({ now, then }) => now.picture?.sha256 !== then.picture?.sha256);
    console.log(`\n${route} against ${name}: ${changed.length} of ${pairs.length} pictures changed`);
    for (const [label, hit] of MEASURES) {
      const result = pairedInterval(both.map(({ now, then }) => ({ cluster: now.photo.cluster, before: Number(hit(then)), after: Number(hit(now)) })));
      if (result) {
        console.log(`  ${label}: ${both.filter(({ then }) => hit(then)).length} -> ${both.filter(({ now }) => hit(now)).length} of ${both.length}, difference ${percent(result.difference)} `
          + `(${percent(result.low)} to ${percent(result.high)}); smallest difference this could find ${percent(result.detectable)}`);
      }
    }
    const sides = changed.map(({ now, then }) => judge.better(then, now));
    console.log(`  changed pictures side by side: ${['now', 'then', 'same', 'undecided', 'not asked'].map(side => `${side} ${sides.filter(item => item === side).length}`).join(', ')}`);
  }
}

function main(args: readonly string[]): void {
  const flag = (name: string) => args.includes(name) ? refuseHeldOut(args[args.indexOf(name) + 1] ?? '') : undefined;
  const bankPath = flag('--bank'), name = flag('--run'), against = flag('--against'), command = flag('--judge');
  if (!bankPath || !name) throw new Error('Usage: realPhotoScoreboard.ts -- --bank DIR --run NAME [--checkout DIR] [--against NAME] [--judge COMMAND]');
  if ([name, against].some(run => run && !/^[\w-]+$/u.test(run))) throw new Error('A run name holds only letters, digits, - and _.');
  const bank = resolve(refuseHeldOut(bankPath)), set = readJson<PhotoSet>(join(bank, 'set.json')), eyeFile = join(bank, 'eye.json');
  runDevice(bank, join(bank, 'runs', name), set, resolve(flag('--checkout') ?? join(dirname(fileURLToPath(import.meta.url)), '../..')));
  const now = readRun(join(bank, 'runs', name), set), then = against ? readRun(join(bank, 'runs', against), set) : null;
  for (const run of [name, against]) if (run) console.log(`${run} is revision ${readFileSync(join(bank, 'runs', run, 'revision.txt'), 'utf8')}`);
  const print = (judge: Judge, eye: Parameters<typeof gradeRows>[2]) => {
    const rows = gradeRows(judge, now, eye);
    printRun(judge, rows);
    if (then) printComparison(judge, gradeRows(judge, then, eye), rows, against!);
  };
  if (command) {
    // A dry pass collects the questions that have no reply.
    const judge = new Judge(bank), log = console.log;
    console.log = () => {};
    try { print(judge, {}); } finally { console.log = log; }
    writeFileSync(join(bank, 'questions.json'), JSON.stringify([...judge.open.values()]));
    console.log(`${judge.open.size} questions without a reply`);
    if (judge.open.size && spawnSync(command, [bank], { stdio: 'inherit' }).status !== 0) throw new Error('The judge command stopped; the replies that arrived are kept.');
  }
  print(new Judge(bank), {});
  if (existsSync(eyeFile)) {
    console.log('\n=== with the answers given by eye in place of the model\'s ===');
    print(new Judge(bank), readJson(eyeFile));
  }
}

if (!process.env.VITEST) main(process.argv.slice(2));
