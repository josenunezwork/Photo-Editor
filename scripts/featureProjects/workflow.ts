import { EDITOR_SHA, type Backend } from './browser';
import { demand } from '../productFeatures/contract';
export const HELP = `npm run studio:feature-projects -- prepare --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 --select ID:square|ID:landscape --font-face Arial --editor-sha e5c23fea3afbaca3077632a70ce76536dc58b2fe --backend metal --editor-url http://127.0.0.1:PORT --out NEW_PILOT
npm run studio:feature-projects -- verify --work WORK --approval APPROVAL.json --digest RETAINED_APPROVAL_SHA256 --select ID:square|ID:landscape --font-face Arial --editor-sha e5c23fea3afbaca3077632a70ce76536dc58b2fe --backend metal --editor-url http://127.0.0.1:PORT --project PILOT
One target per invocation. Local Node 24 and the exact reviewed native editor dev server required.
Preparation requires native UI review; it never approves a target or publishes a client file.
Only a matching installed Arial Bold face is admitted; supplied font binaries are never packaged.
Every output directory must be new, outside Git, with an existing parent. No overwrite/resume.
One target per invocation. Native heroKeepClear cases remain held; no bulk handoff claim. See docs/FEATURE_PROJECTS.md.`;
export interface Options { command: 'prepare' | 'verify'; work: string; approval: string; digest: string; select: string; face: string; url: string; backend: Backend; out: string }
export function parseArgs(args: string[]): Options {
  const [command, ...rest] = args;
  demand(command === 'prepare' || command === 'verify', 'unknown command');
  const values = new Map<string, string>();
  const allowed = ['work', 'approval', 'digest', 'select', 'font-face', 'editor-url', 'editor-sha', 'backend', command === 'prepare' ? 'out' : 'project'];
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]!, value = rest[i + 1];
    demand(flag.startsWith('--') && allowed.includes(flag.slice(2)) && !values.has(flag.slice(2)) && value && !value.startsWith('--'), 'unknown, duplicate or missing option');
    values.set(flag.slice(2), value);
  }
  const get = (key: string) => { const value = values.get(key); demand(value, `--${key} required`); return value; };
  const select = get('select');
  demand(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}:(square|landscape)$/u.test(select), 'one safe square or landscape target id required');
  demand(/^[a-f0-9]{64}$/u.test(get('digest')), 'retained approval SHA-256 required');
  demand(get('font-face') === 'Arial', 'qualified face scope is installed Arial Bold (Arial weight 700) only');
  demand(get('editor-sha') === EDITOR_SHA, 'exact reviewed native editor revision required');
  const backend = get('backend'); demand(backend === 'metal' || backend === 'swiftshader', 'known measured backend required');
  const url = new URL(get('editor-url'));
  demand(url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash && url.port, 'editor URL must be a plain 127.0.0.1 HTTP origin with an explicit port');
  return { command, work: get('work'), approval: get('approval'), digest: get('digest'), select, face: 'Arial', backend, url: url.origin, out: get(command === 'prepare' ? 'out' : 'project') };
}
export async function run(options: Options, checkStop: () => void = () => {}): Promise<unknown> {
  const { execute } = await import('./project');
  return execute(options, checkStop);
}
