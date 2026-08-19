/**
 * `npm run design:eval` — the Creative Studio quality gate (DT8).
 *
 * Runs the offline design-eval corpus through DT1's compiler, the lab's
 * deterministic rasterizer and DT3's evaluators; prints a scorecard; and exits
 * non-zero on an unexplained regression against the committed baseline. Modelled
 * on `check-bundle-budget.ts`, which is the shape in this repository that has
 * actually held.
 *
 * Flags:
 *   --update                  rewrite the baseline (refuses while an unexplained
 *                             regression exists, and prints the entry to add)
 *   --baseline <path>         use a different baseline file
 *   --blind-review <dir>      write the de-identified review pack
 *   --review-seed <seed>      seed the blind-review shuffle
 *   --quiet                   metrics and verdict only
 *
 * Determinism is the point: no clock in a scored path, no randomness without a
 * stated seed, no network, no provider. A flaky quality gate is worse than none,
 * because it teaches people to ignore a red build.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { encodeBmp } from '../src/lib/export/bmp';
import {
  assessDesignLabRunV1, renderDesignLabScorecardV1, runDesignLabV1, type LabScorecardV1,
} from '../src/lib/automation/studio/lab/labScorecard';
import {
  baselineFromScorecardV1, compareToLabBaselineV1, parseLabBaselineV1,
  serializeLabBaselineV1, type LabBaselineV1,
} from '../src/lib/automation/studio/lab/labBaseline';
import {
  assertBlindReviewSheetV1, blindReviewResultsTemplateV1, buildBlindReviewSheetV1,
  renderBlindReviewIndexHtmlV1, BLIND_REVIEW_ADMISSIBILITY_V1, BLIND_REVIEW_PROTOCOL_V1,
  LAB_REVIEW_DIMENSIONS_V1,
} from '../src/lib/automation/studio/lab/labBlindReview';
import { labCorpusSourceV1 } from '../src/lib/automation/studio/lab/labCouncilSeam';
import type { DesignCopySourceV2 } from '../src/lib/automation/studio/grammar/designResolutionV2';

const root = fileURLToPath(new URL('../', import.meta.url));

export const DESIGN_EVAL_BASELINE_PATH = 'src/lib/automation/studio/lab/designEvalBaseline.json';

export interface DesignEvalIoV1 {
  readonly readFile: (path: string) => string | null;
  readonly writeFile: (path: string, contents: string) => void;
  readonly writeBinary: (path: string, bytes: Uint8Array) => void;
  readonly log: (line: string) => void;
}

/** The real filesystem. A test supplies its own and never touches the tree. */
export function nodeDesignEvalIoV1(): DesignEvalIoV1 {
  return {
    readFile: (path) => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return null;
      }
    },
    writeFile: (path, contents) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, contents, 'utf8');
    },
    writeBinary: (path, bytes) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
    },
    log: (line) => { process.stdout.write(`${line}\n`); },
  };
}

export interface DesignEvalOptionsV1 {
  readonly update: boolean;
  readonly quiet: boolean;
  readonly baselinePath: string;
  readonly blindReviewDir: string | null;
  readonly reviewSeed: string | null;
}

export function parseDesignEvalArgsV1(argv: readonly string[]): DesignEvalOptionsV1 {
  const value = (flag: string): string | null => {
    const index = argv.indexOf(flag);
    return index >= 0 && index + 1 < argv.length ? argv[index + 1]! : null;
  };
  return Object.freeze({
    update: argv.includes('--update'),
    quiet: argv.includes('--quiet'),
    baselinePath: resolve(root, value('--baseline') ?? DESIGN_EVAL_BASELINE_PATH),
    blindReviewDir: value('--blind-review'),
    reviewSeed: value('--review-seed'),
  });
}

