/**
 * Scores every draft of a draft-choice bank dump (the format draftChoiceEval.ts reads, through its own
 * loadDraftChoiceDump) by background departure E, using the warm embedding child, and prints AUROC and recall at a
 * false-positive rate (bad = truth loss > 5, the draft-choice studies' label). Writes, to a private folder outside the
 * repository, rows for selectiveAcceptCli.ts ({group: photo, score: -E so higher means more likely good, bad,
 * family: case group, case, draft}) and a summary with timings.
 *
 *   vite-node scripts/engine-eval/backgroundDepartureEval.ts --bank <dump dir> --out <private dir> \
 *     --embed-python <abs python> --embed-weights <abs model.safetensors> [--fpr 29/70] [--allow-incomplete]
 *
 * Measurement only: nothing in the engine reads E, and no draft, verdict or default changes.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryModule } from '../lib/isEntryModule';
import { EmbedNativeRunner } from '../generalImageWorker/embedNativeRunner';
import {
  auroc, BACKGROUND_DEPARTURE_BLOCK, backgroundDeparture, cropRgb, departureCrop, insidePatches, recallAtFpr,
} from './backgroundDeparture';
import { loadDraftChoiceDump, privateDumpDirectory } from './draftChoiceEval';

const BAD_LOSS = 5;
const FORBIDDEN = /hold-?out|held-?out/i;
const REPOSITORY = resolve(import.meta.dirname, '..', '..');

export interface DepartureRow {
  readonly group: string; readonly score: number; readonly bad: boolean; readonly family: string;
  readonly case: string; readonly draft: string;
}

/** A rate given as a decimal (0.414) or a fraction (29/70). */
export function parseRate(text: string): number {
  const match = /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(text.trim());
  const value = match ? Number(match[1]) / (match[2] ? Number(match[2]) : 1) : Number.NaN;
  if (!(value >= 0 && value <= 1)) throw new Error(`--fpr must be a rate between 0 and 1, got ${text}.`);
  return value;
}

/** The output folder: absolute, not held-out (by name or through a link), and outside the repository. */
export async function checkedOutputDirectory(out: string): Promise<string> {
  if (FORBIDDEN.test(out)) throw new Error(`Refusing held-out path ${out}.`);
  return privateDumpDirectory(out, REPOSITORY);
}

export function summarize(rows: readonly DepartureRow[], fpr: number) {
  const scores = rows.map(row => -row.score), bad = rows.map(row => row.bad);
  return { drafts: rows.length, bad: bad.filter(Boolean).length, auroc: auroc(scores, bad), ...recallAtFpr(scores, bad, fpr) };
}

async function main() {
  const { values } = parseArgs({ options: {
    bank: { type: 'string' }, out: { type: 'string' }, 'embed-python': { type: 'string' }, 'embed-weights': { type: 'string' },
    fpr: { type: 'string', default: '29/70' }, 'allow-incomplete': { type: 'boolean' },
  } });
  const { bank, out } = values;
  const python = values['embed-python'], weights = values['embed-weights'];
  if (!bank || !out || !python || !weights) throw new Error('Supply --bank, --out, --embed-python and --embed-weights.');
  for (const path of [bank, out, python, weights]) if (FORBIDDEN.test(path)) throw new Error(`Refusing held-out path ${path}.`);
  const fpr = parseRate(values.fpr);
  const target = await checkedOutputDirectory(out);
  const { manifest, cases } = await loadDraftChoiceDump(bank, { allowIncomplete: values['allow-incomplete'] });
  const runner = new EmbedNativeRunner({ python, weights });
  const rows: DepartureRow[] = [];
  const mainRows: DepartureRow[] = [];
  const notes: string[] = [];
  const requestMs: number[] = [];
  let skipped = 0;
  const wallStarted = performance.now();
  try {
    if (!await runner.warmup()) throw new Error(`The embedding child did not start (${runner.failureReason() ?? 'unknown'}).`);
    const embed = async (rgb: Uint8Array, side: number) => {
      const result = await runner.embed(rgb, side, side, BACKGROUND_DEPARTURE_BLOCK);
      if (result.kind !== 'tokens') throw new Error(`Embedding ${result.kind}: ${result.reason}`);
      requestMs.push(result.elapsedMs);
      return result;
    };
    for (const item of cases) {
      const { view, truth } = item;
      if (!view) { skipped += truth.candidates.length; notes.push(`${truth.id}: more than one competition, no view; skipped.`); continue; }
      const crop = departureCrop(view.before.width, view.before.height, view.matte.roi);
      const before = await embed(cropRgb(view.before, crop), crop.side);
      const inside = insidePatches(view.matte, crop, before.grid);
      for (const [index, candidate] of view.candidates.entries()) {
        const draft = await embed(cropRgb(candidate.raster, crop), crop.side);
        const e = backgroundDeparture(before.tokens, draft.tokens, inside, before.dim);
        if (e === null) { skipped++; continue; }
        const row: DepartureRow = { group: truth.sourceSha256, score: -e, bad: truth.candidates[index].truth.loss > BAD_LOSS,
          family: truth.group, case: truth.id, draft: candidate.id };
        rows.push(row);
        if (candidate.id === truth.mainChoice) mainRows.push(row);
      }
    }
  } finally {
    await runner.close();
  }
  const wallMs = performance.now() - wallStarted;
  const stats = runner.stats();
  const all = summarize(rows, fpr), mains = summarize(mainRows, fpr);
  const draftRequests = requestMs.length - cases.length;
  const summary = {
    bank: { revision: manifest.revision, complete: manifest.complete, cases: cases.length }, fpr, all, main: mains, skipped,
    timing: { backend: stats.backend, childStartMs: stats.startMs, requests: requestMs.length,
      meanRequestMs: requestMs.reduce((sum, ms) => sum + ms, 0) / Math.max(1, requestMs.length),
      wallMsPerDraft: wallMs / Math.max(1, draftRequests), peakRssBytes: stats.peakRssBytes },
    notes,
  };
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'departure-rows.json'), JSON.stringify(rows) + '\n', { mode: 0o600 });
  await writeFile(join(target, 'departure-rows-main.json'), JSON.stringify(mainRows) + '\n', { mode: 0o600 });
  await writeFile(join(target, 'departure-summary.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
  const pct = (value: number) => `${(100 * value).toFixed(1)}%`;
  const line = (label: string, s: ReturnType<typeof summarize>) => `${label}: ${s.drafts} drafts, ${s.bad} bad, AUROC ${s.auroc.toFixed(3)}, `
    + `recall ${pct(s.recall)} at FPR ${pct(s.fpr)} (threshold E >= ${s.threshold.toFixed(4)})`;
  process.stdout.write([
    `Bank ${manifest.revision.slice(0, 12)}${manifest.complete ? '' : ' (incomplete dump)'}: ${cases.length} cases, ${skipped} drafts skipped.`,
    line('All drafts', all), line("Main's chosen drafts", mains),
    `Child: ${stats.backend}, start ${stats.startMs} ms, ${requestMs.length} requests, ${summary.timing.meanRequestMs.toFixed(1)} ms per request in the child, `
      + `${summary.timing.wallMsPerDraft.toFixed(1)} ms wall per draft, peak RSS ${((stats.peakRssBytes ?? 0) / 2 ** 20).toFixed(0)} MiB.`,
    `Rows: ${join(target, 'departure-rows.json')}`,
  ].join('\n') + '\n');
}

if (isEntryModule(import.meta.url)) await main();
