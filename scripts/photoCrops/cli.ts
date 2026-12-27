import { prepare, render, publish, verify, stop } from './workflow';
import { demand, targets } from './contract';
export const HELP = `Local Subject-Preserving Photo Crops
prepare --input FOLDER --size NAME=WIDTHxHEIGHT [--size …] --out NEW --approved-srgb --grant-crop [--mask-dir FOLDER] [--boxes FILE] [--draft-render FOLDER --draft-framing FILE]
render --job FOLDER [--framing FILE] --out NEW
publish --render FOLDER --selection FILE --out NEW
verify --out FOLDER
stop --out FOLDER
A crop is never enlarged, so a photo smaller than a size is held for it. Whole products at any size, on the photo's own plain backdrop: npm run catalogue:one-shape -- --help.
Photos: JPEG, PNG or WebP up to 64 megapixels. Colour profiles are converted to sRGB; one that cannot be read holds the photo.
--mask-dir takes masks named as for marketplace:batch (PHOTO-SHA256.png or PHOTO-NAME.png, white on the product, the photo's size).
--boxes takes JSON: { "photo.jpg": { "left": 0, "top": 0, "right": 100, "bottom": 100 } }, in pixels; a box wins over a mask.
Photos marked this way need no review page: run render without --framing.
Each photo gets a verdict (pass, look or held) and a reason, in report.json and on standard output.
Open review.html offline after prepare/render. Download one framing/selection return.
Exit 0 complete; 2 complete with holds or omissions; 1 refused/incomplete.
`;
export async function main(args: string[]): Promise<number> {
  if (args.length === 1 && args[0] === '--help') { console.log(HELP); return 0; }
  const [command, ...rest] = args, options = new Map<string, string>(), sizes: string[] = [];
  const optional = ['mask-dir', 'boxes', 'draft-render', 'draft-framing'];
  const keys = command === 'prepare' ? ['input', 'size', 'out', 'approved-srgb', 'grant-crop', ...optional] : command === 'render' ? ['job', 'framing', 'out']
    : command === 'publish' ? ['render', 'selection', 'out'] : command === 'verify' || command === 'stop' ? ['out'] : [];
  demand(keys.length, 'unknown-command');
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!; demand(flag.startsWith('--') && keys.includes(flag.slice(2)), 'unknown-option'); const key = flag.slice(2);
    demand(key === 'size' || !options.has(key), 'duplicate-option');
    if (['approved-srgb', 'grant-crop'].includes(key)) options.set(key, 'true');
    else { const value = rest[++i]; demand(value && !value.startsWith('--'), 'missing-option-value'); if (key === 'size') sizes.push(value); else options.set(key, value); }
  }
  for (const k of keys.filter(k => !['size', 'framing', ...optional].includes(k))) demand(options.has(k), 'required-option: ' + k);
  demand(options.has('draft-render') === options.has('draft-framing'), 'draft-render-and-framing-required-together');
  const o = (key: string): string => options.get(key)!;
  const result = command === 'prepare' ? await prepare(o('input'), targets(sizes.map(s => { const m = /^([a-z][a-z0-9_-]{0,35})=(\d+)x(\d+)$/iu.exec(s); demand(m, 'invalid-size'); return { name: m[1], width: Number(m[2]), height: Number(m[3]) }; })), o('out'), options.has('draft-render') ? { renderPath: o('draft-render'), framingPath: o('draft-framing') } : undefined,
    options.has('mask-dir') || options.has('boxes') ? { maskDir: options.get('mask-dir') ?? null, boxesPath: options.get('boxes') ?? null } : undefined)
    : command === 'render' ? await render(o('job'), options.get('framing') ?? null, o('out')) : command === 'publish' ? await publish(o('render'), o('selection'), o('out'))
      : command === 'verify' ? await verify(o('out')) : await stop(o('out'));
  console.log(JSON.stringify(result)); return result.status;
}
main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  console.error(JSON.stringify({ status: 'refused', reason: error instanceof Error ? error.message : 'operation-failed' })); process.exitCode = 1;
});
