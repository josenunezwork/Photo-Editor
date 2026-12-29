/**
 * Does jobs in steps from the command line, with the same conductor as the app; this file only hands it photos, tools and models.
 *
 *   npx vite-node desktop/scripts/askHarness/runChain.ts -- --jobs <folder of jobs> --out <folder> [--only J01,J02] [--steer small|large] [--effort low] [--at-once 4] [--cap 15]
 *
 * With ANTHROPIC_API_KEY in its environment it asks Claude over the API (Haiku, Sonnet), else through the signed-in `claude`
 * command. Every dollar goes into <out>/../spent.jsonl; at --cap it stops. A job that has a result.json is not done again.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { runChain } from '@/lib/automation/askChain/conductor';
import { flat } from '@/lib/automation/askChain/picture';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import { askClaude, folderStore, localTools, takeKeys } from './chainPorts';

const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { jobs: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' }, steer: { type: 'string', default: 'small' }, effort: { type: 'string', default: 'low' }, 'at-once': { type: 'string', default: '4' }, cap: { type: 'string', default: '15' } } });
if (!args.jobs || !args.out) throw new Error('Usage: runChain.ts -- --jobs <folder> --out <folder>');
const keys = takeKeys(), jobs = resolve(args.jobs), out = resolve(args.out), ledger = join(dirname(out), 'spent.jsonl');
mkdirSync(out, { recursive: true });
const spentSoFar = (): number => (existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n').filter(Boolean).reduce((sum, line) => sum + (JSON.parse(line) as { usd: number }).usd, 0) : 0);
const tools = localTools(), next = readdirSync(jobs).filter((id) => existsSync(join(jobs, id, 'job.json')) && (!args.only || args.only.split(',').includes(id)) && !existsSync(join(out, id, 'result.json')));

await Promise.all(Array.from({ length: Number(args['at-once']) }, async () => {
  for (let id = next.shift(); id; id = next.shift()) {
    if (keys.claude !== null && spentSoFar() >= Number(args.cap)) { console.log(`Stopped: $${args.cap} are spent.`); return; }
    const home = join(jobs, id), job = JSON.parse(readFileSync(join(home, 'job.json'), 'utf8')) as { words: string; files: string[] }, desk = join(out, id), from = Date.now(), who = id;
    const pictures = job.files.filter((name) => /\.(?:jpe?g|png)$/iu.test(name)).map((name) => { const { data, height, width } = loadHandImage(join(home, 'in', name)).photo; return { name: name.replace(/\.\w+$/u, ''), pixels: { width, height, data: data as Uint8ClampedArray<ArrayBuffer> } }; });
    const texts = new Map(job.files.filter((name) => /\.(?:csv|txt)$/iu.test(name)).map((name) => [name, readFileSync(join(home, 'in', name), 'utf8')]));
    try {
      const ask = askClaude({ key: keys.claude, desk: join(desk, 'asked'), effort: args.effort, small: args.steer === 'large' ? 'large' : 'small', spent: (usd) => { appendFileSync(ledger, `${JSON.stringify({ job: who, run: out, usd })}\n`); } });
      const end = await runChain({ wish: job.words, pictures, texts }, { ...tools, ask }, folderStore(desk), { signal: AbortSignal.timeout(15 * 60_000) });
      if (end.picture) { const { data, height, width } = flat(end.picture); await saveHandImage(join(desk, 'result.png'), width, height, data); }
      writeFileSync(join(desk, 'result.json'), JSON.stringify({ did: end.did, say: end.say, wrong: end.wrong, states: end.states.length, layers: end.picture?.stack.map(({ name, origin }) => `${name} (${origin})`) ?? [], usd: end.usd, ms: Date.now() - from, refusals: end.refusals }, null, 1));
      console.log(`${id} ${end.did}: ${end.say.slice(0, 160)} | ${end.states.length.toString()} states, $${end.usd.toFixed(4)}, ${Math.round((Date.now() - from) / 1000).toString()} s${end.wrong.length ? ` | wrong: ${end.wrong.join(' / ').slice(0, 300)}` : ''}`);
    } catch (error) { console.log(`${id} broke: ${error instanceof Error ? error.message : String(error)}`); }
  }
}));
tools.close();
