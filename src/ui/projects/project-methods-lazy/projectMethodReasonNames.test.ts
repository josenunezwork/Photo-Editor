import { expect, it } from 'vitest';
import {
  isProjectMethodStaleSourceReason, isProjectMethodStorageRefusedReason, PROJECT_METHOD_COPY, PROJECT_METHOD_LEGACY_REASONS,
} from '@/lib/automation/project/jobs/projectMethodCopy';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { classifyNeedCheckRow, groupNeedCheckRows } from './projectMethodNeedCheckModel';
import { PROJECT_METHOD_RUN_CONTROL_COPY } from './projectMethodRunControlCopy';

const row = (ordinal: number, reason: string): ProjectMethodResultRow =>
  ({ ordinal, documentRefId: `photo-${ordinal}`, state: 'needs-check', reason });

const REASONS = [
  PROJECT_METHOD_COPY.staleSource, PROJECT_METHOD_COPY.storageRefused, PROJECT_METHOD_COPY.cloudBackup,
  PROJECT_METHOD_COPY.publicationStorage, PROJECT_METHOD_COPY.checkpointRefused, PROJECT_METHOD_COPY.leaseUnavailable,
  PROJECT_METHOD_RUN_CONTROL_COPY.unavailableSource,
];

it('words each reason as what happened, what is unchanged and what to do next', () => {
  expect(PROJECT_METHOD_COPY.staleSource).toBe('This photo changed after the run started. Its result was not saved. Run the look again on it.');
  expect(PROJECT_METHOD_COPY.storageRefused).toBe('The result for this photo could not be saved. This photo is unchanged. Run the look again on it.');
  expect(PROJECT_METHOD_COPY.cloudBackup).toBe('This result can’t be kept until Cloud backup is confirmed off for this project. This photo is unchanged. Turn off Cloud backup for this project, then keep the result again.');
  expect(PROJECT_METHOD_COPY.publicationStorage).toBe('This result could not be kept. This photo is unchanged. Keep the result again.');
  expect(PROJECT_METHOD_COPY.checkpointRefused).toBe('This run stopped because it could not save its progress. Photos not yet kept are unchanged. Run the look again.');
  expect(PROJECT_METHOD_COPY.leaseUnavailable).toBe('This run can no longer continue in this tab. Photos not yet kept are unchanged. Open the project in one tab only, then check the run there.');
  expect(PROJECT_METHOD_RUN_CONTROL_COPY.unavailableSource).toBe('A remaining photo changed, left this project or isn’t on this device. Run the look again to continue.');
});

it('never prints internal names and names the re-run one way', () => {
  for (const reason of REASONS) {
    expect([reason, /candidate|receipt|method|ledger|lease|checkpoint/i.test(reason)]).toEqual([reason, false]);
    expect([reason, /Apply the look again|Run the method again/.test(reason)]).toEqual([reason, false]);
  }
});

it('still groups rows saved with the earlier sentences', () => {
  expect(isProjectMethodStaleSourceReason(PROJECT_METHOD_LEGACY_REASONS.staleSource)).toBe(true);
  expect(isProjectMethodStaleSourceReason(PROJECT_METHOD_COPY.staleSource)).toBe(true);
  expect(isProjectMethodStorageRefusedReason(PROJECT_METHOD_LEGACY_REASONS.storageRefused)).toBe(true);
  expect(isProjectMethodStorageRefusedReason(PROJECT_METHOD_COPY.storageRefused)).toBe(true);
  expect(isProjectMethodStaleSourceReason(PROJECT_METHOD_COPY.storageRefused)).toBe(false);

  expect(classifyNeedCheckRow(row(0, PROJECT_METHOD_LEGACY_REASONS.staleSource))).toBe('source-changed');
  expect(classifyNeedCheckRow(row(0, PROJECT_METHOD_COPY.staleSource))).toBe('source-changed');
  expect(classifyNeedCheckRow(row(0, PROJECT_METHOD_LEGACY_REASONS.storageRefused))).toBe('source-unreadable');
  expect(classifyNeedCheckRow(row(0, PROJECT_METHOD_COPY.storageRefused))).toBe('source-unreadable');

  const groups = groupNeedCheckRows([
    row(0, PROJECT_METHOD_LEGACY_REASONS.staleSource), row(1, PROJECT_METHOD_COPY.staleSource),
    row(2, PROJECT_METHOD_LEGACY_REASONS.storageRefused), row(3, PROJECT_METHOD_COPY.storageRefused),
  ]);
  expect(groups.map(group => [group.kind, group.rows.map(item => item.ordinal)]).sort())
    .toEqual([['source-changed', [0, 1]], ['source-unreadable', [2, 3]]]);
});
