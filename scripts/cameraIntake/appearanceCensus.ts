import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decodeSource } from '../graphicsPack/decode';
import { json } from './contract';
import { appearancePlan, appearanceBytes } from './appearancePlan';

// Qualification-only command; paths are supplied by the operator and receipts remain private.
const [input, output] = process.argv.slice(2);
if (!input || !output || process.argv.length !== 4) throw new Error('usage: appearanceCensus INPUT NEW_RECEIPT');
const plan = await appearancePlan({ input: resolve(input), out: resolve(output), assumeSrgb: true, allowHeld: true }, performance.now());
const rows = [];
for (const source of plan.sources) {
  let actualStrictConsumer = false;
  if (source.sha256) try { await decodeSource(await appearanceBytes(plan, source)); actualStrictConsumer = true; } catch { /* Actual existing decode refusal is the baseline. */ }
  rows.push({ ...source, actualStrictConsumer });
}
await writeFile(output, json({ method: plan.method, rows }), { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ candidates: rows.filter(s => s.status === 'candidate').length, newlyAccepted: rows.filter(s => s.status === 'candidate' && !s.actualStrictConsumer).length,
  held: rows.filter(s => s.status === 'held').length, reasons: rows.filter(s => s.status === 'held').reduce<Record<string, number>>((r, s) => { r[s.reason!] = (r[s.reason!] ?? 0) + 1; return r; }, {}) }));
