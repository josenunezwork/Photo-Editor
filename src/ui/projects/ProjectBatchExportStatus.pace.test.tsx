// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const base: ProjectBatchExportView = {
  projectId: 'p', projectName: 'Catalogue', scope: 'All photos', phase: 'running', total: 300, processed: 12,
  requested: 12, failed: 0, unrequested: 288, current: { id: 'x', title: 'Front view' },
};
const pace = { perMinute: 40, secondsLeft: 432 };
const visibleLine = (container: HTMLElement) => {
  const paragraphs = [...container.querySelectorAll('section > p')];
  return paragraphs[0]!.textContent;
};
const live = () => screen.getByRole('status').textContent;

describe('export status pace line', () => {
  it('reads the copy the brief asks for', () => {
    expect(COPY.runningLine(12, 300, pace)).toBe('12 of 300 photos · about 7 min left');
    expect(COPY.runningLine(12, 300, null)).toBe('12 of 300 photos · Working out the time left…');
    expect(COPY.runningLine(1, 300, { perMinute: 0.2, secondsLeft: 90_000 })).toBe('1 of 300 photos · about 25 hr left');
    expect(COPY.runningLine(299, 300, { perMinute: 60, secondsLeft: 1 })).toBe('299 of 300 photos · less than a minute left');
  });

  it.each([
    ['estimating', { pace: null }, '12 of 300 photos · Working out the time left…'],
    ['running', { pace }, '12 of 300 photos · about 7 min left'],
    ['stopping', { phase: 'stopping' as const, pace: null }, '12 of 300 photos'],
  ])('compact line while %s has no file name', (_name, patch, text) => {
    const { container } = render(<ProjectBatchExportStatus compact view={{ ...base, ...patch }} onStop={vi.fn()} />);
    expect(visibleLine(container)).toBe(text);
    expect(container.querySelector('section > p')!.hasAttribute('aria-live')).toBe(false);
  });

  it.each([
    ['estimating', { pace: null }, '12 of 300 photos · Working out the time left…'],
    ['running', { pace }, '12 of 300 photos · about 7 min left'],
    ['stopping', { phase: 'stopping' as const, pace: null }, `${COPY.stopping} · 12 of 300 photos`],
  ])('full line while %s keeps the file name only when running', (_name, patch, text) => {
    const { container } = render(<ProjectBatchExportStatus view={{ ...base, ...patch }} onStop={vi.fn()} />);
    expect(visibleLine(container)).toBe(text);
    expect(container.querySelector('section > p')!.hasAttribute('aria-live')).toBe(false);
  });

  it('keeps the download-request count only in the downloads notice', () => {
    const { container } = render(<ProjectBatchExportStatus view={{ ...base, pace }} onStop={vi.fn()} />);
    expect(visibleLine(container)).not.toContain('download request');
    expect(live()).toBe(`${COPY.exporting} · 12 of 300 photos`);
    expect(live()).not.toContain('Front view');
    expect(live()).not.toContain('a minute');
    expect(screen.getByText(`${COPY.requestsSent(12)} ${COPY.notice}`)).toBeTruthy();
    cleanup();
    render(<ProjectBatchExportStatus view={{ ...base, pace, delivery: 'zip' }} onStop={vi.fn()} />);
    expect(screen.queryByText(/download request/)).toBeNull();
  });

  it('draws a 4 px bar and the photo in hand on a muted line, and the stop notice keeps saying a file in hand may still finish', () => {
    const { container } = render(<ProjectBatchExportStatus view={{ ...base, total: 40, processed: 12, pace }} onStop={vi.fn()} />);
    const bar = container.querySelector('section > div[aria-hidden="true"]')!;
    expect(bar.className).toContain('h-1 ');
    expect((bar.firstElementChild as HTMLElement).style.transform).toBe('translateX(-70%)');
    expect(bar.nextElementSibling!.textContent).toBe('12 of 40 photos · about 7 min left');
    expect(screen.getByText('Preparing “Front view”…').className).toContain('text-muted');
    expect(bar.nextElementSibling!.textContent).not.toContain('Exporting…');
    expect(screen.getByText(`${COPY.requestsSent(12)} Stop or leave this view to prevent further downloads. Preparation already in progress may finish. Check Downloads for requests already sent; those cannot be undone here.`)).toBeTruthy();
  });

  it('throttles a 300-photo export from 301 announcements to 5 (start, 25%, 50%, 75%, completion) and announces stop immediately', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);

    const visibleUpdates: string[] = [];
    const announcedUpdates: string[] = [];
    const record = (container: HTMLElement) => {
      const visible = (container.querySelector('section > p') ?? container.querySelector('section p'))!.textContent ?? '';
      if (visibleUpdates.at(-1) !== visible) visibleUpdates.push(visible);
      const status = live() ?? '';
      if (announcedUpdates.at(-1) !== status) announcedUpdates.push(status);
    };

    const photo = (processed: number): ProjectBatchExportView => ({
      ...base,
      processed,
      requested: processed,
      unrequested: 300 - processed,
      pace: { perMinute: 40, secondsLeft: Math.max(1, Math.round((300 - processed) * 1.5)) },
      current: { id: `p-${processed}`, title: `Item ${processed}.jpg` },
    });

    const { container, rerender } = render(<ProjectBatchExportStatus view={photo(1)} onStop={vi.fn()} />);
    record(container);

    for (let done = 2; done <= 300; done += 1) {
      vi.setSystemTime((done - 1) * 10);
      rerender(<ProjectBatchExportStatus view={photo(done)} onStop={vi.fn()} />);
      record(container);
    }

    vi.setSystemTime(3_000);
    rerender(<ProjectBatchExportStatus view={{ ...photo(300), phase: 'completed', current: null }} onStop={vi.fn()} />);
    record(container);

    expect(visibleUpdates).toHaveLength(301);
    expect(announcedUpdates).toEqual([
      `${COPY.exporting} · 1 of 300 photos`,
      `${COPY.exporting} · 75 of 300 photos`,
      `${COPY.exporting} · 150 of 300 photos`,
      `${COPY.exporting} · 225 of 300 photos`,
      COPY.requestedPhotos(300),
    ]);
    expect(announcedUpdates).toHaveLength(5);

    cleanup();
    vi.setSystemTime(0);
    const stopView = render(<ProjectBatchExportStatus view={photo(1)} onStop={vi.fn()} />);
    expect(live()).toBe(`${COPY.exporting} · 1 of 300 photos`);
    vi.setSystemTime(250);
    stopView.rerender(<ProjectBatchExportStatus view={{ ...photo(4), phase: 'stopping' }} onStop={vi.fn()} />);
    expect(live()).toBe(`${COPY.stopping} · 4 of 300 photos`);
    vi.setSystemTime(400);
    stopView.rerender(<ProjectBatchExportStatus view={{ ...photo(4), phase: 'unconfirmed', delivery: 'zip' }} onStop={vi.fn()} />);
    expect(live()).toBe(COPY.unconfirmedZipDetail);
  });
});
