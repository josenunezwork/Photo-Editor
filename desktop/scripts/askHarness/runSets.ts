/**
 * One sentence for each of some folders of photos, as the app would do it, with what it takes and how even each set is before and after.
 *   npx vite-node desktop/scripts/askHarness/runSets.ts -- --photos <folder of folders> --out <folder> --wishes <wishes.json> [--only S07,S09] [--answers <folder>] [--masks <folder>] [--asker <file.mjs> --cap 1] [--shell <folder of a desktop.json>]
 * wishes.json: {"S07": "…"}. It asks through the signed-in `claude` command, or with `--asker` over the API, up to `--cap` dollars. What was answered, cut out or made
 * before is not done again, so a run that was stopped goes on when it is started again. With `--shell` SAM is asked as in the Mac app; what was cut out without
 * it in the same `--out` stays, so the two need a folder each.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { deserialize, serialize } from 'node:v8';

import type { Pixels } from '@/lib/automation/askChain/types';
import { runSet, type SetEnd } from '@/lib/automation/askSet/runSet';
import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import { setPorts } from '@/lib/automation/askSet/setPorts';
import type { RunOne, SetPorts } from '@/lib/automation/askSet/types';

import { saveHandImage } from '../../../scripts/hand/io';
import { openBox } from './boxPort';
import { answersIn, askClaude, takeSecrets } from './chainPorts';
import { knowAside, readSetPhoto } from './knowAside';
import { Purse } from './purse';
import { openShellModels } from './shellModels';

const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { photos: { type: 'string' }, out: { type: 'string' }, wishes: { type: 'string' }, only: { type: 'string' }, answers: { type: 'string' }, masks: { type: 'string' }, effort: { type: 'string', default: 'low' }, asker: { type: 'string' }, cap: { type: 'string', default: '0' }, shell: { type: 'string' } } });
if (!args.photos || !args.out || !args.wishes) throw new Error('It needs --photos, --out and --wishes.');
const env = takeSecrets(), photos = resolve(args.photos), out = resolve(args.out), wishes = JSON.parse(readFileSync(args.wishes, 'utf8')) as Record<string, string>, only = args.only?.split(',');
const page = readFileSync('src/lib/automation/programBox/kit/PAGE.md', 'utf8'), memory = answersIn(resolve(args.answers ?? join(out, 'answers'))), masks = resolve(args.masks ?? join(out, 'masks')), shell = args.shell ? await openShellModels(args.shell) : null, aside = knowAside(masks, shell?.sam ?? null, (name, by) => { mkdirSync(out, { recursive: true }); appendFileSync(join(out, 'finders.txt'), `${name}: ${by}\n`); }), box = await openBox();
const claude = askClaude({ asker: args.asker ? resolve(args.asker) : null, env, desk: join(out, 'asked'), effort: args.effort, purse: new Purse(join(out, 'spent.jsonl'), { claude: Number(args.cap), pictures: 0 }) });
const hash = (...parts: readonly (string | Uint8Array)[]): string => { const sum = createHash('sha256'); for (const part of parts) sum.update(part); return sum.digest('hex').slice(0, 24); };
const bytesOf = ({ data }: Pixels): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
/** Whole or not at all, also when two runs write the same one. */
const save = (path: string, text: string): void => { const part = `${path}.${process.pid.toString()}.tmp`; writeFileSync(part, text); renameSync(part, path); };
const stop = new AbortController();
process.once('SIGINT', () => { stop.abort(); });

interface Bill { ms: Record<string, number>; asks: Record<string, number>; usd: number; repeated: number; made: number; found: number }
const aloneOf = (kept: string): string => `${kept}.alone.png`;

