// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import { GHOST } from './projectButtonStyles';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';

afterEach(cleanup);

const base: ProjectBatchExportView = {
  projectId: 'p', projectName: 'Catalogue', scope: 'All photos', phase: 'running', total: 10, processed: 4,
  requested: 4, failed: 0, unrequested: 6, current: null,
};
const ended = [
  ['stopped', { phase: 'stopped' as const }],
  ['completed with failures', { phase: 'completed' as const, processed: 10, requested: 8, failed: 2, unrequested: 0, firstFailure: 'Photo 3 could not be read' }],
  ['unconfirmed', { phase: 'unconfirmed' as const }],
] as const;

describe('ended export status', () => {
  it.each(ended)('%s shows its phase as text and a Dismiss button, with no dead button', (_n, patch) => {
    const onDismiss = vi.fn();
    const view = { ...base, ...patch } as ProjectBatchExportView;
    render(<ProjectBatchExportStatus view={view} onStop={vi.fn()} onDismiss={onDismiss} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map(b => b.textContent)).toEqual([COPY.dismiss]);
    expect(buttons[0]!.className).toBe(GHOST);
    expect(screen.getAllByText(COPY[view.phase]).some(n => n.tagName !== 'BUTTON')).toBe(true);
    fireEvent.click(buttons[0]!);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps the first failure visible until Dismiss is pressed', () => {
    const onDismiss = vi.fn();
    render(<ProjectBatchExportStatus view={{ ...base, ...ended[1][1] } as ProjectBatchExportView} onStop={vi.fn()} onDismiss={onDismiss} />);
    expect(screen.getByRole('alert').textContent).toBe('Photo 3 could not be read');
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('without onDismiss there is no button at all', () => {
    render(<ProjectBatchExportStatus view={{ ...base, phase: 'stopped' }} onStop={vi.fn()} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('running keeps the Stop button and calls onStop; stopping stays disabled', () => {
    const onStop = vi.fn();
    const { container } = render(<ProjectBatchExportStatus view={base} onStop={onStop} />);
    const stop = screen.getByRole('button');
    expect(stop.textContent).toBe(COPY.running);
    // Stopping keeps the photos already written, so Stop is a ghost, not a fill or red.
    expect(stop.className).toBe(GHOST);
    expect(stop.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('button')).toHaveLength(1);
    cleanup();
    const stopping = vi.fn();
    render(<ProjectBatchExportStatus view={{ ...base, phase: 'stopping' }} onStop={stopping} />);
    const b = screen.getByRole('button');
    expect(b.textContent).toBe(COPY.stopping);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(b);
    expect(stopping).not.toHaveBeenCalled();
  });

  it('the compact variant is unchanged', () => {
    render(<ProjectBatchExportStatus compact view={base} onStop={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual([COPY.running]);
  });

  it('the compact stopping Stop stays focusable: aria-disabled, never natively disabled, and ignores clicks', () => {
    const onStop = vi.fn();
    render(<ProjectBatchExportStatus compact view={{ ...base, phase: 'stopping' }} onStop={onStop} />);
    const b = screen.getByRole('button') as HTMLButtonElement;
    expect(b.textContent).toBe(COPY.stopping);
    expect(b.disabled).toBe(false);
    expect(b.className).toBe(GHOST);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(b);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('the side panel passes the workflow dismiss', () => {
    const src = readFileSync('src/ui/panels/ProjectPanel.tsx', 'utf8');
    expect(src).toContain('<ProjectBatchExportStatus view={batchExport.view} onStop={batchExport.stop} onDismiss={batchExport.dismiss} />');
  });

  it('keeps firstFailure visible in Details for folder and ZIP exports when failed > 0', () => {
    const reason = '“shoe.jpg” was not exported: a folder named “shoe.jpg” is already there, so the photo was not saved. Your photos are unchanged.';
    render(<ProjectBatchExportStatus
      detailsElsewhere
      onStop={vi.fn()}
      view={{ ...base, delivery: 'folder', phase: 'completed', processed: 10, requested: 9, failed: 1, unrequested: 0, firstFailure: reason }}
    />);
    expect(screen.getByRole('alert').textContent).toBe(reason);
  });

  const done = { ...base, phase: 'completed' as const, processed: 10, requested: 10, unrequested: 0 };
  it.each([
    ['Downloads', undefined, '10 photos sent to Downloads', true],
    ['the chosen folder', 'folder' as const, '10 photos saved to the chosen folder', false],
    ['a ZIP', 'zip' as const, '10 photos in a ZIP sent to Downloads', true],
  ])('a clean finish names %s as the place the files went', (_place, delivery, line, downloadsNotice) => {
    render(<ProjectBatchExportStatus view={{ ...done, ...(delivery ? { delivery } : {}) }} onStop={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getAllByText(line).map((node) => node.tagName)).toEqual(['P', 'SPAN']);
    expect(document.body.textContent?.includes(COPY.downloadsNotice)).toBe(downloadsNotice);
    if (delivery === 'folder') expect(document.body.textContent).not.toContain('Downloads');
  });

  it('names the picked folder in the running notice and the done line', () => {
    const folder = { delivery: 'folder' as const, folderName: 'Catalogue-2026' };
    const { rerender } = render(<ProjectBatchExportStatus onStop={vi.fn()} view={{ ...base, ...folder }} />);
    expect(document.body.textContent).toContain('Files already saved to “Catalogue-2026” stay there.');
    rerender(<ProjectBatchExportStatus onStop={vi.fn()} view={{ ...base, delivery: 'folder' }} />);
    expect(document.body.textContent).toContain('Files already saved to your folder stay there.');
    rerender(<ProjectBatchExportStatus onStop={vi.fn()} view={{ ...done, ...folder }} />);
    expect(document.body.textContent).toContain('10 photos saved to “Catalogue-2026”');
  });

  it('uses destination-honest unconfirmed wording for folder and ZIP exports', () => {
    const { rerender } = render(<ProjectBatchExportStatus onStop={vi.fn()} view={{ ...base, delivery: 'folder', phase: 'unconfirmed' }} />);
    expect(document.body.textContent).toContain(COPY.unconfirmedFolderDetail);
    expect(document.body.textContent).not.toContain('Check Downloads');

    rerender(<ProjectBatchExportStatus onStop={vi.fn()} view={{ ...base, delivery: 'zip', phase: 'unconfirmed' }} />);
    expect(document.body.textContent).toContain(COPY.unconfirmedZipDetail);
    expect(document.body.textContent).not.toContain('Check Downloads');
  });
});
