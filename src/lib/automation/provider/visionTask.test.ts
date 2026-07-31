import { describe, expect, it } from 'vitest';

import { VISION_TASK_SCHEMA_VERSION, visionTaskFromUnknown } from './visionTask';

describe('vision task parser', () => {
  it('parses an example-transfer task with safe defaults and arbitrary goals', () => {
    const result = visionTaskFromUnknown({
      version: VISION_TASK_SCHEMA_VERSION,
      kind: 'example-transfer',
      goal: 'Transfer the bespoke editorial treatment without changing the subject.',
      examples: [{ before: './before.png', desiredAfter: './after.png' }],
      targetSelector: { paths: ['./target-a.png', './target-b.png'] },
    });

    expect(result).toEqual({
      errors: [],
      task: expect.objectContaining({
        execution: { canary: 1, policy: 'canary' },
        output: { policy: 'new-export' },
        targetSelector: { paths: ['./target-a.png', './target-b.png'] },
      }),
    });
  });

  it('parses a project goal with arbitrary instruction and preservation language', () => {
    const result = visionTaskFromUnknown({
      version: VISION_TASK_SCHEMA_VERSION,
      kind: 'project-goal',
      goal: 'Make the full project feel like a restrained editorial campaign; preserve each subject, crop, and brand mark.',
      targetSelector: { paths: ['./hero.png', './detail.png'] },
    });

    expect(result).toEqual({
      errors: [],
      task: expect.objectContaining({
        goal: 'Make the full project feel like a restrained editorial campaign; preserve each subject, crop, and brand mark.',
        kind: 'project-goal',
        targetSelector: { paths: ['./hero.png', './detail.png'] },
      }),
    });
  });

  it('requires paired examples and distinct targets', () => {
    const result = visionTaskFromUnknown({
      version: 1,
      kind: 'example-transfer',
      goal: 'Transfer it.',
      examples: [{ before: './before.png' }],
      targetSelector: { paths: ['./target.png', './target.png'] },
    });

    expect(result.task).toBeNull();
    expect(result.errors).toContain('examples[0].desiredAfter must be a non-empty string.');
    expect(result.errors).toContain('example-transfer requires at least one before/desiredAfter example pair.');
    expect(result.errors).toContain('targetSelector.paths must be distinct.');
  });

  it('allows a project goal without examples but rejects unsafe policy overrides', () => {
    const result = visionTaskFromUnknown({
      version: 1,
      kind: 'project-goal',
      goal: 'Prepare a coherent launch set.',
      targetSelector: { paths: ['./hero.png'] },
      output: { policy: 'overwrite-source' },
      execution: { policy: 'all-at-once', canary: 0 },
    });

    expect(result.task).toBeNull();
    expect(result.errors).toEqual(expect.arrayContaining([
      'output.policy must be new-export.',
      'execution.policy must be canary.',
      'execution.canary must be a positive integer.',
    ]));
  });

  it('rejects unsupported fields at every object layer instead of silently dropping them', () => {
    const result = visionTaskFromUnknown({
      version: 1,
      kind: 'project-goal',
      goal: 'Prepare a coherent launch set.',
      examples: [{ before: './before.png', desiredAfter: './after.png', styleHint: 'film' }],
      targetSelector: { paths: './target.png', path: './ignored.png' },
      output: { policy: 'new-export', overwrite: true },
      execution: { policy: 'canary', canary: 1, autoApprove: true },
      unexpected: true,
    });

    expect(result.task).toBeNull();
    expect(result.errors).toContain('unexpected is not supported.');
    expect(result.errors).toContain('examples[0].styleHint is not supported.');
    expect(result.errors).toContain('targetSelector.path is not supported.');
    expect(result.errors).toContain('output.overwrite is not supported.');
    expect(result.errors).toContain('execution.autoApprove is not supported.');
    expect(result.errors).toContain('targetSelector.paths must be a non-empty array.');
  });

  it('rejects a canary larger than the selected target set', () => {
    const result = visionTaskFromUnknown({
      version: 1,
      kind: 'project-goal',
      goal: 'Prepare a coherent launch set.',
      targetSelector: { paths: ['./target.png'] },
      execution: { policy: 'canary', canary: 2 },
    });

    expect(result.task).toBeNull();
    expect(result.errors).toContain('execution.canary cannot exceed the number of selected targets.');
  });
});
