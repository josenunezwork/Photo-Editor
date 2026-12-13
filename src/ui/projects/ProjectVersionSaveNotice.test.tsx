// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectVersionSaveNotice } from './ProjectVersionSaveNotice';
import { PROJECT_VERSION_SAVE_COPY } from './projectVersionSaveCopy';
import type { ProjectVersionSaveView } from './useProjectVersionSaveWorkflow';

afterEach(cleanup);

function view(fidelity: 'editable' | 'flattened'): ProjectVersionSaveView {
  return { projectId: 'p', refId: 'r', projectName: 'Spring', title: 'Bottle', revision: 4, fidelity, phase: 'saved', message: PROJECT_VERSION_SAVE_COPY.saved(3) };
}
function show(v: ProjectVersionSaveView) {
  return render(<ProjectVersionSaveNotice view={v} resultRef={createRef<HTMLElement>()} onDismiss={vi.fn()} onViewVersions={vi.fn()} />);
}

describe('ProjectVersionSaveNotice', () => {
  it('shows the photo and project without revision or fidelity words for an editable save', () => {
    const { container } = show(view('editable'));
    expect(screen.getByText('“Bottle” in “Spring”')).toBeTruthy();
    expect(container.textContent).not.toMatch(/revision|editable/i);
    expect(screen.getByText('Version saved. 3 earlier versions kept.')).toBeTruthy();
  });

  it('says flattened only when the saved version is flattened', () => {
    show(view('flattened'));
    expect(screen.getByText('“Bottle” in “Spring” · flattened')).toBeTruthy();
  });
});
