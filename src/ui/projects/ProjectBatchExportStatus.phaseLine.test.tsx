// @vitest-environment jsdom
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
  ['completed with failures', { phase: 'completed' as const, processed: 10, requested: 8, failed: 2, unrequested: 0 }],
  ['unconfirmed', { phase: 'unconfirmed' as const }],
] as const;

describe('ended export status phase line', () => {
  it.each(ended)('%s names its phase exactly once', (_n, patch) => {
    const view = { ...base, ...patch } as ProjectBatchExportView;
    render(<ProjectBatchExportStatus view={view} onStop={vi.fn()} onDismiss={vi.fn()} />);
    const section = screen.getByLabelText(COPY.status);
    expect(section.textContent!.split(COPY[view.phase]).length).toBe(2);
  });

  it('a refused Stop in the stopping phase does not call onStop', () => {
    const onStop = vi.fn();
    render(<ProjectBatchExportStatus view={{ ...base, phase: 'stopping' }} onStop={onStop} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onStop).not.toHaveBeenCalled();
  });
});
