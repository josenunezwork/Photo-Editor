// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AutomationJobItem, AutomationJobRecord, AutomationJobStatus } from '@/lib/automation/project/jobs/types';
import { hubProjectStatusKind, summarizeProjectStatuses } from '@/ui/hub/hubProjectStatus';
import { ProjectWaitingNotice, projectWaitingDotClass } from './ProjectWaitingNotice';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { isProjectReviewWaitingPrioritized, projectMethodWaiting } from './projectWaitingModel';

afterEach(cleanup);

const job = (status: AutomationJobStatus, patch: object = {}) => ({
  id: 'a', status, createdAt: 2, lease: null, attempts: [],
  plan: { kind: 'project-method-v1', projectMethod: { targets: Array.from({ length: 5 }, (_, ordinal) => ({ documentRefId: String(ordinal) })) } },
  batchSummary: { nextOrdinal: 0, activeOrdinal: null, resumeSafety: 'safe' },
  ...patch,
}) as unknown as AutomationJobRecord;
const pending = (count: number) => Array.from({ length: count }, (_, ordinal) => ({
  ordinal, documentRefId: String(ordinal), status: 'pending',
} as unknown as AutomationJobItem));
const idle = pending(5);

it('reads a run paused before any photo was ready as stopped, resumable, with the compact paused label', () => {
  const waiting = projectMethodWaiting(job('paused'), idle);
  expect(waiting).toMatchObject({
    destination: { kind: 'review', jobId: 'a', section: 'stopped' },
    compactLabel: COPY.pausedCompact, resumable: true, leftToProcess: 5,
  });
});

it('still names a storage-full hold in the paused label', () => {
  const waiting = projectMethodWaiting(job('paused', { methodHold: { kind: 'storage-full' } }), idle);
  expect(waiting?.label).toBe(COPY.pausedAt(0, 5, 0, 'storage full'));
  expect(waiting?.destination).toMatchObject({ section: 'stopped' });
  expect(waiting?.resumable).toBe(true);
});

it('offers no resume for a paused job that still holds a lease', () => {
  // Paused without a lease is always resumable, so the non-resumable branch is only reachable this way.
  const waiting = projectMethodWaiting(job('paused', { lease: { id: 'live' } }), idle);
  expect(waiting?.resumable).toBeUndefined();
});

it('counts that run under stopped on the hub, not running', () => {
  const waiting = projectMethodWaiting(job('paused'), idle);
  expect(hubProjectStatusKind(waiting)).toBe('stopped');
  const summary = summarizeProjectStatuses([{ kind: hubProjectStatusKind(waiting) } as never]);
  expect(summary.stopped).toBe(1);
  expect(summary.running).toBe(0);
});

it('draws the yellow dot and Resume or Review on the strip', () => {
  const waiting = projectMethodWaiting(job('paused'), idle)!;
  expect(projectWaitingDotClass(waiting.destination)).toBe('bg-warn');
  render(createElement(ProjectWaitingNotice, { waiting, onOpen: vi.fn(), onDismissNewPhotos: vi.fn() }));
  expect(screen.getByRole('button', { name: COPY.resumeOrReview })).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.viewWaiting })).toBeNull();
});

it('keeps a live run on progress with its fraction', () => {
  const live = projectMethodWaiting(job('running', { lease: { id: 'x' } }), [
    { ordinal: 0, documentRefId: '0', status: 'succeeded', methodResult: {} },
    ...pending(4).map((item, i) => ({ ...item, ordinal: i + 1, documentRefId: String(i + 1) })),
  ] as unknown as AutomationJobItem[]);
  expect(live?.destination).toMatchObject({ section: 'progress' });
  expect(live?.progress).toBeCloseTo(0.2);
  expect(live?.resumable).toBeUndefined();
});

it('pins the one behaviour change: a paused idle run now counts as a prioritised stopped review', () => {
  expect(isProjectReviewWaitingPrioritized(projectMethodWaiting(job('paused'), idle))).toBe(true);
});

it('leaves the ready, held, stopped and checks rows unchanged', () => {
  const changed = (n: number) => Array.from({ length: n }, (_, ordinal) => ({
    ordinal, documentRefId: String(ordinal), status: 'succeeded', methodResult: {},
  } as unknown as AutomationJobItem));
  const ready = projectMethodWaiting(job('succeeded'), changed(5));
  expect(ready).toMatchObject({ label: COPY.ready(5), destination: { section: 'ready' }, readyCount: 5 });
  const stopped = projectMethodWaiting(job('failed'), idle);
  expect(stopped?.destination).toMatchObject({ section: 'stopped' });
  expect(stopped?.label).toBe(COPY.stopped(0, 5));
});
