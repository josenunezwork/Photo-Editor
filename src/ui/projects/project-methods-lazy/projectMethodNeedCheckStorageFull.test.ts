import { expect, it } from 'vitest';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import {
  classifyNeedCheckRow,
  formatNeedCheckCsv,
  groupNeedCheckRows,
  needCheckCardDetail,
  needCheckDeliveryChoices,
} from './projectMethodNeedCheckModel';
import { PROJECT_METHOD_NEED_CHECK_GROUPS } from './projectMethodsCopy';
import { PROJECT_METHOD_STORAGE_FULL_GROUP } from './projectMethodStorageFullCopy';

const row = (ordinal: number, reason: string): ProjectMethodResultRow =>
  ({ ordinal, documentRefId: `photo-${ordinal}`, state: 'needs-check', reason });

it('files storage-limit rows under their own group, never as an unreadable original', () => {
  const limit = PROJECT_METHOD_COPY.storageLimit(Math.round(1.98 * 1024 ** 3));
  expect(classifyNeedCheckRow(row(0, limit))).toBe('storage-full');
  expect(classifyNeedCheckRow(row(0, PROJECT_METHOD_COPY.storageLimit(0)))).toBe('storage-full');
  expect(classifyNeedCheckRow(row(0, PROJECT_METHOD_COPY.storageRefused))).toBe('source-unreadable');
  expect(classifyNeedCheckRow(row(0, PROJECT_METHOD_COPY.unavailableSource))).toBe('source-unreadable');

  const groups = groupNeedCheckRows([row(0, limit), row(1, limit), row(2, PROJECT_METHOD_COPY.unavailableSource)]);
  expect(groups.map(group => [group.kind, group.rows.length])).toEqual([['storage-full', 2], ['source-unreadable', 1]]);
  expect(groups[0]).toMatchObject({
    groupKey: 'storage-full', title: 'Not prepared: no room left', fix: PROJECT_METHOD_STORAGE_FULL_GROUP.fix,
    canRetryWithSettings: false,
  });
  expect(groups[0]!.title).not.toBe(PROJECT_METHOD_NEED_CHECK_GROUPS['source-unreadable'].title);
  expect(groups[0]!.fix).not.toMatch(/original file/i);
});

it('says how much other runs hold once in the list and does not put Use the Originals first', () => {
  const limit = PROJECT_METHOD_COPY.storageLimit(Math.round(1.98 * 1024 ** 3));
  const [group] = groupNeedCheckRows([row(0, limit)]);
  expect(needCheckCardDetail(group!.rows[0]!, group!, true)).toBe(limit);
  expect(formatNeedCheckCsv([group!], new Map(), true)).toContain('Results from other runs are using 2.0 GB.');
  expect(needCheckDeliveryChoices('storage-full')).toEqual(['omit', 'original']);
  expect(needCheckDeliveryChoices('source-unreadable')).toEqual(['original', 'omit']);
});

it('blames this run instead of other runs when the refusal reason reports no space held by other runs', () => {
  const ownLimit = PROJECT_METHOD_COPY.storageLimit(0);
  const [ownGroup] = groupNeedCheckRows([row(0, ownLimit), row(1, ownLimit)]);
  expect(ownGroup).toMatchObject({
    groupKey: 'storage-full',
    title: 'Not prepared: no room left',
    fix: PROJECT_METHOD_STORAGE_FULL_GROUP.fixThisRun,
  });
  expect(ownGroup!.fix).not.toMatch(/other runs/i);
  expect(ownGroup!.fix).toMatch(/this run/i);
  expect(ownGroup!.fix).not.toMatch(/original file/i);
  expect(needCheckCardDetail(ownGroup!.rows[0]!, ownGroup!, true)).toBe(ownLimit);

  // When any row reports space held by other runs, keep the other-runs sentence.
  const otherLimit = PROJECT_METHOD_COPY.storageLimit(50 * 1024 ** 2);
  const [mixedGroup] = groupNeedCheckRows([row(0, ownLimit), row(1, otherLimit)]);
  expect(mixedGroup!.fix).toBe(PROJECT_METHOD_STORAGE_FULL_GROUP.fix);
  expect(mixedGroup!.fix).toMatch(/other runs/i);
});