/** Straight RGBA → the 24-bit BMP `encodeBmp` wants; samples are always opaque. */
function sampleBytes(sample: Readonly<{ width: number; height: number; rgba: Uint8ClampedArray }>): Uint8Array {
  return encodeBmp({ width: sample.width, height: sample.height, data: new Uint8Array(sample.rgba.buffer.slice(0)) });
}

function writeBlindReviewPack(
  scorecard: LabScorecardV1,
  directory: string,
  seed: string | null,
  io: DesignEvalIoV1,
): number {
  const briefs = new Map<string, DesignCopySourceV2>(
    labCorpusSourceV1().boards().map((board) => [board.id, board.brief] as const),
  );
  const { sheet, key } = buildBlindReviewSheetV1({
    results: scorecard.results,
    briefs,
    // The lab rasterizer is what drew these pixels, and the export says so on
    // every page. A pack that did not would let a completed review be reported
    // as evidence about the product's design quality, which it is not.
    renderModel: 'lab-coverage-model',
    ...(seed ? { seed } : {}),
  });
  const check = assertBlindReviewSheetV1(sheet, scorecard.results);
  if (!check.ok) {
    // Refusal, never repair. A sheet that leaks provenance is not a blinded
    // review; writing it anyway would produce a result that reads as blinded and
    // is not, which is worse than producing nothing.
    io.log('BLIND REVIEW EXPORT REFUSED — the sheet still carries identifying terms:');
    for (const leak of check.leaks) io.log(`  ${leak}`);
    return 1;
  }
  const imageName = (entry: { sheetId: string }): string => `${entry.sheetId}.bmp`;
  for (const entry of sheet.entries) {
    io.writeBinary(join(directory, imageName(entry)), sampleBytes(entry.sample));
  }
  io.writeFile(join(directory, 'index.html'), renderBlindReviewIndexHtmlV1(sheet, imageName));
  io.writeFile(join(directory, 'scores.template.json'), blindReviewResultsTemplateV1(sheet, 'reviewer-1'));
  io.writeFile(join(directory, 'protocol.json'), `${JSON.stringify({
    protocol: BLIND_REVIEW_PROTOCOL_V1,
    dimensions: LAB_REVIEW_DIMENSIONS_V1,
    renderModel: sheet.renderModel,
    admissibility: BLIND_REVIEW_ADMISSIBILITY_V1[sheet.renderModel],
    seed: sheet.seed,
    sheetCount: sheet.entries.length,
  }, null, 2)}\n`);
  // The key does NOT go in the reviewer's folder. `.key/` is a separate
  // directory so that sending someone "the review folder" cannot send them the
  // answers with it.
  io.writeFile(join(directory, '.key', 'deblinding-key.json'), `${JSON.stringify(key, null, 2)}\n`);
  io.log('');
  io.log(`BLIND REVIEW PACK — ${sheet.entries.length} de-identified sheets in ${directory}`);
  io.log(`  seed ${sheet.seed}; de-blinding key written separately to ${join(directory, '.key')}`);
  io.log(`  render model: ${sheet.renderModel} — ${BLIND_REVIEW_ADMISSIBILITY_V1[sheet.renderModel]}`);
  io.log('  NOTE: this is the apparatus. No review has been run, and the program still does not');
  io.log('  claim senior-designer quality.');
  return 0;
}

/**
 * The whole gate, as a function of its arguments and its IO.
 *
 * Returns an exit code rather than calling `process.exit`, so the failure path is
 * testable. `design-eval.test.ts` drives this directly with a deliberately
 * better-than-reality baseline and asserts a non-zero return — a gate whose
 * failure path has never been executed is a gate nobody has checked can fail.
 */
