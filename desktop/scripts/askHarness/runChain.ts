/**
 * Does jobs in steps from the command line, with the same conductor as the app; this file only hands it photos, tools and models.
 *
 *   npx vite-node desktop/scripts/askHarness/runChain.ts -- --jobs <folder of jobs> --out <folder> [--only J01,J02] [--steer small|large] [--effort low] [--at-once 4] [--cap 15] [--picture-cap 20] [--asker <file.mjs>] [--painter <file.mjs>] [--made-up answers.json | --recorded]
 *
 * Try it for nothing first: --made-up takes its answers from a list {job: {steer, mask, result}}, --recorded only what was
 * answered before (<out>/../answers). It asks through the signed-in `claude` command, or through --asker <file.mjs>;
 * pictures are painted only with --painter <file.mjs>, and what was paid lies in <out>/../paid. Every dollar of both goes into <out>/../spent.jsonl before it is spent (`purse.ts`); at --cap (Claude) and --picture-cap nothing more is sent, whoever runs beside. A job that has a result.json is not done again.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { runChain } from '@/lib/automation/askChain/conductor';
import { remembered } from '@/lib/automation/askChain/memory';
import { flat } from '@/lib/automation/askChain/picture';
import { programPort } from '@/lib/automation/askChain/programPort';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import { openBox } from './boxPort';
import { answersIn, askClaude, folderStore, localTools, madeUp, oneAtATime, paintBy, programsIn, recordedIn, takeSecrets } from './chainPorts';
import { Purse } from './purse';

const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { jobs: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' }, steer: { type: 'string', default: 'small' }, effort: { type: 'string', default: 'low' }, 'at-once': { type: 'string', default: '4' }, cap: { type: 'string', default: '15' }, 'picture-cap': { type: 'string', default: '20' }, 'made-up': { type: 'string' }, asker: { type: 'string' }, painter: { type: 'string' }, recorded: { type: 'boolean', default: false } } });
if (!args.jobs || !args.out) throw new Error('Usage: runChain.ts -- --jobs <folder> --out <folder>');
const env = takeSecrets(), asker = args.asker ? resolve(args.asker) : null, jobs = resolve(args.jobs), out = resolve(args.out), purse = new Purse(join(dirname(out), 'spent.jsonl'), { claude: Number(args.cap), pictures: Number(args['picture-cap']) }, { run: basename(out), only: args.only });
mkdirSync(out, { recursive: true });
const list = args['made-up'] ? JSON.parse(readFileSync(args['made-up'], 'utf8')) as Record<string, Parameters<typeof madeUp>[0]> : null;
let isPaused = false;
const painter = args.painter ? paintBy(resolve(args.painter), join(dirname(out), 'paid'), env, purse) : null;
const tools = localTools(), box = await openBox(), inBox = oneAtATime(programPort(box.port)), next = readdirSync(jobs).filter((id) => existsSync(join(jobs, id, 'job.json')) && (!args.only || args.only.split(',').includes(id)) && !existsSync(join(out, id, 'result.json')));

await Promise.all(Array.from({ length: Number(args['at-once']) }, async () => {
  for (let id = next.shift(); id; id = next.shift()) {
    if (isPaused) return;
    const home = join(jobs, id), job = JSON.parse(readFileSync(join(home, 'job.json'), 'utf8')) as { words: string; files: string[] }, desk = join(out, id), from = Date.now();
    const pictures = job.files.filter((name) => /\.(?:jpe?g|png)$/iu.test(name)).map((name) => { const { data, height, width } = loadHandImage(join(home, 'in', name)).photo; return { name: name.replace(/\.\w+$/u, ''), pixels: { width, height, data: data as Uint8ClampedArray<ArrayBuffer> } }; });
    const texts = new Map(job.files.filter((name) => /\.(?:csv|txt)$/iu.test(name)).map((name) => [name, readFileSync(join(home, 'in', name), 'utf8')]));
    try {
      const live = askClaude({ asker, env, desk: join(desk, 'asked'), effort: args.effort, purse }), ask = list ? madeUp(list[id] ?? {}) : remembered(args.recorded ? null : live, answersIn(join(dirname(out), 'answers', args.effort)));
      const end = await runChain({ wish: job.words, pictures, texts }, { ...tools, ask, program: programsIn(desk, inBox), ...(painter ? { paint: recordedIn(desk, painter) } : {}) }, folderStore(desk), { signal: AbortSignal.timeout(15 * 60_000), steer: args.steer === 'large' ? 'large' : 'small' });
      if (end.picture) { const { data, height, width } = flat(end.picture); await saveHandImage(join(desk, 'result.png'), width, height, data); }
      if (end.did === 'paused') { isPaused = true; console.log(`${id} paused: ${end.say} Run it again to go on.`); return; }
      writeFileSync(join(desk, 'result.json'), JSON.stringify({ did: end.did, say: end.say, wrong: end.wrong, states: end.states.length, layers: end.picture?.stack.map(({ name, origin }) => `${name} (${origin})`) ?? [], usd: end.usd, ms: Date.now() - from, refusals: end.refusals }, null, 1));
      const diary = readFileSync(join(desk, 'diary.jsonl'), 'utf8').split('\n').filter((line) => line.includes('"asked"')).map((line) => JSON.parse(line) as { asked: string; tokens: number });
      console.log(`${id} ${end.did} (${diary.length.toString()} answers, ${diary.reduce((sum, { tokens }) => sum + tokens, 0).toString()} tokens in, sent back ${Object.values(end.refusals).reduce((sum, n) => sum + n, 0).toString()}): ${end.say.slice(0, 160)} | ${end.states.length.toString()} states, $${end.usd.toFixed(4)}, ${Math.round((Date.now() - from) / 1000).toString()} s${end.wrong.length ? ` | wrong: ${end.wrong.join(' / ').slice(0, 300)}` : ''}`);
    } catch (error) { console.log(`${id} broke: ${error instanceof Error ? error.message : String(error)}`); }
  }
}));
tools.close();
box.close();
