import { HELP } from './copy';
import { LIMIT, digest, integer, json, need, safe, profileMode } from './contract';
import { runtime } from './source';
import { intake, prepare } from './prepare';
import { reviewSubset } from './review';
import { publish, verify } from './delivery';
import { stop } from './io';
import { measurements } from './workerClient';
export async function main(args: string[]): Promise<unknown> {
  if (!args.length || args.length === 1 && args[0] === '--help') return { help: HELP };
  await runtime(); const [command, ...rest] = args;
  const required: Record<string, string[]> = {
    intake: ['studio', 'max-bytes', 'out'], prepare: ['manifest', 'input-pin', 'out'],
    'review-subset': ['prepared', 'scope-pin', 'ids', 'out'],
    publish: ['review', 'scope-pin', 'review-pin', 'decisions', 'out'], verify: ['delivery', 'delivery-pin'],
  };
  need(command && required[command], 'unknown-command'); const options: Record<string, string> = {};
  const allowed = [...required[command]!, ...(command === 'prepare' ? ['profiles'] : [])];
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i]?.slice(2), value = rest[i + 1];
    need(rest[i]?.startsWith('--') && key && allowed.includes(key) && !(key in options)
      && value && !value.startsWith('--'), 'unknown-duplicate-or-missing-option'); options[key] = value;
  }
  need(required[command]!.every(k => k in options), 'missing-required-option');
  for (const [k, v] of Object.entries(options)) if (k.endsWith('-pin')) digest(v);
  switch (command) {
    case 'intake': {
      need(/^[1-9][0-9]*$/u.test(options['max-bytes']!), 'invalid-byte-cap');
      const cap = Number(options['max-bytes']); integer(cap, 1, LIMIT.image); return intake(options.studio!, cap, options.out!);
    }
    case 'prepare': return prepare(options.manifest!, options['input-pin']!, options.out!, profileMode(options.profiles ?? 'first-passing'));
    case 'review-subset': {
      const ids = options.ids!.split(','); ids.forEach(safe); return reviewSubset(options.prepared!, options['scope-pin']!, ids, options.out!);
    }
    case 'publish': return publish(options.review!, options['scope-pin']!, options['review-pin']!, options.decisions!, options.out!);
    case 'verify': return verify(options.delivery!, options['delivery-pin']!);
  }
}
{
  const started = performance.now(); process.on('SIGINT', stop); process.on('SIGTERM', stop);
  main(process.argv.slice(2)).then(result => {
    process.stdout.write(json({ result, machineSeconds: (performance.now() - started) / 1000, measurements }));
  }).catch((error: unknown) => {
    process.stderr.write(json({ refused: true, reason: error instanceof Error ? error.message : 'unknown-failure', machineSeconds: (performance.now() - started) / 1000 })); process.exitCode = 1;
  });
}