export async function runDesignEvalCliV1(
  options: DesignEvalOptionsV1,
  io: DesignEvalIoV1,
): Promise<number> {
  const scorecard = await runDesignLabV1({ keepSamples: options.blindReviewDir !== null });
  if (!options.quiet) for (const line of renderDesignLabScorecardV1(scorecard)) io.log(line);

  let exitCode = 0;

  // The absolute floors run first and are not baseline-relative: a corpus that
  // has collapsed to one composition, or filled up with structurally empty
  // candidates, fails here even on a first run with nothing to compare against.
  const verdict = assessDesignLabRunV1(scorecard);
  io.log('');
  if (verdict.ok) {
    io.log('QUALITY FLOORS — held.');
  } else {
    io.log('QUALITY FLOORS — FAILED. Adherence does not buy any of these back:');
    for (const reason of verdict.reasons) io.log(`  ${reason}`);
    exitCode = 1;
  }

  const raw = io.readFile(options.baselinePath);
  const parsed = raw === null ? null : parseLabBaselineV1(safeJson(raw));
  if (raw !== null && parsed === null) {
    io.log('');
    io.log(`BASELINE UNREADABLE — ${options.baselinePath} is not a valid design-eval baseline.`);
    io.log('  Refusing to compare against a file this gate does not understand.');
    return 1;
  }

  io.log('');
  if (parsed === null) {
    io.log(`NO BASELINE at ${options.baselinePath}.`);
    if (!options.update) {
      io.log('  Nothing is being gated. Record one with `npm run design:eval -- --update`.');
      exitCode = 1;
    } else {
      const baseline = baselineFromScorecardV1(scorecard, []);
      io.writeFile(options.baselinePath, serializeLabBaselineV1(baseline));
      io.log(`  Recorded ${scorecard.metrics.length} metrics as the first baseline.`);
    }
  } else {
    const comparison = compareToLabBaselineV1(scorecard, parsed);
    io.log(`BASELINE ${options.baselinePath}`);
    for (const line of comparison.lines) io.log(`  ${line}`);
    if (options.update) {
      const blocking = comparison.regressions.filter((entry) => !entry.excused);
      if (blocking.length > 0 || comparison.staleAcceptances.length > 0) {
        // `--update` must not be the way a regression gets recorded. The written
        // reason has to exist in the file BEFORE the number moves, which puts it
        // in the same commit as the number.
        io.log('');
        io.log('REFUSING TO UPDATE — an unexplained regression (or a stale acceptance) is present.');
        io.log('  Add or remove the acceptedRegressions entries above, then run --update again.');
        exitCode = 1;
      } else {
        const carried = carryAcceptances(parsed, scorecard);
        io.writeFile(options.baselinePath, serializeLabBaselineV1(baselineFromScorecardV1(scorecard, carried)));
        io.log('');
        io.log(`BASELINE UPDATED — ${scorecard.metrics.length} metrics, corpus ${scorecard.corpusDigest}.`);
      }
    } else if (!comparison.ok) {
      exitCode = 1;
    }
  }

  if (options.blindReviewDir !== null) {
    exitCode = Math.max(exitCode, writeBlindReviewPack(
      scorecard, resolve(root, options.blindReviewDir), options.reviewSeed, io,
    ));
  }

  io.log('');
  io.log(exitCode === 0 ? 'design:eval OK' : 'design:eval FAILED');
  return exitCode;
}

/**
 * Acceptances survive a `--update` only while they still describe the value they
 * were written about. Kept rather than dropped so the written reason stays in the
 * file — and therefore in the commit — beside the number it explains.
 */
function carryAcceptances(baseline: LabBaselineV1, scorecard: LabScorecardV1): readonly LabBaselineV1['acceptedRegressions'][number][] {
  const byId = new Map(scorecard.metrics.map((metric) => [metric.id, metric.value] as const));
  return baseline.acceptedRegressions.filter((entry) => byId.get(entry.metric) === entry.value);
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

// Imported by its own test; only the direct invocation runs the gate.
if (!process.env.DESIGN_EVAL_IMPORTED) {
  const code = await runDesignEvalCliV1(parseDesignEvalArgsV1(process.argv.slice(2)), nodeDesignEvalIoV1());
  process.exitCode = code;
}
