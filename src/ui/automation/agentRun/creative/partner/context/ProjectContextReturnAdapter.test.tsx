// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import { createProjectContextController, type ProjectContextController } from './projectContextController';
import { ProjectContextReturnAdapter, ProjectContextReturnMount } from './ProjectContextReturnAdapter';
import { useProjectContextHandoffStore } from '@/lib/shell/projectContextHandoff';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { useEditorStore } from '@/state/editorStore';
import { CONTEXT_COPY as COPY } from './contextCopy';

let owner: ProjectContextController;
const initialAsk = useAgentWorkspaceStore.getState();
const initialEditor = useEditorStore.getState();
const install = vi.fn(() => true);
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory()); install.mockClear();
  useProjectContextHandoffStore.setState({ pending: null, assignmentOccupied: false });
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  useAgentWorkspaceStore.setState({ liveRunGuard: false });
  await saveProject({ id: 'project', name: 'Evening Portraits', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
  owner = createProjectContextController({ projectId: 'project', assignmentId: null, installContext: install, invalidateContext: vi.fn() });
  await owner.refresh();
  await owner.save({ version: 'project-context-payload-v1', kind: 'unresolved-choice', scope: 'project', text: 'Keep the sky?', reference: null, status: 'unresolved' });
  owner.dispose();
  owner = createProjectContextController({ projectId: 'project', assignmentId: null, installContext: install, invalidateContext: vi.fn() });
  await owner.refresh();
});
afterEach(() => {
  cleanup(); owner.dispose(); vi.unstubAllGlobals();
  useAgentWorkspaceStore.setState(initialAsk);
  useEditorStore.setState(initialEditor);
});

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

it('Project Detail reads stored context inertly and opens Ask with identities only after Preview', async () => {
  const navigate = vi.fn();
  useEditorStore.setState({ hubOpen: true, document: null });
  render(<ProjectContextReturnMount project={{ id: 'project', name: 'Evening Portraits' }} onNavigateToAsk={navigate} />);
  await screen.findByText(/Keep the sky\?/);
  expect(useProjectContextHandoffStore.getState().pending).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.preview }));
  expect(navigate).not.toHaveBeenCalled();
  expect(useEditorStore.getState()).toMatchObject({ hubOpen: true, document: null });
  expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, hubAskProjectId: 'project' });
  expect(useProjectContextHandoffStore.getState().pending).toMatchObject({ recipient: 'creative-partner-ask-v1', projectId: 'project', mode: 'preview', records: [{ revision: 1 }] });
  expect(install).not.toHaveBeenCalled();
});

it('returns to the active project Ask seat without leaving the grid', async () => {
  useProjectContextHandoffStore.setState({ assignmentOccupied: true });
  useAgentWorkspaceStore.getState().openHubProjectAsk('project');
  const focusRequest = useAgentWorkspaceStore.getState().focusRequest;
  const navigate = vi.fn();
  render(<ProjectContextReturnMount project={{ id: 'project', name: 'Evening Portraits' }} onNavigateToAsk={navigate} />);
  await screen.findByText(/Keep the sky\?/);
  fireEvent.click(screen.getByRole('button', { name: COPY.returnActive }));
  expect(navigate).not.toHaveBeenCalled();
  expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, hubAskProjectId: 'project', focusRequest: focusRequest + 1 });
});

it('Project Detail queues while Ask has an active assignment and never opens or replaces it', async () => {
  useProjectContextHandoffStore.setState({ assignmentOccupied: true });
  const navigate = vi.fn();
  render(<ProjectContextReturnMount project={{ id: 'project', name: 'Evening Portraits' }} onNavigateToAsk={navigate} />);
  await screen.findByText(/Keep the sky\?/);
  expect(screen.queryByRole('button', { name: COPY.preview })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.queue }));
  expect(navigate).not.toHaveBeenCalled();
  expect(screen.getByText(COPY.handoffQueued)).not.toBeNull();
  expect(useProjectContextHandoffStore.getState().pending?.projectId).toBe('project');
});

it('keeps saved context inspectable while Agent-disabled configuration prevents every Ask handoff', async () => {
  const navigate = vi.fn();
  render(<ProjectContextReturnMount project={{ id: 'project', name: 'Evening Portraits' }} onNavigateToAsk={navigate} askAvailable={false} />);
  await screen.findByText(/Keep the sky\?/);
  expect(screen.getByText(COPY.askUnavailable)).not.toBeNull();
  for (const name of [COPY.preview, COPY.fresh, COPY.editBrief]) {
    const button = screen.getByRole('button', { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(true); fireEvent.click(button);
  }
  expect(navigate).not.toHaveBeenCalled();
  expect(useProjectContextHandoffStore.getState().pending).toBeNull();
});

it('states the forgotten context honestly on the return card instead of an ambiguous empty list', async () => {
  expect(await owner.forgetProjectContext()).toBe(true);
  render(<ProjectContextReturnAdapter controller={owner} activeAssignment={false} onPreview={vi.fn()} onEditContext={vi.fn()}
    onStartFresh={vi.fn()} onReturnToActive={vi.fn()} />);
  expect(screen.queryByText(/Keep the sky\?/)).toBeNull();
  expect(screen.getByText(COPY.forgottenState)).not.toBeNull();
  // The project objective is a human-authored brief and survives Forget.
  expect(screen.getByText('Natural light')).not.toBeNull();
});

it('shows the forgotten state in Project Detail’s own return mount after reload', async () => {
  expect(await owner.forgetProjectContext()).toBe(true);
  render(<ProjectContextReturnMount project={{ id: 'project', name: 'Evening Portraits' }} onNavigateToAsk={vi.fn()} askAvailable />);
  expect(await screen.findByText(COPY.forgottenState)).not.toBeNull();
  expect(screen.queryByText(/Keep the sky\?/)).toBeNull();
});
