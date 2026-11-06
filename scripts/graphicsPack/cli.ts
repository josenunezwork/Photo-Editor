import { resolve } from 'node:path';
import { reason } from './contract';
import { runPack } from './pipeline';
import { verifyPack } from './verify';

export const HELP = `Local Graphics Delivery Pack
  npm run graphics:pack -- --manifest /absolute/pack.json --out /absolute/new-folder
  npm run graphics:pack -- --verify /absolute/existing-pack

Approved, SHA-bound local sRGB PNG/JPEG masters × named exact dimensions.
Every target requires background: "white". Opaque PNG; full frame; no crop/upscale.
Open proof.html after completion. Technical pass does not confer creative approval.
Exit 0: all planned outputs verified; 2: verified partial pack; 1: invalid, interrupted or corrupt.
See docs/GRAPHICS_PACK.md for the canonical manifest, limits and metadata policy.
`;

export async function main(args: string[], log: (message: string) => void = console.log): Promise<number> {
  try {
    if (args.length === 1 && args[0] === '--help') { log(HELP); return 0; }
    if (args.length === 2 && args[0] === '--verify' && args[1]) {
      const checked = await verifyPack(resolve(args[1])); log(JSON.stringify(checked)); return checked.status === 'complete' ? 0 : 2;
    }
    if (args.length !== 4 || args[0] !== '--manifest' || !args[1] || args[2] !== '--out' || !args[3]) throw new Error('usage: ' + HELP);
    const started = performance.now();
    const report = await runPack(args[1], args[3]);
    log(JSON.stringify({ status: report.status, planned: report.planned, completed: report.completed, withheld: report.withheld,
      outputBytes: report.outputBytes, wallSeconds: (performance.now() - started) / 1000, proof: resolve(args[3], 'proof.html') }));
    return report.status === 'complete' ? 0 : 2;
  } catch (error) { log('graphics-pack: ' + reason(error)); return 1; }
}
