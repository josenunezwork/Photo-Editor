// npx vite-node scripts/score/tune.ts -- --area light --out <folder> --minutes 40
import { type ChildProcess, fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { bundleArea, numbersNow, writeNumbers, type Area, type Knob, type Outcome, type Part } from './tuneKnobs';
import { chance, climb, type Place } from './tuneSearch';
import type { Answer, Order } from './tuneWorker';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const has = (name: string) => process.argv.includes(name);
type Setting = readonly number[];

const spanOf = ({ from, to, tens }: Knob) => tens ? [Math.log10(from), Math.log10(to)] as const : [from, to] as const;
function numberAt(knob: Knob, now: number, place: number): number {
  const [from, to] = spanOf(knob), value = from + (to - from) * place, open = knob.tens ? 10 ** value : value;
  return Number.isInteger(now) && Math.abs(now) >= 10 ? Math.round(open) : Number(open.toPrecision(3));
}
function placeOf(knob: Knob, value: number): number {
  const [from, to] = spanOf(knob);
  return Math.max(0, Math.min(1, ((knob.tens ? Math.log10(value) : value) - from) / (to - from)));
}
/**
 * What a knob costs that stands far from today's number, for the climb only. With many knobs and few photos the search learns the photos by
 * heart: without this it won 0.09 on its own cases of light and color, and lost 0.03 on photos it had not seen.
 */
const PULL = 0.2;
const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
const range = (count: number) => Array.from({ length: count }, (_, i) => i);
const wait = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms); });

async function hire(code: string, count: number, folder: string) {
  const file = join(folder, 'worker.mjs');
  await build({ entryPoints: [join(import.meta.dirname, 'tuneWorker.ts')], bundle: true, outfile: file, format: 'esm', platform: 'node', logLevel: 'error' });
  const most = Number(option('--load') ?? 90), open = new Map<number, (answer: Answer) => void>();
  let id = 0, waited = 0;
  const helpers: ChildProcess[] = range(count).map(() => {
    const helper = fork(file, { execArgv: ['--max-old-space-size=3000'] });
    helper.on('message', message => { const answer = message as Answer; open.get(answer.id)!(answer); open.delete(answer.id); });
    helper.on('exit', status => { if (status) { console.error('A helper stopped.'); process.exit(1); } });
    helper.send({ code });
    return helper;
  });
  return {
    waited: () => waited,
    async outcomes(part: Part, cases: readonly number[], settings: readonly Readonly<Record<string, number>>[]): Promise<Outcome[][]> {
      while (loadavg()[0]! > most) { waited += 1; if (waited % 12 === 1) console.error(`Waiting: the load is ${loadavg()[0]!.toFixed(0)}.`); await wait(5000); }
      const answers = await Promise.all(helpers.map((helper, nth) => new Promise<Answer>(resolve => {
        const order: Order = { id: id += 1, part, cases: cases.filter(index => index % count === nth), settings };
        open.set(order.id, resolve); helper.send(order);
      })));
      return settings.map((_, s) => cases.map(index => answers[index % count]!.outcomes[s]![cases.filter(other => other % count === index % count).indexOf(index)]!));
    },
    dismiss() { for (const helper of helpers) helper.disconnect(); },
  };
}

function table(title: string, outcomes: readonly Outcome[]): void {
  const right = outcomes.filter(({ why }) => why === null).length;
  console.log(`${title}: score ${mean(outcomes.map(({ score }) => score)).toFixed(4)}, right ${String(right)} of ${String(outcomes.length)}`);
}