function portsFor(set: string, folder: string, bill: Bill): SetPorts {
  const files = join(folder, 'made'), records = join(folder, 'record'), cuts = join(folder, 'cuts'), { ms } = bill;
  mkdirSync(files, { recursive: true }); mkdirSync(records, { recursive: true }); mkdirSync(cuts, { recursive: true });
  const timed = async <T>(step: string, work: () => Promise<T>): Promise<T> => { const from = Date.now(); try { return await work(); } finally { ms[step] = (ms[step] ?? 0) + Date.now() - from; } };
  return setPorts({
    boxes: [box.port], timed, hash: (words) => hash(words).slice(0, 8),
    print: (name) => Promise.resolve(hash(readFileSync(join(photos, set, name)))),
    load: (name) => Promise.resolve(readSetPhoto(join(photos, set, name))),
    keptCuts: { get: (key) => { const path = join(cuts, `${key.replace(/ /gu, '_')}.cut`); return Promise.resolve(existsSync(path) ? deserialize(readFileSync(path)) as KeptCut : null); }, put: (key, one) => { const path = join(cuts, `${key.replace(/ /gu, '_')}.cut`), part = `${path}.${process.pid.toString()}.tmp`; writeFileSync(part, serialize(one)); renameSync(part, path); return Promise.resolve(); } },
    atOnce: aside.atOnce, know: (ask, _photo, signal) => aside.know(join(photos, set, ask.name), ask, signal),
    cutFailed: (name, error) => { console.error(set, name, String(error).slice(0, 160)); },
    async keep(name, print, picture, alone) {
      const kept = `${name.replace(/\.[^.]*$/u, '')}.${print}.jpg`;
      bill.made += 1;
      await saveHandImage(join(files, kept), picture.width, picture.height, picture.data, { quality: 92 });
      if (alone) await saveHandImage(join(files, aloneOf(kept)), alone.width, alone.height, alone.data);
      return kept;
    },
    kept: (kept, isAlone) => { const alone = join(files, aloneOf(kept)); return Promise.resolve(readSetPhoto(isAlone && existsSync(alone) ? alone : join(files, kept))); },
    async ask({ for: what, page: rules, pictures, words }, signal) {
      const key = hash('haiku', args.effort, rules, words, ...pictures.map(bytesOf)), before = await memory.get(key);
      bill.asks[what] = (bill.asks[what] ?? 0) + 1;
      if (before) { bill.repeated += 1; bill.usd += before.usd; return before.text; }
      const ask = { for: 'steer' as const, model: 'small' as const, page: rules, words, pictures }, answer = await claude(ask, signal);
      bill.usd += answer.usd;
      await memory.put(key, answer, ask);
      return answer.text;
    },
    record: {
      get: (key) => {
        const path = join(records, `${key}.json`);
        if (!existsSync(path)) return Promise.resolve(null);
        // A record that cannot be read is none: the photo is made again.
        let one: RunOne;
        try { one = JSON.parse(readFileSync(path, 'utf8')) as RunOne; } catch { return Promise.resolve(null); }
        if (one.made && !existsSync(join(files, one.made.kept))) return Promise.resolve(null);
        bill.found += 1;
        return Promise.resolve(one);
      },
      put: (key, one) => { save(join(records, `${key}.json`), JSON.stringify(one)); return Promise.resolve(); },
    },
  });
}

const ends: { set: string; end: SetEnd; bill: Bill; seconds: number }[] = [];
for (const set of readdirSync(photos).filter((name) => wishes[name] !== undefined && (!only || only.includes(name))).sort()) {
  const files = readdirSync(join(photos, set)).filter((name) => /\.(?:jpe?g|png|webp)$/iu.test(name)).sort(), folder = join(out, set), bill: Bill = { ms: {}, asks: {}, usd: 0, repeated: 0, made: 0, found: 0 }, from = Date.now();
  try {
    const end = await runSet({ words: wishes[set]!, files, lists: [] }, page, portsFor(set, folder, bill), stop.signal, (event) => { appendFileSync(join(folder, 'steps.jsonl'), `${JSON.stringify({ at: Date.now() - from, ...event })}\n`); }), seconds = Math.round((Date.now() - from) / 1000);
    ends.push({ set, end, bill, seconds });
    save(join(folder, 'end.json'), JSON.stringify({ ...end, bill, seconds }, null, 1));
    writeFileSync(join(folder, 'program.js'), end.program);
    console.log(`${set}: ${end.say} even ${(end.before.all * 100).toFixed(0)} -> ${(end.after.all * 100).toFixed(0)} %, ${seconds.toString()} s, ${(bill.usd * 100).toFixed(2)} cents, asked ${JSON.stringify(bill.asks)}, ms ${JSON.stringify(bill.ms)}, made ${bill.made.toString()}, found ${bill.found.toString()}`);
    for (const { name, state, why } of end.rows) if (state !== 'good') console.log(`   ${basename(name)} ${state}: ${why}`);
  } catch (error) { console.log(`${set}: ${String(error).slice(0, 400)}`); if (stop.signal.aborted) break; }
}
aside.close(); box.close(); await shell?.close();
process.exit(0);
