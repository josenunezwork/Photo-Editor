import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  DESIGN_LAB_BASELINE_V1, parseLabBaselineV1, serializeLabBaselineV1,
  type LabBaselineV1,
} from '@/lib/automation/studio/lab/labBaseline';
import type { LabScorecardV1 } from '@/lib/automation/studio/lab/labScorecard';

const labRunner = vi.hoisted(() => ({
  realRunDesignLabV1: null as ((options?: { readonly keepSamples?: boolean }) => Promise<LabScorecardV1>) | null,
  reusableComparisonScorecard: null as Promise<LabScorecardV1> | null,
}));

async function runDesignLabV1(options?: { readonly keepSamples?: boolean }): Promise<LabScorecardV1> {
  const real = labRunner.realRunDesignLabV1;
  if (!real) throw new Error('The real design lab runner must be installed before the CLI test runs.');
  // Blind-review and byte-determinism paths must each execute independently,
  // including their pixel-bearing samples. This plain trampoline deliberately
  // has no Vitest mock-result history that could retain those scorecards.
  if (options?.keepSamples) return real({ keepSamples: true });
  labRunner.reusableComparisonScorecard ??= real();
  return labRunner.reusableComparisonScorecard;
}

vi.mock('@/lib/automation/studio/lab/labScorecard', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/automation/studio/lab/labScorecard')>(),
  runDesignLabV1,
}));

// The script runs its own gate on import unless this is set. Same shape as
// `check-bundle-budget.ts`'s boundary imports.
process.env.DESIGN_EVAL_IMPORTED = '1';
const {
  DESIGN_EVAL_BASELINE_PATH, parseDesignEvalArgsV1, runDesignEvalCliV1,
} = await import('./design-eval');

const root = fileURLToPath(new URL('../', import.meta.url));
const BASELINE_PATH = `${root}${DESIGN_EVAL_BASELINE_PATH}`;

interface Recorded {
  readonly lines: string[];
  readonly written: Map<string, string>;
  /**
   * The real bytes, not their length. An earlier draft recorded `byteLength`,
   * which would have let every sheet in the pack be the same image — or every
   * image be uniform grey — and still passed both the pack test and the
   * determinism test below.
   */
  readonly binaries: Map<string, Uint8Array>;
}

function memoryIo(files: ReadonlyMap<string, string>): Recorded & {
  readonly readFile: (path: string) => string | null;
  readonly writeFile: (path: string, contents: string) => void;
  readonly writeBinary: (path: string, bytes: Uint8Array) => void;
  readonly digest: () => string;
  readonly log: (line: string) => void;
} {
  const lines: string[] = [];
  const written = new Map<string, string>();
  const binaries = new Map<string, Uint8Array>();
  return {
    lines, written, binaries,
    readFile: (path) => files.get(path) ?? null,
    writeFile: (path, contents) => { written.set(path, contents); },
    writeBinary: (path, bytes) => { binaries.set(path, Uint8Array.from(bytes)); },
    log: (line) => { lines.push(line); },
    /**
     * Every emitted artifact reduced to one hash: log lines, text files and the
     * raw bytes of every image, each keyed by path and in sorted key order so
     * the digest is a fact about content rather than about `Map` insertion
     * order.
     */
    digest: () => {
      const hash = createHash('sha256');
      for (const line of lines) hash.update(`log:${line}\n`);
      for (const path of [...written.keys()].sort()) hash.update(`text:${path}:${written.get(path)!}`);
      for (const path of [...binaries.keys()].sort()) {
        hash.update(`bin:${path}:`);
        hash.update(binaries.get(path)!);
      }
      return hash.digest('hex');
    },
  };
}

const committed = parseLabBaselineV1(JSON.parse(readFileSync(BASELINE_PATH, 'utf8')));

function options(overrides: Partial<ReturnType<typeof parseDesignEvalArgsV1>> = {}) {
  return { ...parseDesignEvalArgsV1([]), ...overrides };
}

