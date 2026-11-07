import { join } from 'node:path';
import { reason } from '../../graphicsPack/contract';
import { localPath } from '../../graphicsIntake/paths';
import { request, requireThat } from './contract';
import { prepare, publish } from './workflow';
import { reviewPlan, verifyRelease } from './verified';
export const HELP = `Local Campaign Editions
npm run campaign:editions -- prepare --catalog RUN --brand "Studio Goods" --accent "#28544c" --price-label "Price" --out NEW [--product-field product --price-field price] [--allow-held] [--reuse-release PREVIOUS --reuse-approval SHA256]
npm run campaign:editions -- review --plan PLAN
npm run campaign:editions -- publish --plan PLAN --approve DIGEST --out NEW
npm run campaign:editions -- verify --out RELEASE
Reusable schema-2 production: node scripts/campaignEditions/run.mjs prepare ...
Use both reuse options together with one completed release and its separately retained approval.
Inspect every promotion/layout and every page of proof.html's buyer PDF before approval.
Send only client.zip or public/. All artifacts stay outside Git; no provider calls or billing.
Exit 0: complete; 2: explicitly allowed held cells; 1: refused or incomplete.`;
export async function main(args: string[], log: (value: string) => void = console.log): Promise<number> {
  if (!args.length || (args.length === 1 && args[0] === '--help')) { log(HELP); return 0; }
  try {
    const command = args[0];
    requireThat(command && ['prepare', 'review', 'publish', 'verify'].includes(command), 'unknown-command');
    const allowed = command === 'prepare' ? ['--catalog', '--brand', '--accent', '--price-label', '--product-field', '--price-field', '--out', '--allow-held', '--reuse-release', '--reuse-approval']
      : command === 'publish' ? ['--plan', '--approve', '--out'] : command === 'review' ? ['--plan'] : ['--out'];
    const options = new Map<string, string>();
    for (let i = 1; i < args.length; i++) {
      const flag = args[i]!; requireThat(allowed.includes(flag) && !options.has(flag), 'unknown-or-repeated-argument: ' + flag);
      if (flag === '--allow-held') options.set(flag, 'true');
      else { const value = args[++i]; requireThat(value && !value.startsWith('--'), 'missing-argument: ' + flag); options.set(flag, value); }
    }
    const required = (flag: string): string => { const value = options.get(flag); requireThat(value, 'required: ' + flag); return value; };
    requireThat(options.has('--reuse-release') === options.has('--reuse-approval'), 'reuse-release-and-approval-required-together');
    let approval: string, rows, path: string, preparation: Record<string, unknown> | undefined;
    if (command === 'prepare' || command === 'review') {
      path = localPath(required(command === 'prepare' ? '--out' : '--plan'));
      const result = command === 'review' ? await reviewPlan(path) : await prepare(request({ catalog: required('--catalog'),
        brand: { name: required('--brand').trim(), accent: required('--accent').toLowerCase(), priceLabel: required('--price-label').trim() },
        productField: options.get('--product-field') ?? 'product', priceField: options.get('--price-field') ?? 'price', allowHeld: options.has('--allow-held') }), path, options.has('--reuse-release') ? { release: required('--reuse-release'), approval: required('--reuse-approval') } : undefined);
      approval = result.approval; rows = result.plan.rows; preparation = result.preparation;
    } else {
      path = localPath(required('--out'));
      const result = command === 'publish' ? await publish(required('--plan'), required('--approve'), path) : await verifyRelease(path);
      approval = result.approval; rows = result.rows;
    }
    const held = rows.filter(r => r.status !== 'included');
    log(JSON.stringify({ command, approval, proof: join(path, 'proof.html'), included: rows.length - held.length,
      partial: rows.filter(r => r.status === 'partial').length, held: rows.filter(r => r.status === 'held').length,
      ...(preparation ? { preparation } : {}),
      exceptions: held.map(r => ({ id: r.id, reasons: r.reasons })), providerCalls: 0, providerBilling: 0, out: path }, null, 2));
    return held.length ? 2 : 0;
  } catch (error) { log('Campaign editions refused: ' + JSON.stringify(reason(error))); return 1; }
}
