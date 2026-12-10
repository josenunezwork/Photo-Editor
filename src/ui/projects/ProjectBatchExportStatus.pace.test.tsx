// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';

afterEach(cleanup);

const base: ProjectBatchExportView = {
  projectId: 'p', projectName: 'Catalogue', scope: 'All photos', phase: 'running', total: 300, processed: 12,
  requested: 12, failed: 0, unrequested: 288, current: { id: 'x', title: 'Front view' },
};
const pace = { perMinute: 40, secondsLeft: 432 };
const live = () => screen.getAllByText((_, node) => node?.getAttribute('aria-live') === 'polite')[0]!.textContent;

describe('export status pace line', () => {
  it('reads the copy the brief asks for', () => {
    expect(COPY.runningLine(12, 300, pace)).toBe('12 of 300 photos · about 40 a minute · about 7 min left');
    expect(COPY.runningLine(12, 300, null)).toBe('12 of 300 photos · Working out the time left…');
    expect(COPY.runningLine(1, 300, { perMinute: 0.2, secondsLeft: 90_000 })).toBe('1 of 300 photos · more than an hour left');
    expect(COPY.runningLine(299, 300, { perMinute: 60, secondsLeft: 1 })).toBe('299 of 300 photos · about 60 a minute · less than a minute left');
  });

  it.each([
    ['estimating', { pace: null }, '12 of 300 photos · Working out the time left…'],
    ['running', { pace }, '12 of 300 photos · about 40 a minute · about 7 min left'],
    ['stopping', { phase: 'stopping' as const, pace: null }, '12 of 300 photos'],
  ])('compact line while %s has no file name', (_name, patch, text) => {
    render(<ProjectBatchExportStatus compact view={{ ...base, ...patch }} onStop={vi.fn()} />);
    expect(live()).toBe(text);
  });

  it.each([
    ['estimating', { pace: null }, `${COPY.exporting} · 12 of 300 photos · Working out the time left… · Preparing “Front view”…`],
    ['running', { pace }, `${COPY.exporting} · 12 of 300 photos · about 40 a minute · about 7 min left · Preparing “Front view”…`],
    ['stopping', { phase: 'stopping' as const, pace: null }, `${COPY.stopping} · 12 of 300 photos`],
  ])('full line while %s keeps the file name only when running', (_name, patch, text) => {
    render(<ProjectBatchExportStatus view={{ ...base, ...patch }} onStop={vi.fn()} />);
    expect(live()).toBe(text);
  });

  it('keeps the download-request count only in the downloads notice', () => {
    render(<ProjectBatchExportStatus view={{ ...base, pace }} onStop={vi.fn()} />);
    expect(live()).not.toContain('download request');
    expect(screen.getByText(`${COPY.requestsSent(12)} ${COPY.notice}`)).toBeTruthy();
    cleanup();
    render(<ProjectBatchExportStatus view={{ ...base, pace, delivery: 'zip' }} onStop={vi.fn()} />);
    expect(screen.queryByText(/download request/)).toBeNull();
  });
});
