import { reason } from '../graphicsPack/contract';
import { parseBox, parseConfig, requireThat } from './contract';
import { prepare, run, verify } from './workflow';
import { seal } from './proof';

export const HELP = `Local Catalog Cards
npm run catalog:cards -- prepare --batch DIR --photos DIR --box X,Y,W,H --out NEW --approved-srgb-white [--sku-field sku] [--allow-held]
npm run catalog:cards -- run --plan DIR --approve DIGEST --out NEW
npm run catalog:cards -- verify --out DIR
Review prepare's proof.html and all row bindings before approving its digest.
Only successfully verified deliverables/ contains delivery cards. Holds have no PNG.
Exit 0: complete; 2: explicitly allowed partial; 1: refused or interrupted/incomplete.
All processing is local; strict upstream audit uses the existing local Chromium renderer.`;

export async function main(args: string[], log: (text: string) => void = console.log): Promise<number> {
  if (!args.length || (args.length === 1 && args[0] === '--help')) { log(HELP); return 0; }
  try {
    const mode = args[0];
    requireThat(mode === 'prepare' || mode === 'run' || mode === 'verify', 'unknown-command');
    const allowed = mode === 'prepare' ? ['--batch', '--photos', '--box', '--out', '--approved-srgb-white', '--sku-field', '--allow-held']
      : mode === 'run' ? ['--plan', '--approve', '--out'] : ['--out'];
    const options = new Map<string, string>();
    for (let i = 1; i < args.length; i++) {
      const flag = args[i]!;
      requireThat(allowed.includes(flag) && !options.has(flag), 'unknown-or-repeated-argument: ' + flag);
      if (['--approved-srgb-white', '--allow-held'].includes(flag)) options.set(flag, 'true');
      else {
        const value = args[++i]; requireThat(value && !value.startsWith('--'), 'missing-argument: ' + flag); options.set(flag, value);
      }
    }
    const required = (flag: string): string => { const v = options.get(flag); requireThat(v, 'required: ' + flag); return v; };
    let result;
    if (mode === 'prepare') {
      const box = required('--box'); requireThat(/^\d+,\d+,\d+,\d+$/u.test(box), 'box-must-be-X,Y,W,H');
      const [x, y, width, height] = box.split(',').map(Number);
      result = await prepare(parseConfig({ batch: required('--batch'), photos: required('--photos'), box: parseBox({ x, y, width, height }),
        skuField: options.get('--sku-field') ?? null, approvedSrgbWhite: options.has('--approved-srgb-white'), allowHeld: options.has('--allow-held') }), required('--out'));
    } else if (mode === 'run') result = await run(required('--plan'), required('--approve'), required('--out'));
    else result = await verify(required('--out'));
    const held = result.rows.filter(r => r.status === 'held');
    log(JSON.stringify({ command: mode, approval: seal(result).digest, completed: result.rows.length - held.length,
      held: held.length, exceptions: held.map(r => ({ row: r.row, id: r.id, sku: r.sku, reasons: r.reasons })), out: required('--out') }, null, 2));
    return held.length ? 2 : 0;
  } catch (error) { log('Catalog cards refused: ' + JSON.stringify(reason(error))); return 1; }
}
