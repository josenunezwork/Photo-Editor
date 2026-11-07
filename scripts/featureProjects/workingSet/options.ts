import { demand } from '../../productFeatures/contract';

export const HELP = `npm run studio:working-files -- --help
npm run studio:working-files -- prepare --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 --select C08:square,C01:landscape --out NEW_DIRECTORY
npm run studio:working-files -- verify --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 --select C08:square,C01:landscape --project DIRECTORY
One to four distinct approved targets. Own qualified local editor, Arial Bold and Metal.
Direct supervised route: node scripts/featureProjects/workingSet/cli.mjs (same arguments).
Direct cli.ts/vite-node and arbitrary npm lifecycle routes are unsupported.
New outside-Git destinations only. Preparation requires native review; it never publishes.`;

export interface Options {
  command: 'prepare' | 'verify'; work: string; approval: string; digest: string; selected: string[]; out: string;
}
export function selections(value: string): string[] {
  const selected = value.split(',');
  demand(selected.length >= 1 && selected.length <= 4 && new Set(selected).size === selected.length
    && new Set(selected.map(s => s.toLowerCase())).size === selected.length
    && selected.every(s => /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}:(square|landscape)$/u.test(s)),
  'select one to four distinct exact square or landscape target IDs');
  return selected.sort();
}
export function parseArgs(args: string[]): Options {
  const [command, ...rest] = args;
  demand(command === 'prepare' || command === 'verify', 'unknown working-set command');
  const destination = command === 'prepare' ? 'out' : 'project';
  const allowed = ['work', 'approval', 'digest', 'select', destination], values = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]!, value = rest[i + 1];
    demand(flag.startsWith('--') && allowed.includes(flag.slice(2)) && !values.has(flag.slice(2))
      && value && !value.startsWith('--'), 'unknown, duplicate or missing option');
    values.set(flag.slice(2), value);
  }
  const get = (key: string) => { const v = values.get(key); demand(v, `--${key} required`); return v; };
  demand(/^[a-f0-9]{64}$/u.test(get('digest')), 'retained approval SHA-256 required');
  return { command, work: get('work'), approval: get('approval'), digest: get('digest'), selected: selections(get('select')), out: get(destination) };
}
