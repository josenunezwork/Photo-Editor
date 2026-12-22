import { expect, it } from 'vitest';
import { automationJobHasSkippedPhotos, automationJobOutcomeLabel, automationJobPhotoCountsLabel, JOB_OUTCOME_COPY } from './jobOutcomeCopy';
import type { AutomationJobRecord } from './types';

const source = {
  status: 'succeeded', plan: { kind: 'project-batch-v1', recipeSnapshot: { steps: [{ type: 'isolate-subject' }] } }, artifacts: [],
  batchSummary: { processed: 14, skipped: 6, needsCheck: 2 },
} as unknown as AutomationJobRecord;

it('counts checks separately from other skipped photos without double counting', () => {
  expect(automationJobOutcomeLabel(source)).toBe('Done: 14 changed, 4 skipped, 2 need you');
  expect(automationJobHasSkippedPhotos(source)).toBe(true);
  expect(automationJobOutcomeLabel({ ...source, batchSummary: { ...source.batchSummary!, skipped: 1, needsCheck: 1 } }))
    .toBe('Done: 14 changed, 1 needs you');
});

it('reads legacy summaries and reports without inventing missing counts', () => {
  expect(automationJobOutcomeLabel({ ...source, batchSummary: { ...source.batchSummary!, needsCheck: undefined } }))
    .toBe('Done: 14 changed, 6 skipped');
  expect(automationJobOutcomeLabel({ ...source, batchSummary: undefined }))
    .toBe(JOB_OUTCOME_COPY.legacyDone);
  expect(automationJobOutcomeLabel({ ...source, batchSummary: undefined, artifacts: [{
    kind: 'report', id: 'r', name: 'Report', summary: 'Report', createdAt: 1,
    metrics: { processed: 2, skipped: 1, exported: 0 },
  }] })).toBe('Done: 2 changed, 1 skipped');
});

it('keeps clean completion plain and failed or cancelled meanings unchanged', () => {
  expect(automationJobOutcomeLabel({ ...source, batchSummary: { ...source.batchSummary!, skipped: 0, needsCheck: 0 } }))
    .toBe('Done: 14 changed');
  expect(automationJobOutcomeLabel({ ...source, status: 'failed' })).toBe('Failed');
  expect(automationJobOutcomeLabel({ ...source, status: 'cancelled' })).toBe('Stopped');
});

it('does not claim an export-only recipe changed the photo', () => {
  const exportOnly = { ...source, plan: { ...source.plan, recipeSnapshot: { ...source.plan.recipeSnapshot,
    steps: [{ type: 'export' as const, export: { format: 'png' as const, fileSuffix: 'proof' } }] } } };
  expect(automationJobOutcomeLabel(exportOnly)).toBe('Done: 14 processed, 4 skipped, 2 need you');
});

it('calls finished project method results prepared because a run never keeps photos', () => {
  const method = { ...source, plan: { ...source.plan, kind: 'project-method-v1' as const } };
  expect(automationJobOutcomeLabel(method)).toBe('Done: 14 results prepared, 4 skipped, 2 need you');
});

it('keeps the saved report summary wording while Activity says "need you"', () => {
  const counts = { processed: 14, skipped: 6, needsCheck: 2 };
  expect(automationJobPhotoCountsLabel(counts, 'prepared')).toBe('Done: 14 results prepared, 4 skipped, 2 need a check');
  expect(automationJobPhotoCountsLabel({ ...counts, needsCheck: 1 }, 'prepared')).toBe('Done: 14 results prepared, 5 skipped, 1 needs a check');
});

it('writes Review Skipped Photos in title case like the other buttons', () => {
  expect(JOB_OUTCOME_COPY.reviewSkipped).toBe('Review Skipped Photos');
});
