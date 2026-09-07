// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import { createProjectContextController, type ProjectContextController } from './projectContextController';
import { ProjectContextReturnAdapter } from './ProjectContextReturnAdapter';
import { CONTEXT_COPY as COPY } from './contextCopy';

let owner: ProjectContextController;
const install = vi.fn(() => true);
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory()); install.mockClear();
  await saveProject({ id: 'project', name: 'Evening Portraits', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
  owner = createProjectContextController({ projectId: 'project', assignmentId: null, installContext: install, invalidateContext: vi.fn() });
  await owner.refresh();
  await owner.save({ version: 'project-context-payload-v1', kind: 'unresolved-choice', scope: 'project', text: 'Keep the sky?', reference: null, status: 'unresolved' });
  owner.dispose();
  owner = createProjectContextController({ projectId: 'project', assignmentId: null, installContext: install, invalidateContext: vi.fn() });
  await owner.refresh();
});
afterEach(() => { cleanup(); owner.dispose(); vi.unstubAllGlobals(); });

it('reopens saved choices inertly then admits fresh context on the explicit preview action', async () => {
  const preview = vi.fn();
  render(<ProjectContextReturnAdapter controller={owner} activeAssignment={false} onPreview={preview} onEditContext={vi.fn()}
    onStartFresh={vi.fn()} onReturnToActive={vi.fn()} />);
  expect(screen.getByText(/Keep the sky\?/)).not.toBeNull();
  expect(install).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.preview }));
  await waitFor(() => expect(preview).toHaveBeenCalledOnce());
  expect(install).toHaveBeenCalledOnce();
  expect(preview).toHaveBeenCalledWith(owner.getSnapshot().includedManifest);
});

it('queues only the named project without replacing another assignment or installing its context', () => {
  const queue = vi.fn();
  render(<ProjectContextReturnAdapter controller={owner} activeAssignment onPreview={vi.fn()} onEditContext={vi.fn()}
    onStartFresh={vi.fn()} onReturnToActive={vi.fn()} onQueueProject={queue} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.queue }));
  expect(queue).toHaveBeenCalledExactlyOnceWith('project');
  expect(install).not.toHaveBeenCalled();
});