describe('design:eval CLI', () => {
  beforeAll(async () => {
    // The committed baseline is the thing every other assertion here is relative
    // to. If it will not parse, nothing below means anything.
    expect(committed, `${BASELINE_PATH} is not a readable design-eval baseline`).not.toBeNull();

    // Baseline/error tests exercise the CLI comparison branches only. Their
    // first no-sample invocation lazily creates one real scorecard, avoiding a
    // corpus run for parser-only filtered tests and re-rasterization for each
    // comparison fixture. Review-pack and byte-proof tests keep independent
    // full executions below.
    const scorecard = await vi.importActual<typeof import('@/lib/automation/studio/lab/labScorecard')>(
      '@/lib/automation/studio/lab/labScorecard',
    );
    labRunner.realRunDesignLabV1 = scorecard.runDesignLabV1;
  });

  afterAll(() => {
    labRunner.reusableComparisonScorecard = null;
    labRunner.realRunDesignLabV1 = null;
  });

  it('exits zero against the committed baseline', async () => {
    const io = memoryIo(new Map([[BASELINE_PATH, readFileSync(BASELINE_PATH, 'utf8')]]));
    const code = await runDesignEvalCliV1(options({ quiet: true }), io);
    expect(io.lines.join('\n')).toContain('QUALITY FLOORS — held.');
    expect(code).toBe(0);
    expect(io.written.size).toBe(0);
  });

  /**
   * The test this lane exists to have. A gate whose failure path has never run
   * is a gate nobody has checked can fail — and the corpus is deterministic, so
   * the only way to see red is to feed it a baseline claiming better numbers
   * than reality.
   */
  it('EXITS NON-ZERO on an unexplained regression', async () => {
    const worsened: LabBaselineV1 = {
      ...committed!,
      metrics: Object.fromEntries(Object.entries(committed!.metrics).map(([id, value]) => {
        // Claim a perfect adherence and perfect distinctness the run cannot
        // reach; every other metric keeps its real value so exactly the intended
        // two go red.
        if (id === 'findings.adherenceBp' || id === 'distinctness.pairRateBp') return [id, 10_000];
        return [id, value];
      })),
    };
    const io = memoryIo(new Map([[BASELINE_PATH, serializeLabBaselineV1(worsened)]]));
    const code = await runDesignEvalCliV1(options({ quiet: true }), io);
    expect(code).not.toBe(0);
    const printed = io.lines.join('\n');
    expect(printed).toContain('REGRESSED');
    expect(printed).toContain('UNEXPLAINED');
    expect(printed).toContain('findings.adherenceBp');
    expect(printed).toContain('design:eval FAILED');
    // A failing gate must not rewrite the file it just failed against.
    expect(io.written.size).toBe(0);
  });

  it('exits zero once that regression carries a written reason at its exact value', async () => {
    const real = committed!.metrics['findings.adherenceBp']!;
    const accepted: LabBaselineV1 = {
      ...committed!,
      metrics: { ...committed!.metrics, 'findings.adherenceBp': 10_000 },
      acceptedRegressions: [{
        metric: 'findings.adherenceBp',
        value: real,
        reason: 'Deliberate: this baseline claims an unreachable 100% so the accepted-regression path is exercised.',
      }],
    };
    const io = memoryIo(new Map([[BASELINE_PATH, serializeLabBaselineV1(accepted)]]));
    const code = await runDesignEvalCliV1(options({ quiet: true }), io);
    expect(io.lines.join('\n')).toContain('[accepted, with a written reason]');
    expect(code).toBe(0);
  });

  it('EXITS NON-ZERO rather than letting --update quietly re-baseline a drop', async () => {
    const worsened: LabBaselineV1 = {
      ...committed!,
      metrics: { ...committed!.metrics, 'findings.adherenceBp': 10_000 },
    };
    const io = memoryIo(new Map([[BASELINE_PATH, serializeLabBaselineV1(worsened)]]));
    const code = await runDesignEvalCliV1(options({ quiet: true, update: true }), io);
    expect(code).not.toBe(0);
    expect(io.lines.join('\n')).toContain('REFUSING TO UPDATE');
    expect(io.written.size).toBe(0);
  });

  it('EXITS NON-ZERO when there is no baseline at all', async () => {
    const io = memoryIo(new Map());
    const code = await runDesignEvalCliV1(options({ quiet: true }), io);
    expect(code).not.toBe(0);
    expect(io.lines.join('\n')).toContain('Nothing is being gated');
  });

  it('EXITS NON-ZERO on a baseline it cannot understand, instead of comparing anyway', async () => {
    const io = memoryIo(new Map([[BASELINE_PATH, '{ "version": "something-else" }']]));
    const code = await runDesignEvalCliV1(options({ quiet: true }), io);
    expect(code).not.toBe(0);
    expect(io.lines.join('\n')).toContain('BASELINE UNREADABLE');
  });

  it('writes a first baseline when asked and none exists', async () => {
    const io = memoryIo(new Map());
    const code = await runDesignEvalCliV1(options({ quiet: true, update: true }), io);
    expect(code).toBe(0);
    const recorded = parseLabBaselineV1(JSON.parse(io.written.get(BASELINE_PATH)!));
    expect(recorded).not.toBeNull();
    expect(recorded!.version).toBe(DESIGN_LAB_BASELINE_V1);
    expect(recorded!.acceptedRegressions).toEqual([]);
    // The committed baseline must be exactly what a fresh --update produces, or
    // the file in the tree is not the file the gate is measuring against.
    expect(io.written.get(BASELINE_PATH)).toBe(readFileSync(BASELINE_PATH, 'utf8'));
  });

  it('writes a de-identified review pack with the key held separately', async () => {
    const io = memoryIo(new Map([[BASELINE_PATH, readFileSync(BASELINE_PATH, 'utf8')]]));
    const code = await runDesignEvalCliV1(
      options({ quiet: true, blindReviewDir: 'lab-review-out', reviewSeed: 'cli-test-seed' }),
      io,
    );
    expect(code).toBe(0);
    const paths = [...io.written.keys()];
    expect(paths.some((path) => path.endsWith('index.html'))).toBe(true);
    expect(paths.some((path) => path.endsWith('protocol.json'))).toBe(true);
    expect(paths.some((path) => path.endsWith('scores.template.json'))).toBe(true);
    // The de-blinding key is written under `.key/`, never beside the sheets.
    const keyPath = paths.find((path) => path.endsWith('deblinding-key.json'))!;
    expect(keyPath).toContain('/.key/');
    expect(io.binaries.size).toBeGreaterThan(0);
    expect(io.lines.join('\n')).toContain('No review has been run');

    // The sheets must be different PICTURES, not merely different filenames.
    // Comparing the bytes is the only version of this assertion that fails when
    // the rasterizer regresses to painting the same rectangle every time — and a
    // pack of identical images would sail through a review as "consistent".
    const images = [...io.binaries.values()];
    // The count it ANNOUNCES must be the count it wrote. A pack that reports
    // thirty sheets and emits nine is exactly the "number that reports success
    // about something broken" this lane was told to hunt.
    const announced = io.lines.join('\n').match(/BLIND REVIEW PACK — (\d+) de-identified sheets/u);
    expect(announced).not.toBeNull();
    expect(images.length).toBe(Number(announced![1]));
    expect(images.length).toBeGreaterThan(20);
    const uniqueImages = new Set(images.map((bytes) => createHash('sha256').update(bytes).digest('hex')));
    expect(uniqueImages.size).toBe(images.length);
    // And each must carry actual variation across its whole pixel array (past
    // the 54-byte BMP header): a uniform buffer is a blank sheet, and a blank
    // sheet scored by a reviewer is a result about nothing. Sampled across the
    // full array rather than one edge — BMP rows run bottom-up, so any single
    // slice can legitimately be one flat band of background.
    for (const bytes of images) {
      // Bytes have a fixed alphabet. Count across the complete payload without
      // copying it or inserting every pixel channel into a general-purpose Set.
      const seen = new Uint8Array(256);
      let distinctCount = 0;
      for (let index = 54; index < bytes.length; index += 1) {
        const value = bytes[index]!;
        if (seen[value] === 0) {
          seen[value] = 1;
          distinctCount += 1;
        }
      }
      expect(distinctCount).toBeGreaterThan(4);
    }
  });

  /**
   * The determinism claim, asserted over BYTES rather than over the metrics.
   *
   * A flaky quality gate is worse than no gate, because it teaches people to
   * ignore a red build. The scorecard's own suite proves the metrics repeat;
   * this proves the whole emitted artifact repeats — every log line, the
   * baseline text, the protocol JSON, the seeded sheet order, and the raw pixels
   * of all thirty sheet images. Those pixels are the part with the most room to
   * drift, and the part no metric comparison would notice.
   */
  it('is byte-identical across two full runs, images included', async () => {
    const run = async () => {
      const io = memoryIo(new Map([[BASELINE_PATH, readFileSync(BASELINE_PATH, 'utf8')]]));
      const code = await runDesignEvalCliV1(
        options({ blindReviewDir: 'lab-review-out', reviewSeed: 'determinism-seed' }),
        io,
      );
      expect(code).toBe(0);
      return io;
    };
    const first = await run();
    const second = await run();

    expect(second.digest()).toBe(first.digest());
    // Spelled out as well as hashed, so a failure says WHICH artifact drifted
    // rather than only that two hex strings differ.
    expect(second.lines).toEqual(first.lines);
    expect([...second.written.keys()].sort()).toEqual([...first.written.keys()].sort());
    for (const [path, contents] of first.written) expect(second.written.get(path)).toBe(contents);
    expect([...second.binaries.keys()].sort()).toEqual([...first.binaries.keys()].sort());
    for (const [path, bytes] of first.binaries) {
      expect(Buffer.from(second.binaries.get(path)!).equals(Buffer.from(bytes))).toBe(true);
    }
    // Guard the guard: the run must actually have produced the artifacts whose
    // stability is being asserted, or this test is comparing two empty maps.
    expect(first.binaries.size).toBeGreaterThan(20);
    expect(first.lines.length).toBeGreaterThan(20);
  });

  it('parses its flags without inventing defaults', () => {
    const parsed = parseDesignEvalArgsV1(['--update', '--quiet', '--review-seed', 'abc', '--blind-review', 'out']);
    expect(parsed.update).toBe(true);
    expect(parsed.quiet).toBe(true);
    expect(parsed.reviewSeed).toBe('abc');
    expect(parsed.blindReviewDir).toBe('out');
    const bare = parseDesignEvalArgsV1([]);
    expect(bare.update).toBe(false);
    expect(bare.blindReviewDir).toBeNull();
    expect(bare.baselinePath).toBe(BASELINE_PATH);
  });
});
