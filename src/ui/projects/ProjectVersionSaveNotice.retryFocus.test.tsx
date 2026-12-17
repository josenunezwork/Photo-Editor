// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectVersionSaveNotice } from './ProjectVersionSaveNotice';
import { PROJECT_VERSION_SAVE_COPY as COPY } from './projectVersionSaveCopy';
import type { ProjectVersionSaveView } from './useProjectVersionSaveWorkflow';

afterEach(cleanup);

const blocked: ProjectVersionSaveView = { projectId: 'p', refId: 'r', projectName: 'Spring', title: 'Bottle', revision: 4, fidelity: 'editable', phase: 'blocked', message: 'Blocked' };

describe('ProjectVersionSaveNotice retry focus', () => {
  it('keeps focus on the notice when Try Again swaps the view to checking', () => {
    const onRetry = vi.fn();
    function Harness() {
      const [view, setView] = useState<ProjectVersionSaveView>(blocked);
      return <ProjectVersionSaveNotice view={view} resultRef={createRef<HTMLElement>()} onDismiss={vi.fn()} onViewVersions={vi.fn()}
        onRetry={v => { onRetry(v); setView({ ...v, phase: 'assessing', message: 'Checking…' }); }} />;
    }
    render(<Harness />);
    const retry = screen.getByRole('button', { name: COPY.retry });
    retry.focus();
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: COPY.retry })).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText(COPY.title));
  });
});
