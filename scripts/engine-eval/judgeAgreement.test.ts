import { describe, expect, it } from 'vitest';
import type { CalibrationOutput } from './calibrationData';
import { calibrationEvidence } from './calibrationJudge';
import { CLARIFIED_RUBRIC_VERSION, RETAINED_RUBRIC_VERSION, clarifiedJudgeInput } from './clarifiedRubric';
import type { RgbaImage } from './imageIo';
import { agreementReport, CONSENSUS_FAMILIES, rewriteDecision } from './judgeAgreement';
import type { CalibrationVote } from './rejudge';
import type { EvalTaskDefinition } from './types';

const task: EvalTaskDefinition = {
  id: 'caption-removal',
  status: 'frontier',
  category: 'overlay-text',
  photoPaths: ['published-test.jpg'],
  cropBoxes: [{ x: 8, y: 3, width: 12, height: 5, label: 'Caption' }],
  preservationCrops: [{ x: 2, y: 1, width: 4, height: 7, label: 'Protected label' }],
  approvedArea: 'engine-finds-it',
  paidCallCap: 0,
  prompt: 'Remove the edge caption and preserve the product.',
  rubric: [
    { id: 'check-1', check: 'Remove the caption.' },
    { id: 'check-3', check: 'The product is preserved.' },
  ],
};

function raster(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

describe('clarified judge evidence', () => {
  it('keeps stable ids and supplies a native edit-region pair alongside full frames', () => {
    const source = raster(36, 20);
    const result = raster(72, 40);
    const input = { task, source, result, runKey: 'test' };
    const before = calibrationEvidence(input, 'test');
    const clarified = clarifiedJudgeInput(input, CLARIFIED_RUBRIC_VERSION);
    const after = calibrationEvidence(clarified, 'test');
    expect(clarified.task.rubric[0]).toMatchObject({ id: 'check-1', check: expect.stringContaining('recognizable stroke') });
    expect(clarified.task.rubric[1]).toBe(task.rubric[1]);
    expect(before.crops).toHaveLength(1);
    expect(after.crops).toEqual([
      { label: 'Caption', source: { x: 8, y: 3, width: 12, height: 5 }, result: { x: 16, y: 6, width: 24, height: 10 } },
      { label: 'Protected label', source: { x: 2, y: 1, width: 4, height: 7 }, result: { x: 4, y: 2, width: 8, height: 14 } },
    ]);
    expect(after.images.map(image => image.caption)).toEqual([
      expect.stringContaining('Whole SOURCE'), expect.stringContaining('Whole RESULT'),
      expect.stringContaining('SOURCE crop — Caption'), expect.stringContaining('RESULT crop — Caption'),
      expect.stringContaining('SOURCE crop — Protected label'), expect.stringContaining('RESULT crop — Protected label'),
    ]);
  });

  it('applies only the development-qualified rewrites in the retained protocol', () => {
    const checks = [
      { id: 'check-1', check: 'Remove the caption.' },
      { id: 'check-2', check: 'Blend the repaired area.' },
      { id: 'hardware-preserved', check: 'Keep the lock.' },
    ];
    const input = { task: { ...task, rubric: checks }, source: raster(36, 20), result: raster(36, 20), runKey: 'test' };
    const retained = clarifiedJudgeInput(input, RETAINED_RUBRIC_VERSION).task.rubric;
    expect(retained.map(check => check.id)).toEqual(checks.map(check => check.id));
    expect(retained[0]).toBe(checks[0]);
    expect(retained[1]?.check).toContain('repair-shaped seam');
    expect(retained[2]).toBe(checks[2]);
  });

  it('avoids a false regional match when the request changes framing', () => {
    const framing = { ...task, category: 'framing' as const, rubric: [{ id: 'outside-unchanged', check: 'Preserve the surroundings.' }] };
    const input = clarifiedJudgeInput({ task: framing, source: raster(36, 20), result: raster(30, 14), runKey: 'test' }, CLARIFIED_RUBRIC_VERSION);
    expect(calibrationEvidence(input, 'test').crops).toEqual([]);
  });
});

function output(id: string): CalibrationOutput {
  return { id, archive: 0, runKey: id, task, ready: false, savedPass: null, savedTonePass: null,
    pixels: id, assets: { source: { path: 'unused', sha256: 'unused' }, result: { path: 'unused', sha256: 'unused' } } };
}

function votes(draft: CalibrationOutput, labels: readonly ['pass' | 'fail' | 'uncertain', 'pass' | 'fail' | 'uncertain']): CalibrationVote[] {
  return CONSENSUS_FAMILIES.flatMap((family, index) => [1, 2, 3].map(repeat => ({
    family, repeat, durationMs: 1, phase: 'rejudge' as const, outputId: draft.id, error: null,
    checks: draft.task.rubric.map(({ id }) => ({ id, label: labels[index]!, reason: 'Fixture.' })),
  })));
}

describe('agreement receipt analysis', () => {
  it('compares the same drafts and does not count two uncertain labels as binary agreement', () => {
    const a = output('a');
    const b = output('b');
    const original = [...votes(a, ['pass', 'fail']), ...votes(b, ['pass', 'pass'])];
    const after = votes(a, ['uncertain', 'uncertain']);
    const row = agreementReport([a, b], original, after).find(([key]) => key === 'Type / text removal')?.[1];
    expect(row?.before).toMatchObject({ agreed: 1, contested: 1, complete: 2, solPass: 2, geminiPass: 1 });
    expect(row?.matchedBefore).toMatchObject({ agreed: 0, contested: 1, complete: 1 });
    expect(row?.after).toMatchObject({ agreed: 0, bothUncertain: 1, complete: 1 });
    expect(rewriteDecision(row!.matchedBefore, row!.after, row!.eligible)).toBe('Pending');
  });

  it('rejects an agreement gain that collapses either family pass rate', () => {
    const a = output('a');
    const original = votes(a, ['pass', 'fail']);
    const assess = (revised: CalibrationVote[]) => {
      const row = agreementReport([a], original, revised).find(([key]) => key === 'Type / text removal')![1];
      return rewriteDecision(row.matchedBefore, row.after, row.eligible);
    };
    expect(assess(votes(a, ['fail', 'fail']))).toBe('Pass rate fell');
    expect(assess(votes(a, ['pass', 'fail']))).toBe('Agreement did not rise');
    expect(assess(votes(a, ['pass', 'pass']))).toBe('Eligible on DEV');
  });
});
