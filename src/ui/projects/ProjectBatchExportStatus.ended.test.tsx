// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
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
    expect(b.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(b);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('the side panel passes the workflow dismiss', () => {
    const src = readFileSync('src/ui/panels/ProjectPanel.tsx', 'utf8');
    expect(src).toContain('<ProjectBatchExportStatus view={batchExport.view} onStop={batchExport.stop} onDismiss={batchExport.dismiss} />');
  });
});
