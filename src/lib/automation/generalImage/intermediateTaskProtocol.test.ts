import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS } from './types';
import { GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA as version, GENERAL_IMAGE_INTERMEDIATE_TASK_REVISION as executionRevision, GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS as maxSourcePixels } from './intermediateTaskTypes';
import { parseGeneralImageIntermediateTaskCapability, parseGeneralImageIntermediateTaskSummary, parseGeneralImageIntermediateTaskProposal, parseGeneralImageIntermediateReviewRequest, parseGeneralImageIntermediateReviewResult } from './intermediateTaskProtocol';

const ready = { version, executionRevision, ready: true, maxSourcePixels, reviewerModel: 'reviewer', reviewCeilingMicros: 1 };
const state = { version, taskId: 'task', intentEpoch: 0, stage: 'rejected', artifactId: 'artifact', useId: null, width: 1, height: 1, remainingGenerations: 0, remainingReviews: 0, remainingConsumptions: 0, detail: '' };
const review = { version, taskId: 'task', intentEpoch: 0, artifactId: 'artifact', intendedUse: 'Compose', requirements: ['Preserve'], program: 'pass' };
const result = { version, taskId: 'task', intentEpoch: 0, state, accounting: { imageReservedMicros: 1, modelReservedMicros: 1, imageCalls: 1, modelCalls: 1, experiments: 0, heldModelMicros: 0, heldModelCalls: 0 }, artifactId: 'artifact', useId: null, verdict: 'unusable', summary: 'Refused', receipt: { taskId: 'task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'expert-critic', model: 'reviewer', reservedMicros: 1, usage: null } };

describe('intermediate text boundaries', () => {
  const cases: readonly [string, number, number, (text: string) => unknown][] = [
    ['reviewer model', 200, 1, text => parseGeneralImageIntermediateTaskCapability({ ...ready, reviewerModel: text })],
    ['state detail', 1000, 0, text => parseGeneralImageIntermediateTaskSummary({ ...state, detail: text })],
    ['review summary', 1000, 1, text => parseGeneralImageIntermediateReviewResult({ ...result, summary: text })],
    ['request requirement', GENERAL_IMAGE_LIMITS.maxRequirementCharacters, 1, text => parseGeneralImageIntermediateReviewRequest({ ...review, requirements: [text] })],
    ['proposal requirement', GENERAL_IMAGE_LIMITS.maxRequirementCharacters, 1, text => parseGeneralImageIntermediateTaskProposal({ kind: 'intermediate-review', artifactId: 'artifact', intendedUse: 'Compose', requirements: [text], program: 'pass' })],
    ['request program', GENERAL_IMAGE_LIMITS.maxProgramCharacters, 1, text => parseGeneralImageIntermediateReviewRequest({ ...review, program: text })],
    ['proposal program', GENERAL_IMAGE_LIMITS.maxProgramCharacters, 1, text => parseGeneralImageIntermediateTaskProposal({ kind: 'intermediate-review', artifactId: 'artifact', intendedUse: 'Compose', requirements: ['Preserve'], program: text })],
    ['intended use', GENERAL_IMAGE_LIMITS.maxGoalCharacters, 1, text => parseGeneralImageIntermediateReviewRequest({ ...review, intendedUse: text })],
    ['generation prompt', GENERAL_IMAGE_LIMITS.maxGoalCharacters, 1, text => parseGeneralImageIntermediateTaskProposal({ kind: 'intermediate-generate', sourceAssetId: 'source', synthesisRegionId: 'region', prompt: text, explanation: 'Compose', requirementIds: [] })],
    ['generation explanation', GENERAL_IMAGE_LIMITS.maxGoalCharacters, 1, text => parseGeneralImageIntermediateTaskProposal({ kind: 'intermediate-generate', sourceAssetId: 'source', synthesisRegionId: 'region', prompt: 'Compose', explanation: text, requirementIds: [] })],
  ];
  it.each(cases)('keeps the exact %s maximum and trimmed minimum', (_name, max, min, parse) => {
    expect(parse('x'.repeat(max))).not.toBeNull();
    expect(parse('x'.repeat(max + 1))).toBeNull();
    expect(parse('')).toEqual(min === 0 ? expect.anything() : null);
    expect(parse(' '.repeat(max))).toEqual(min === 0 ? expect.anything() : null);
    if (min > 0) expect(parse(' x ')).not.toBeNull();
  });
});
