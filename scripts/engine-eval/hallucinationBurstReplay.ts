/**
 * $0 replay of the aligned-stroke burst rule in `measureGenerativeHallucination`: every saved paid reply under the
 * named archive folders is recomposed twice on the current code, once with main's fixed burst minimum and once with
 * the chance-aware minimum, and verdict flips are printed both ways. Saved replies hold photo-derived pixels, so they
 * are only read from the folders given, and flip planes are written outside the repository.
 *
 * usage: npx vite-node scripts/engine-eval/hallucinationBurstReplay.ts -- [--collateral-gate] [--only <text>] <out dir> <archive folder>...
 * An archive folder is walked for `call-*` directories holding `checks-0.json` and `plane-*.png`. `--collateral-gate`
 * recomposes with the collateral gate in report mode (target boxes parsed from the saved prompt); `--only` keeps calls
 * whose label contains the text.
 */
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { withAlignedBurstRule, type AlignedBurstObservation, type AlignedBurstRule } from '@/lib/automation/generalImage/generativeHallucination';
import { composePaidCarrierResult } from '../generalImageWorker/composePaidCarrierResult';
import { loadPaidCarrierCassette, replayPaidCarrierCassette, type PaidCarrierCassette } from './paidCarrierCassette';

const refused = (path: string) => /holdout|heldout/i.test(path);

async function findCalls(root: string, depth = 0): Promise<string[]> {
  if (refused(root)) throw new Error(`Refused path: ${root}`);
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const names = new Set(entries.map(entry => entry.name));
  if (names.has('checks-0.json') && [...names].some(name => name.startsWith('plane-') && name.endsWith('.png'))) return [root];
  if (depth >= 6) return [];
  const calls: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory() && !refused(entry.name)) calls.push(...await findCalls(join(root, entry.name), depth + 1));
  }
  return calls;
}

interface Arm { verdict: string; rejectedCheck: string | null; observations: AlignedBurstObservation[]; pixels: Uint8Array | null; gate: string }

function replay(cassette: PaidCarrierCassette, rule: AlignedBurstRule): Arm {
  const observations: AlignedBurstObservation[] = [];
  let pixels = null as Uint8Array | null;
  const report = withAlignedBurstRule(rule, () => replayPaidCarrierCassette(cassette, {
    compose: input => { const out = composePaidCarrierResult(collateralGate ? { ...input, gateMode: 'report' } : input); pixels = out.pixels; return out; },
  }), observation => observations.push(observation));
  const measured = report.replay.measurements ?? {};
  const gate = Object.entries(measured).filter(([key]) => /^collateral|^promptTargetBoxes/.test(key)).map(([key, value]) => `${key}=${value}`).join(',');
  return { verdict: report.replay.verdict, rejectedCheck: report.replay.rejectedCheck, observations, pixels, gate };
}

const args = process.argv.slice(2).filter(arg => arg !== '--');
const collateralGate = args.includes('--collateral-gate');
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? args.splice(onlyAt, 2)[1] ?? '' : '';
const [outDir, ...roots] = args.filter(arg => arg !== '--collateral-gate');
if (!outDir || roots.length === 0 || refused(outDir)) throw new Error('usage: hallucinationBurstReplay.ts -- <out dir> <archive folder>...');
await mkdir(outDir, { recursive: true });
const rows: Record<string, unknown>[] = [];
let measured = 0, calls = 0, errors = 0;
const flips = { acceptedNow: [] as string[], refusedNow: [] as string[], checkChanged: [] as string[] };
for (const root of roots) {
  for (const call of await findCalls(root)) {
    const id = relative(root, call).replaceAll('/', '__') || call;
    const label = `${root.split('/').filter(Boolean).pop()}:${id}`;
    if (only && !label.includes(only)) continue;
    try {
      const cassette = await loadPaidCarrierCassette(call);
      calls++;
      const fixed = replay(cassette, 'fixed'), chance = replay(cassette, 'chance');
      measured += Number(fixed.observations.length > 0);
      const last = chance.observations.at(-1) ?? null;
      const row = {
        call: label, recorded: cassette.recorded.verdict, recordedCheck: cassette.recorded.rejectedCheck,
        fixed: fixed.verdict, fixedCheck: fixed.rejectedCheck, chance: chance.verdict, chanceCheck: chance.rejectedCheck,
        burst: last ? { strokes: last.strokes, longest: last.longest, pairs: last.pairs, base: last.base, minimum: last.minimum } : null,
      };
      rows.push(row);
      if (fixed.verdict !== chance.verdict || fixed.rejectedCheck !== chance.rejectedCheck) {
        // Same verdict, different refusing check (both refused) is not a flip: it is listed apart.
        (fixed.verdict === chance.verdict ? flips.checkChanged : chance.verdict === 'accepted' ? flips.acceptedNow : flips.refusedNow).push(label);
        const { width, height, source } = cassette.native;
        const name = label.replace(/[^\w.-]+/g, '_');
        await writeFile(join(outDir, `${name}__source.png`), Buffer.from(encodeRgba8Png({ width, height, data: source })));
        for (const [arm, result] of [['fixed', fixed], ['chance', chance]] as const) {
          if (result.pixels) await writeFile(join(outDir, `${name}__${arm}.png`), Buffer.from(encodeRgba8Png({ width, height, data: result.pixels })));
        }
      }
      console.log(label, `recorded=${row.recorded}`, `fixed=${row.fixed}${row.fixedCheck ? `(${row.fixedCheck})` : ''}`,
        `chance=${row.chance}${row.chanceCheck ? `(${row.chanceCheck})` : ''}`,
        last ? `strokes=${last.strokes} longest=${last.longest} pairs=${last.pairs} min=${last.base}->${last.minimum}` : 'burst=not-reached',
        collateralGate ? `gate[${chance.gate || 'not-run'}]` : '');
    } catch (error) {
      errors++;
      console.log(label, 'ERROR', error instanceof Error ? error.message : error);
    }
  }
}
await writeFile(join(outDir, 'replay.json'), JSON.stringify({ calls, measured, errors, flips, rows }, null, 1));
console.log(`calls=${calls} burstMeasured=${measured} errors=${errors} acceptedNow=${flips.acceptedNow.length} refusedNow=${flips.refusedNow.length} checkChanged=${flips.checkChanged.length}`);
for (const call of flips.acceptedNow) console.log('FLIP refused->accepted', call);
for (const call of flips.refusedNow) console.log('FLIP accepted->refused', call);
for (const call of flips.checkChanged) console.log('CHECK CHANGED (refused on both arms)', call);
