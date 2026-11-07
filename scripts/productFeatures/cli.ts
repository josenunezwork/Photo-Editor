import { prepare, review, publish, verify, verifyPublished } from './workflow';
import { demand, json } from './contract';
import { copy } from './copy';
export const HELP = `npm run studio:features -- prepare --job JOB.json --out NEW_WORK [--partial]
npm run studio:features -- verify --work WORK
npm run studio:features -- review --work WORK --digest EXACT_REVIEW_SHA256 --select C01:landscape,C01:square --out NEW_APPROVAL [--ack-holds]
npm run studio:features -- publish --work WORK --approval APPROVAL/approval.json --digest EXACT_APPROVAL_SHA256 --out NEW_STAGE
npm run studio:features -- verify --work WORK --approval APPROVAL/approval.json --digest EXACT_APPROVAL_SHA256 --published STAGE
All paths are local. All destination directories must be new with existing parents. No in-place resume: prepare again into a new directory. SIGINT/SIGTERM stop before completion. See docs/PRODUCT_FEATURES.md.`;
async function main(args: string[]) {
  if (!args.length || args[0] === '--help') { console.log(HELP); return; }
  const command = args.shift(), options = new Map<string, string>();
  const allowed: Record<string, string[]> = { prepare: ['job', 'out', 'partial'], review: ['work', 'out', 'select', 'ack-holds', 'digest'],
    publish: ['work', 'approval', 'digest', 'out'], verify: ['work', 'approval', 'digest', 'published'] };
  demand(command && allowed[command], 'unknown command');
  while (args.length) {
    const flag = args.shift()!; demand(flag.startsWith('--') && allowed[command]!.includes(flag.slice(2)) && !options.has(flag.slice(2)), 'unknown or duplicate option');
    const name = flag.slice(2), boolean = ['partial', 'ack-holds'].includes(name), value = boolean ? 'true' : args.shift();
    demand(value && !value.startsWith('--'), 'missing option value'); options.set(name, value);
  }
  const get = (key: string) => { const v = options.get(key); demand(v, `--${key} required`); return v; };
  let stopped = false; const stop = () => { stopped = true; }, checkStop = () => { demand(!stopped, copy.stop); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try {
    let result;
    if (command === 'prepare') result = await prepare(get('job'), get('out'), { partial: options.has('partial'), checkStop });
    else if (command === 'review') result = await review(get('work'), get('out'), get('select').split(','), options.has('ack-holds'), get('digest'), checkStop);
    else if (command === 'publish') result = await publish(get('work'), get('approval'), get('digest'), get('out'), checkStop);
    else if (options.has('published')) result = await verifyPublished(get('work'), get('approval'), get('digest'), get('published'), checkStop);
    else { demand(!options.has('approval') && !options.has('digest'), '--published required'); const v = await verify(get('work'), checkStop); result = { verified: v.folder.path, reviewDigest: v.reviewDigest, ready: v.plan.outcomes.filter(o => o.status === 'ready').length, holds: v.plan.outcomes.filter(o => o.status === 'hold').length }; }
    console.log(json(result));
  } finally { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}
main(process.argv.slice(2)).catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