async function main(): Promise<void> {
  const name = option('--area'), folder = option('--out') ?? join(process.env.TMPDIR ?? '/tmp', `tune-${name ?? ''}`), minutes = Number(option('--minutes') ?? 30), seed = Number(option('--seed') ?? 1);
  if (!name) throw new Error('Name an area: --area light');
  mkdirSync(folder, { recursive: true });
  const file = join(import.meta.dirname, `tune${name[0]!.toUpperCase()}${name.slice(1)}.ts`);
  const { default: area } = await import(/* @vite-ignore */ file) as { default: Area };
  const knobs = area.knobs.filter(knob => new RegExp(option('--only') ?? '', 'u').test(knob.name)), today: Setting = numbersNow(knobs);
  const chosenNumbers = option('--write');
  if (chosenNumbers) { writeNumbers(knobs, (JSON.parse(readFileSync(chosenNumbers, 'utf8')) as { numbers: Record<string, number> }).numbers); return; }
  const code = await bundleArea(file, knobs), began = Date.now(), left = () => minutes * 60_000 - (Date.now() - began);
  const helpers = await hire(code, Number(option('--workers') ?? 8), folder);
  const named = (setting: Setting) => Object.fromEntries(knobs.map((knob, i) => [knob.name, setting[i]!]));

  if (has('--check')) {
    for (const part of ['search', 'choose', ...(has('--closed') ? ['closed'] : [])] as Part[]) {
      const [outcomes] = await helpers.outcomes(part, range(area.counts[part]), [named(today)]);
      const kinds = [...new Set(outcomes!.map(({ kind }) => kind))];
      table(part, outcomes!);
      for (const kind of kinds) {
        const some = outcomes!.filter(one => one.kind === kind), whys = new Map<string, number>();
        for (const { why } of some) if (why) whys.set(why, (whys.get(why) ?? 0) + 1);
        console.log(`  ${kind.padEnd(24)}${String(some.filter(({ why }) => !why).length).padStart(4)} of ${String(some.length).padEnd(4)}${[...whys].map(([why, count]) => `${why} ${String(count)}`).join(', ')}`);
      }
      writeFileSync(join(folder, `${part}.json`), JSON.stringify(outcomes, null, 1));
    }
    helpers.dismiss();
    return;
  }

  const log = join(folder, 'scores.jsonl'), print = createHash('sha256').update(code).digest('hex').slice(0, 12);
  const known = new Map<string, number>(existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as [string, number]) : []);
  let tried = 0;
  const scoresOf = async (part: Part, count: number, settings: readonly Setting[]): Promise<number[]> => {
    const keyOf = (setting: Setting) => `${print} ${part} ${String(count)} ${setting.join(' ')}`;
    const open = [...new Map(settings.filter(setting => !known.has(keyOf(setting))).map(setting => [keyOf(setting), setting]))];
    // In small lots, so that a stop loses little.
    for (let at = 0; at < open.length; at += 16) {
      const lot = open.slice(at, at + 16), outcomes = await helpers.outcomes(part, range(count), lot.map(([, setting]) => named(setting)));
      lot.forEach(([key], i) => { const score = mean(outcomes[i]!.map(one => one.score)); known.set(key, score); appendFileSync(log, `${JSON.stringify([key, score])}\n`); });
      tried += lot.length;
    }
    return settings.map(setting => known.get(keyOf(setting))!);
  };
  const settingAt = (place: Place): Setting => knobs.map((knob, i) => numberAt(knob, today[i]!, place[i]!));
  const home = knobs.map((knob, i) => placeOf(knob, today[i]!)), all = area.counts.search;
  const ranked = <T>(items: readonly T[], scores: readonly number[]) => items.map((item, i) => ({ item, score: scores[i]! })).sort((a, b) => b.score - a.score);

  const next = chance(seed), few = Math.ceil(all / 5), some = Math.ceil(all / 2);
  const first: Place[] = range(200).map(() => { const far = next(); return home.map(at => at + far * (next() - at)); });
  const better = ranked(first, await scoresOf('search', few, first.map(settingAt))).slice(0, 100).map(({ item }) => item);
  const second = ranked(better, await scoresOf('search', some, better.map(settingAt)));
  const [todayScore] = await scoresOf('search', all, [today]);
  const earlier = option('--from'), before = earlier ? (JSON.parse(readFileSync(earlier, 'utf8')) as { numbers: Record<string, number> }).numbers : null;
  const starts = [home, ...(before ? [knobs.map((knob, i) => placeOf(knob, before[knob.name] ?? today[i]!))] : []), ...second.slice(0, 8).map(({ item }) => item)], start = ranked(starts, await scoresOf('search', all, starts.map(settingAt)))[0]!;
  console.error(`Today ${todayScore!.toFixed(4)}; the best to start from ${start.score.toFixed(4)}, after ${((Date.now() - began) / 60_000).toFixed(1)} minutes.`);
  const seen: { item: Setting; score: number }[] = [{ item: today, score: todayScore! }];
  let generation = 0;
  await climb(start.item, 0.12, seed + 1, async places => {
    const settings = places.map(settingAt), scores = await scoresOf('search', all, settings);
    settings.forEach((item, i) => { seen.push({ item, score: scores[i]! }); });
    generation += 1;
    if (generation % 10 === 0) console.error(`Generation ${String(generation)}: best ${Math.max(...seen.map(({ score }) => score)).toFixed(4)}, this one ${mean(scores).toFixed(4)}`);
    return scores.map((score, i) => score - PULL * mean(places[i]!.map((at, k) => (at - home[k]!) ** 2)));
  }, () => left() > minutes * 18_000);

  const top = (some: typeof seen) => some.reduce((a, b) => (b.score > a.score ? b : a)).item, very = top(seen);
  const ten = [1, 2, 3, 4, 5].map(fifth => top(seen.slice(0, Math.max(1, Math.ceil(seen.length * fifth / 5))))).concat([0.2, 0.35, 0.5, 0.65, 0.8].map(far => settingAt(home.map((at, i) => at + far * (placeOf(knobs[i]!, very[i]!) - at)))));
  const many = area.counts.choose, both = async (settings: readonly Setting[]) => {
    const [a, b] = [await scoresOf('search', all, settings), await scoresOf('choose', many, settings)];
    return a.map((score, i) => (score * all + b[i]! * many) / (all + many));
  };
  const chosen = ranked([today, ...ten], await both([today, ...ten]))[0]!;
  let best = chosen.item, bestScore = (await both([best]))[0]!;
  const back = (setting: Setting, i: number) => setting.map((value, j) => (j === i ? today[i]! : value));
  let moved = range(knobs.length).filter(i => best[i] !== today[i]);
  for (const { item: i } of ranked(moved, await both(moved.map(at => back(best, at))))) {
    const [score] = await both([back(best, i)]);
    if (score! >= bestScore - 0.0005) { best = back(best, i); bestScore = score!; }
  }
  moved = range(knobs.length).filter(i => best[i] !== today[i]);
  const falls = new Map(moved.map((i, k) => [i, k] as const)), without = await both(moved.map(i => back(best, i)));
  const ends = await both(knobs.flatMap((knob, i) => [0, 1].map(end => best.map((value, j) => (j === i ? numberAt(knob, today[i]!, end) : value)))));
  const rows = knobs.map((knob, i) => ({ name: knob.name, today: today[i]!, best: best[i]!, fall: falls.has(i) ? bestScore - without[falls.get(i)!]! : 0, low: ends[i * 2]! - bestScore, high: ends[i * 2 + 1]! - bestScore }));
  const lines = [`${'knob'.padEnd(26)}${'today'.padStart(9)}${'best'.padStart(9)}  falls when it goes back | at the low end, at the high end (in hundredths of the score)`,
    ...rows.sort((a, b) => b.fall - a.fall).map(row => `${row.name.padEnd(26)}${String(row.today).padStart(9)}${String(row.best).padStart(9)}${(row.fall * 100).toFixed(2).padStart(10)}${' '.repeat(16)}${(row.low * 100).toFixed(2).padStart(8)}${(row.high * 100).toFixed(2).padStart(8)}${row.low === 0 && row.high === 0 ? '  does nothing here' : ''}`)];
  console.log(lines.join('\n'));
  for (const part of ['search', 'choose'] as const) for (const [title, setting] of [['today', today], ['best', best]] as const) table(`${part}, ${title}`, (await helpers.outcomes(part, range(area.counts[part]), [named(setting)]))[0]!);
  writeFileSync(join(folder, 'best.json'), JSON.stringify({ area: area.name, seed, tried, waitedSeconds: helpers.waited() * 5, numbers: named(best), rows }, null, 1));
  writeFileSync(join(folder, 'table.txt'), `${lines.join('\n')}\n`);
  helpers.dismiss();
  console.log(JSON.stringify({ area: area.name, tried, today: Number((await both([today]))[0]!.toFixed(4)), best: Number(bestScore.toFixed(4)) }));
}
await main();
process.exit(0);
