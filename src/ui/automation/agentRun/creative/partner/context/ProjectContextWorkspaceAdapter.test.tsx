// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { StrictMode } from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { sha256Blob } from '@/lib/automation/core/digest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { loadCreativeExamplesV1 } from '@/lib/library/creativeExampleDb';
import { loadProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { useLibraryStore } from '@/state/libraryStore';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createProjectContextController, type ProjectContextController } from './projectContextController';
import { ProjectContextWorkspaceAdapter, ProjectContextWorkspaceMount } from './ProjectContextWorkspaceAdapter';
import { CONTEXT_COPY as COPY } from './contextCopy';
import { useProjectContextController } from './useProjectContextController';

const owners: ProjectContextController[] = [];
let example: CreativeProjectExampleV1;
beforeEach(async () => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2, height: 2, close: vi.fn() }));
  vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:preview'); static revokeObjectURL = vi.fn(); });
  const project = { id: 'project', name: 'Evening Portraits', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } };
  await saveProject(project); useLibraryStore.setState({ projects: [project] });
  example = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: 'assignment',
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 },
    previewDigest: await sha256Blob(pngFixture()), createdAt: 1 };
});
afterEach(async () => { cleanup(); for (const owner of owners.splice(0)) owner.dispose(); await Promise.resolve(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function setup() {
  const install = vi.fn(() => true), capture = vi.fn(async () => ({ example, preview: pngFixture(), isCurrent: () => true }));
  const owner = createProjectContextController({ projectId: 'project', assignmentId: 'assignment', installContext: install, invalidateContext: vi.fn(), captureDirection: capture });
  owners.push(owner); await owner.refresh();
  render(<ProjectContextWorkspaceAdapter controller={owner} consumedManifest={null} canCaptureDirection onReturnToConversation={vi.fn()} />);
  return { owner, install, capture };
}

describe('mounted context adapter with real persistence', () => {
  it('requires explicit project selection before mounting stored context or capturing a direction', async () => {
    const install = vi.fn(() => true), capture = vi.fn(async (_projectId: string) => ({ example, preview: pngFixture(), isCurrent: () => true }));
    render(<ProjectContextWorkspaceMount assignmentId="assignment" installContext={install} invalidateContext={vi.fn()}
      captureDirection={capture} canCaptureDirection consumedManifest={null} onReturnToConversation={vi.fn()} />);
    expect(screen.getByText(COPY.noProject)).not.toBeNull();
    expect(screen.queryByRole('button', { name: COPY.saveDirectionOpen })).toBeNull();
    expect(install).not.toHaveBeenCalled(); expect(capture).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox', { name: COPY.projectSelection }), { target: { value: 'project' } });
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.saveDirectionOpen }) as HTMLButtonElement).disabled).toBe(false));
    expect(install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveDirectionOpen }));
    await screen.findByRole('textbox', { name: COPY.directionName });
    expect(capture).toHaveBeenCalledExactlyOnceWith('project');
  });

  it('presents the explicitly claimed project handoff, then rereads its exact reviewed selection on Include', async () => {
    const inventory = await loadProjectContextV1('project');
    if (inventory.code !== 'ready') throw new Error('Missing inventory');
    const install = vi.fn(() => true);
    render(<ProjectContextWorkspaceMount assignmentId="assignment" installContext={install} invalidateContext={vi.fn()}
      canCaptureDirection={false} consumedManifest={null} onReturnToConversation={vi.fn()}
      handoff={{ recipient: 'creative-partner-ask-v1', id: 'handoff', mode: 'preview', projectId: 'project', projectRevision: inventory.projectRevision,
        records: [], briefRevision: inventory.brief?.updatedAt ?? null }} />);
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.includeReviewed }) as HTMLButtonElement).disabled).toBe(false));
    expect(install).not.toHaveBeenCalled();
    expect((screen.getByRole('combobox', { name: COPY.projectSelection }) as HTMLSelectElement).value).toBe('project');
    fireEvent.click(screen.getByRole('button', { name: COPY.includeReviewed }));
    await waitFor(() => expect(install).toHaveBeenCalledOnce());
  });

  it('keeps the real hook usable after StrictMode reconnect and revokes on unmount', async () => {
    const invalidate = vi.fn();
    const install = vi.fn(() => true);
    function Mounted() {
      const { controller } = useProjectContextController({ projectId: 'project', assignmentId: 'assignment',
        installContext: install, invalidateContext: invalidate });
      return <ProjectContextWorkspaceAdapter controller={controller} consumedManifest={null} canCaptureDirection={false} onReturnToConversation={vi.fn()} />;
    }
    const view = render(<StrictMode><Mounted /></StrictMode>);
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.saveNote }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.saveNote }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.note }), { target: { value: 'Review the evening sky' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await screen.findByRole('article');
    fireEvent.click(screen.getByRole('button', { name: COPY.include }));
    await waitFor(() => expect(install).toHaveBeenCalledOnce());
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.delete }) as HTMLButtonElement).disabled).toBe(false));
    view.unmount();
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it('invalidates the previous assignment owner rather than its replacement on a session change', async () => {
    const original = vi.fn(), replacement = vi.fn();
    function Mounted({ assignmentId }: { assignmentId: string }) {
      const { controller } = useProjectContextController({ projectId: 'project', assignmentId,
        installContext: () => true, invalidateContext: assignmentId === 'original' ? original : replacement });
      return <ProjectContextWorkspaceAdapter controller={controller} consumedManifest={null} canCaptureDirection={false} onReturnToConversation={vi.fn()} />;
    }
    const view = render(<Mounted assignmentId="original" />);
    const include = await screen.findByRole('checkbox', { name: COPY.includeBrief });
    fireEvent.click(include);
    await waitFor(() => expect((screen.getByRole('checkbox', { name: COPY.includeBrief }) as HTMLInputElement).checked).toBe(true));
    view.rerender(<Mounted assignmentId="replacement" />);
    expect(original).toHaveBeenCalledOnce();
    expect(replacement).not.toHaveBeenCalled();
    await waitFor(() => expect((screen.getByRole('checkbox', { name: COPY.includeBrief }) as HTMLInputElement).checked).toBe(false));
  });

  it('clicks Save Direction, reviews the name, saves atomically, includes explicitly and deletes only the record', async () => {
    const input = await setup();
    expect(input.capture).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveDirectionOpen }));
    const field = await screen.findByRole('textbox', { name: COPY.directionName });
    fireEvent.change(field, { target: { value: 'Soft amber' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await screen.findByRole('article', { name: COPY.record('Soft amber') });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [{ example }] });
    expect(input.install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.include }));
    await waitFor(() => expect(input.install).toHaveBeenCalledOnce());
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.delete }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.delete }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [{ example }] });
  });

  it('edits the canonical project brief through its real existing store-backed editor', async () => {
    const input = await setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.editBrief }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Project brief objective' }), { target: { value: 'Keep a quiet evening mood' } });
    await waitFor(async () => expect(await loadProjectStrict('project')).toMatchObject({ brief: { objective: 'Keep a quiet evening mood' } }), { timeout: 2500 });
    fireEvent.click(screen.getByRole('button', { name: COPY.closeBrief }));
    await waitFor(() => expect(input.owner.getSnapshot().inventory).toMatchObject({ code: 'ready', brief: { objective: 'Keep a quiet evening mood' } }));
  });

  it('saves a reviewed unresolved note and reopens it without teaching from Keep', async () => {
    const input = await setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveNote }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.note }), { target: { value: 'Decide whether the sky should stay cool' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(input.owner.getSnapshot().inventory).toMatchObject({ code: 'ready', records: [{ payload: { kind: 'unresolved-choice' } }] }));
    await act(async () => { await input.owner.refresh(); });
    expect(screen.getByText('Decide whether the sky should stay cool')).not.toBeNull();
    expect(input.install).not.toHaveBeenCalled();
  });
});
