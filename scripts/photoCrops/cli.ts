import { prepare, render, publish, verify, stop } from './workflow';
import { demand, targets } from './contract';
export const HELP = `Local Subject-Preserving Photo Crops
prepare --input FOLDER --size NAME=WIDTHxHEIGHT [--size …] --out NEW --approved-srgb --grant-crop [--draft-render FOLDER --draft-framing FILE]
render --job FOLDER --framing FILE --out NEW
publish --render FOLDER --selection FILE --out NEW
verify --out FOLDER
stop --out FOLDER
Open review.html offline after prepare/render. Download one framing/selection return.
Exit 0 complete; 2 complete with holds or omissions; 1 refused/incomplete.
`;
export async function main(args: string[]): Promise<number> {
  if (args.length === 1 && args[0] === '--help') { console.log(HELP); return 0; }
  const [command, ...rest] = args, options = new Map<string, string>(), sizes: string[] = [];
  const keys = command === 'prepare' ? ['input', 'size', 'out', 'approved-srgb', 'grant-crop', 'draft-render', 'draft-framing'] : command === 'render' ? ['job', 'framing', 'out']
    : command === 'publish' ? ['render', 'selection', 'out'] : command === 'verify' || command === 'stop' ? ['out'] : [];
  demand(keys.length, 'unknown-command');
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!; demand(flag.startsWith('--') && keys.includes(flag.slice(2)), 'unknown-option'); const key = flag.slice(2);
    demand(key === 'size' || !options.has(key), 'duplicate-option');
    if (['approved-srgb', 'grant-crop'].includes(key)) options.set(key, 'true');
    else { const value = rest[++i]; demand(value && !value.startsWith('--'), 'missing-option-value'); if (key === 'size') sizes.push(value); else options.set(key, value); }
  }
  for (const k of keys.filter(k => !['size', 'draft-render', 'draft-framing'].includes(k))) demand(options.has(k), 'required-option: ' + k);
  demand(options.has('draft-render') === options.has('draft-framing'), 'draft-render-and-framing-required-together');
  const o = (key: string): string => options.get(key)!;
  const result = command === 'prepare' ? await prepare(o('input'), targets(sizes.map(s => { const m = /^([a-z][a-z0-9_-]{0,35})=(\d+)x(\d+)$/iu.exec(s); demand(m, 'invalid-size'); return { name: m[1], width: Number(m[2]), height: Number(m[3]) }; })), o('out'), options.has('draft-render') ? { renderPath: o('draft-render'), framingPath: o('draft-framing') } : undefined)
    : command === 'render' ? await render(o('job'), o('framing'), o('out')) : command === 'publish' ? await publish(o('render'), o('selection'), o('out'))
      : command === 'verify' ? await verify(o('out')) : await stop(o('out'));
  console.log(JSON.stringify(result)); return result.status;
}
main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  console.error(JSON.stringify({ status: 'refused', reason: error instanceof Error ? error.message : 'operation-failed' })); process.exitCode = 1;
});
