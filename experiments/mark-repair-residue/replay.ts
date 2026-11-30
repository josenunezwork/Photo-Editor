/** Replay the archived first draft versus the selected later draft in each removal trial. */
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { measureMarkRemovalRegression } from '@/lib/automation/generalImage/measuredVerification';
import { changedPixelBoundingBox } from '@/lib/automation/generalImage/reviewContract';
import { cropRgba, readImageRgba } from '../../scripts/engine-eval/imageIo';
import type { EvalTaskRunRecord } from '../../scripts/engine-eval/types';

const [p16, p11] = process.argv.slice(2);
if (!p16 || !p11) throw new Error('Supply the p16worker and p11live2 archive directories in order.');
const saved16 = resolve(p16);
const saved11 = resolve(p11);
const confirmations = new Set([
  'p16worker/B2-p3/T4-mailbox-text-04__r5',
  'p16worker/C-p3/T4-mailbox-text-04__r5',
  'p16worker/C-p3/T4-mailbox-text-04__r6',
  'p16worker/C-p3/T5-mailbox-text-39__r5',
  'p11live2/B-p1/T4-mailbox-text-04__r1',
]);
let archivedTrials = 0;
const rows = [];
const costsMs: number[] = [];

for (const [archive, root, passes] of [
  ['p16worker', saved16, (await readdir(saved16)).filter(name => /^(A|B2|C)-p[123]$/.test(name)).sort()],
  ['p11live2', saved11, ['B-p1']],
] as const) {
  for (const pass of passes) {
    const dir = join(root, pass);
    for (const file of (await readdir(join(dir, 'runs'))).filter(name => name.endsWith('.json')).sort()) {
      const trial = file.slice(0, -5);
      const id = `${archive}/${pass}/${trial}`;
      if (archive === 'p11live2' && !confirmations.has(id)) continue;
      if (archive === 'p16worker') archivedTrials += 1;
      const receipt: EvalTaskRunRecord = JSON.parse(await readFile(join(dir, 'runs', file), 'utf8'));
      const [first] = receipt.candidates;
      const winner = receipt.candidates.find(item => item.id === receipt.selectedCandidateId);
      if (!first || !winner || first === winner) continue;
      if (!receipt.layerProgram?.layers.every(layer => layer.kind === 'patch') || receipt.layerProgram.reframeKind) {
        throw new Error(`Expected a removal patch on the original grid for ${id}.`);
      }
      const [source, prior, candidate] = await Promise.all([
        readImageRgba(join(dir, receipt.sourceFile)),
        readImageRgba(join(dir, first.file)),
        readImageRgba(join(dir, winner.file)),
      ]);
      const roi = changedPixelBoundingBox(source, prior, 0);
      if (!roi) throw new Error(`Missing first-draft changes for ${id}.`);
      // A candidate archive loses the old matte, so recover its measured support from pixels changed by the first draft.
      // Unchanged pixels in this bounding rect fall out of the clearance denominator.
      const input = [cropRgba(source, roi), prior, candidate, roi, new Uint8Array(roi.width * roi.height).fill(255)] as const;
      const outcome = measureMarkRemovalRegression(...input);
      if (!outcome || outcome.regressed !== confirmations.has(id)) throw new Error(`Unexpected measurement for ${id}.`);
      for (let repeat = 0; repeat < 21 && outcome.regressed; repeat += 1) {
        const start = performance.now();
        measureMarkRemovalRegression(...input);
        if (repeat > 0) costsMs.push(performance.now() - start);
      }
      rows.push({ archive, pass, trial, prior: first.id, candidate: winner.id,
        finalPatchCount: receipt.layerProgram.layers.length, ...outcome, roi });
    }
  }
}

if (archivedTrials !== 216 || rows.length !== 80 || rows.filter(row => row.regressed).length !== confirmations.size) {
  throw new Error('The archives did not contain the expected 216 trials, 79 selections and one independent regression.');
}
costsMs.sort((a, b) => a - b);
console.error(`Host scan across ${costsMs.length} recorded iterations: p50 ${costsMs[49]?.toFixed(2)} ms, p95 ${costsMs[94]?.toFixed(2)} ms, max ${costsMs.at(-1)?.toFixed(2)} ms.`);
console.log(JSON.stringify({ archivedTrials, rows }, null, 2));
