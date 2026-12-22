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
