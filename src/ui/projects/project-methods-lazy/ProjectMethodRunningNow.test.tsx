// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { ProjectMethodRunningNow } from './ProjectMethodRunningNow';
import { projectRunNowPhotoIds } from './useProjectRunNowPhotos';

const making = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('./useProjectRunNowPhotos', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectRunNowPhotos')>(),
  useProjectRunNowPhotos: () => making.ids,
}));

beforeEach(() => { making.ids = []; });
afterEach(() => { cleanup(); });


it('draws nothing while no photo is in work', () => {
  const { container } = render(<ProjectMethodRunningNow recent={[{ id: 'r', title: 'Photo r', thumbnail: null }]} />);
  expect(container.firstChild).toBeNull();
});

it('reads the photos being made in target order from the in-flight ordinals, else the next to commit', () => {
  const job = (patch: Partial<AutomationJobRecord> = {}) => ({
    id: 'job', status: 'running', lease: null,
    plan: { kind: 'project-method-v1', target: { kind: 'project', projectId: 'p' }, projectMethod: { targets: ['a', 'b', 'c', 'd'].map(documentRefId => ({ documentRefId })) } },
    batchSummary: { nextOrdinal: 1, activeOrdinal: null }, ...patch,
  }) as unknown as AutomationJobRecord;
  expect(projectRunNowPhotoIds([job()], 'p', 'job', () => ({ nextOrdinal: 1, ordinals: [3, 1] }))).toEqual(['b', 'd']);
  expect(projectRunNowPhotoIds([job()], 'p', 'job', () => undefined)).toEqual(['b']);
  expect(projectRunNowPhotoIds([job()], 'other', 'job', () => undefined)).toEqual([]);
  expect(projectRunNowPhotoIds([job({ status: 'succeeded' })], 'p', 'job', () => undefined)).toEqual([]);
});
