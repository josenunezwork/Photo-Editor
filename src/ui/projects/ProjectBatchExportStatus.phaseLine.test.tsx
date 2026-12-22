// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectBatchExportStatus } from './ProjectBatchExportStatus';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';

afterEach(cleanup);

const base: ProjectBatchExportView = {
  projectId: 'p', projectName: 'Catalogue', scope: 'All photos', phase: 'running', total: 10, processed: 4,
  requested: 4, failed: 0, unrequested: 6, current: null,
};

describe('ended export status phase line', () => {

  it('a refused Stop in the stopping phase does not call onStop', () => {
    const onStop = vi.fn();
    render(<ProjectBatchExportStatus view={{ ...base, phase: 'stopping' }} onStop={onStop} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onStop).not.toHaveBeenCalled();
  });
});
