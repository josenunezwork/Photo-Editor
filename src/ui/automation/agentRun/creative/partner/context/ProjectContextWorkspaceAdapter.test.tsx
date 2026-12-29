// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { StrictMode, type ComponentProps } from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { sha256Blob } from '@/lib/automation/core/digest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { loadCreativeExamplesV1, saveCreativeExampleV1 } from '@/lib/library/creativeExampleDb';
import { deleteProjectContextRecordV1, loadProjectContextV1, saveProjectContextRecordV1 } from '@/lib/library/creativeContinuityDb';
import { useLibraryStore } from '@/state/libraryStore';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { createProjectContextController, type ProjectContextController } from './projectContextController';
import { ProjectContextWorkspaceAdapter, ProjectContextWorkspaceMount } from './ProjectContextWorkspaceAdapter';
import { CONTEXT_SELECTION_COPY as SELECTION_COPY } from './contextSelectionCopy';
import { SAVED_CONTEXT_WORDS_COPY as WORDS_COPY } from './savedContextWordsCopy';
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
async function setup(presentation: Partial<ComponentProps<typeof ProjectContextWorkspaceAdapter>> = {}) {
  const install = vi.fn(() => true), invalidate = vi.fn(), capture = vi.fn(async () => ({ example, preview: pngFixture(), isCurrent: () => true }));
  const owner = createProjectContextController({ projectId: 'project', assignmentId: 'assignment', installContext: install, invalidateContext: invalidate, captureDirection: capture });
  owners.push(owner); await owner.refresh();
  render(<ProjectContextWorkspaceAdapter controller={owner} consumedManifest={null} canCaptureDirection onReturnToConversation={vi.fn()} {...presentation} />);
  return { owner, install, invalidate, capture };
}

describe('mounted context adapter with real persistence', () => {
  it('retains an unsaved project note across project selection without writing or including it', async () => {
    const other = { id: 'other', name: 'Daylight Portraits', createdAt: 2, updatedAt: 2, documents: [],
      brief: { objective: 'Soft light', keep: [], avoid: [], successChecks: [], updatedAt: 2 } };
    await saveProject(other); useLibraryStore.setState({ projects: [...useLibraryStore.getState().projects, other] });
    const install = vi.fn();
    render(<ProjectContextWorkspaceMount assignmentId="assignment" admission={{ begin: () => null }} recovery={{ getView: (() => { const view = Object.freeze({ retirement: null, busy: false, failure: null, notice: null }); return () => view; })(),
        subscribe: () => () => undefined, startFresh: async () => false }}
      installContext={install} invalidateContext={vi.fn()}
      canCaptureDirection={false} consumedManifest={null} onReturnToConversation={vi.fn()} />);
    const selector = screen.getByRole('combobox', { name: COPY.projectSelection });
    chooseSelectOption(selector, 'Evening Portraits');
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.saveNote }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.saveNote }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.note }), { target: { value: 'Keep the window light natural' } });
    chooseSelectOption(selector, 'Daylight Portraits');
    await waitFor(() => expect(screen.getByText('Soft light')).toBeTruthy());
    chooseSelectOption(selector, 'Evening Portraits');
    expect((await screen.findByRole('textbox', { name: COPY.note }) as HTMLInputElement).value).toBe('Keep the window light natural');
    expect(install).not.toHaveBeenCalled();
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
  });

  it('restores the inspected record and its unsaved project-instruction draft after returning to a project', async () => {
    const other = { id: 'other', name: 'Daylight Portraits', createdAt: 2, updatedAt: 2, documents: [],
      brief: { objective: 'Soft light', keep: [], avoid: [], successChecks: [], updatedAt: 2 } };
    await saveProject(other); useLibraryStore.setState({ projects: [...useLibraryStore.getState().projects, other] });
    render(<ProjectContextWorkspaceMount assignmentId="assignment" admission={{ begin: () => null }} recovery={{ getView: (() => { const view = Object.freeze({ retirement: null, busy: false, failure: null, notice: null }); return () => view; })(),
        subscribe: () => () => undefined, startFresh: async () => false }}
      installContext={vi.fn()} invalidateContext={vi.fn()}
      canCaptureDirection={false} consumedManifest={null} onReturnToConversation={vi.fn()} />);
    const selector = screen.getByRole('combobox', { name: COPY.projectSelection });
    chooseSelectOption(selector, 'Evening Portraits');
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.saveNote }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.saveNote }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.note }), { target: { value: 'Avoid orange window light' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    const record = await screen.findByRole('article');
    fireEvent.click(within(record).getByRole('button', { name: COPY.inspect }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.useAsInstruction }));
    await screen.findByTestId('project-instruction-diff');
    chooseSelectOption(selector, 'Daylight Portraits');
    chooseSelectOption(selector, 'Evening Portraits');
    expect(await screen.findByTestId('project-instruction-diff')).toBeTruthy();
    expect(screen.getByText('Avoid orange window light')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.closeInspection }));
    chooseSelectOption(selector, 'Daylight Portraits');
    chooseSelectOption(selector, 'Evening Portraits');
    await waitFor(() => expect(screen.queryByRole('button', { name: COPY.closeInspection })).toBeNull());
  });

  it('restores an inspected direction rename draft after returning to its project', async () => {
    const other = { id: 'other', name: 'Daylight Portraits', createdAt: 2, updatedAt: 2, documents: [],
      brief: { objective: 'Soft light', keep: [], avoid: [], successChecks: [], updatedAt: 2 } };
    await saveProject(other); useLibraryStore.setState({ projects: [...useLibraryStore.getState().projects, other] });
    render(<ProjectContextWorkspaceMount assignmentId="assignment" admission={{ begin: () => null }} recovery={{ getView: (() => { const view = Object.freeze({ retirement: null, busy: false, failure: null, notice: null }); return () => view; })(),
        subscribe: () => () => undefined, startFresh: async () => false }}
      installContext={vi.fn()} invalidateContext={vi.fn()}
      captureDirection={async () => ({ example, preview: pngFixture(), isCurrent: () => true })} canCaptureDirection consumedManifest={null} onReturnToConversation={vi.fn()} />);
    const selector = screen.getByRole('combobox', { name: COPY.projectSelection });
    chooseSelectOption(selector, 'Evening Portraits');
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.saveDirectionOpen }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.saveDirectionOpen }));
    fireEvent.change(await screen.findByRole('textbox', { name: COPY.directionName }), { target: { value: 'Soft amber' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    const record = await screen.findByRole('article', { name: COPY.record('Soft amber') });
    fireEvent.click(within(record).getByRole('button', { name: new RegExp(`^${COPY.inspect} Soft amber$`) }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.renameDirection }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.directionName }), { target: { value: 'Late amber' } });
    chooseSelectOption(selector, 'Daylight Portraits');
    chooseSelectOption(selector, 'Evening Portraits');
    expect((await screen.findByRole('textbox', { name: COPY.directionName }) as HTMLInputElement).value).toBe('Late amber');
  });

  it('requires explicit project selection before mounting stored context or capturing a direction', async () => {
    const install = vi.fn(() => true), capture = vi.fn(async (_projectId: string) => ({ example, preview: pngFixture(), isCurrent: () => true }));
    render(<ProjectContextWorkspaceMount assignmentId="assignment" admission={{ begin: () => null }} recovery={{ getView: (() => { const view = Object.freeze({ retirement: null, busy: false, failure: null, notice: null }); return () => view; })(),
        subscribe: () => () => undefined, startFresh: async () => false }}
      installContext={install} invalidateContext={vi.fn()}
      captureDirection={capture} canCaptureDirection consumedManifest={null} onReturnToConversation={vi.fn()} />);
    expect(screen.getByText(COPY.noProject)).not.toBeNull();
    expect(screen.queryByRole('button', { name: COPY.saveDirectionOpen })).toBeNull();
    expect(install).not.toHaveBeenCalled(); expect(capture).not.toHaveBeenCalled();
    chooseSelectOption(screen.getByRole('combobox', { name: COPY.projectSelection }), 'Evening Portraits');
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
    render(<ProjectContextWorkspaceMount assignmentId="assignment" admission={{ begin: () => {
      let current = true;
      return { port: { installContext: install, invalidateContext: vi.fn() }, isCurrent: () => current,
        release: completion => { const accepted = current && completion !== null; current = false; return accepted; } };
    } }} recovery={{ getView: (() => { const view = Object.freeze({ retirement: null, busy: false, failure: null, notice: null }); return () => view; })(),
        subscribe: () => () => undefined, startFresh: async () => false }} installContext={install} invalidateContext={vi.fn()}
      canCaptureDirection={false} consumedManifest={null} onReturnToConversation={vi.fn()}
      handoff={{ recipient: 'creative-partner-ask-v1', id: 'handoff', mode: 'preview', projectId: 'project', projectRevision: inventory.projectRevision,
        records: [], briefRevision: inventory.brief?.updatedAt ?? null }} />);
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.includeReviewed }).getAttribute('aria-disabled')).toBe('false'));
    expect(install).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: COPY.projectSelection }).textContent).toContain('Evening Portraits');
    fireEvent.click(screen.getByRole('button', { name: COPY.includeReviewed }));
    await waitFor(() => expect(install).toHaveBeenCalledOnce());
  });

  it('selects and reads a stored project whose id matches the chooser sentinel, and exposes the combobox trigger to open questions', async () => {
    const legacy = { id: '__choose__', name: 'Legacy Sentinel Project', createdAt: 3, updatedAt: 3, documents: [],
      brief: { objective: 'Legacy studio light', keep: [], avoid: [], successChecks: [], updatedAt: 3 } };
    await saveProject(legacy);
    useLibraryStore.setState({ projects: [...useLibraryStore.getState().projects, legacy] });
    let chooserTarget: HTMLElement | null = null;
    render(<ProjectContextWorkspaceMount assignmentId="assignment" admission={{ begin: () => null }} recovery={{ getView: (() => { const view = Object.freeze({ retirement: null, busy: false, failure: null, notice: null }); return () => view; })(),
        subscribe: () => () => undefined, startFresh: async () => false }}
      installContext={vi.fn()} invalidateContext={vi.fn()}
      onOpenQuestions={bridge => {
        const result = bridge.open(null);
        if (result.code === 'opened') chooserTarget = result.getTarget();
        return () => undefined;
      }}
      canCaptureDirection={false} consumedManifest={null} onReturnToConversation={vi.fn()} />);
    const selector = screen.getByRole('combobox', { name: COPY.projectSelection });
    expect(chooserTarget).toBe(selector);
    expect(screen.queryByTestId('project-context-workspace-adapter')).toBeNull();
    chooseSelectOption(selector, 'Legacy Sentinel Project');
    expect(await screen.findByTestId('project-context-workspace-adapter')).toBeTruthy();
    expect(selector.textContent).toContain('Legacy Sentinel Project');
    chooseSelectOption(selector, COPY.chooseProject);
    await waitFor(() => expect(screen.queryByTestId('project-context-workspace-adapter')).toBeNull());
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

  it('withdraws a mounted inclusion when another tab deletes the record, and stops listening on unmount', async () => {
    const invalidate = vi.fn();
    function Mounted() {
      const { controller } = useProjectContextController({ projectId: 'project', assignmentId: 'assignment',
        installContext: () => true, invalidateContext: invalidate });
      return <ProjectContextWorkspaceAdapter controller={controller} consumedManifest={null} canCaptureDirection={false} onReturnToConversation={vi.fn()} />;
    }
    const view = render(<Mounted />);
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.saveNote }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: COPY.saveNote }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.note }), { target: { value: 'Review the evening sky' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await screen.findByRole('article');
    fireEvent.click(screen.getByRole('button', { name: COPY.include }));
    await waitFor(() => expect(screen.getByText(COPY.included)).not.toBeNull());
    invalidate.mockClear();
    const inventory = await loadProjectContextV1('project');
    if (inventory.code !== 'ready') throw new Error('Missing inventory');
    const record = inventory.records[0]!;
    // Another tab's write, through the same real storage API this mount never called.
    await act(async () => {
      await deleteProjectContextRecordV1({ projectId: 'project', id: record.id,
        expectedProjectRevision: inventory.projectRevision, expectedRevision: record.revision });
      await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
    });
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(screen.getByText(COPY.storageFailure.stale)).not.toBeNull();
    view.unmount();
    invalidate.mockClear();
    // The unmounted owner is no longer a listener: a later write reaches nobody.
    await saveProjectContextRecordV1({ projectId: 'project', assignmentId: null, id: 'afterwards',
      expectedProjectRevision: (await loadProjectContextV1('project') as { projectRevision: number }).projectRevision,
      expectedRevision: null, payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto',
        origin: 'written', text: 'No orange skin', reference: null } });
    expect(invalidate).not.toHaveBeenCalled();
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
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.include} Soft amber$`) }));
    await waitFor(() => expect(input.install).toHaveBeenCalledOnce());
    expect(screen.getByText(COPY.notConsumed)).not.toBeNull();
    // This direction created its own preview, so the card says the preview goes with it.
    expect(screen.getByText(COPY.deleteOwnedDirectionMeaning)).not.toBeNull();
    expect(screen.queryByText(COPY.deleteDirectionMeaning)).toBeNull();
    await waitFor(() => expect((screen.getByRole('button', { name: new RegExp(`^${COPY.deleteSavedDirection} Soft amber$`) }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.deleteSavedDirection} Soft amber$`) }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [] });
    expect(screen.getByText(COPY.deletedPreview.deleted)).not.toBeNull();
  });

  it('releases an orphaned rename draft after its inspected record is deleted', async () => {
    const input = await setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveDirectionOpen }));
    fireEvent.change(await screen.findByRole('textbox', { name: COPY.directionName }), { target: { value: 'Soft amber' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    const record = await screen.findByRole('article', { name: COPY.record('Soft amber') });
    fireEvent.click(within(record).getByRole('button', { name: new RegExp(`^${COPY.inspect} Soft amber$`) }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.renameDirection }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.directionName }), { target: { value: 'Late amber' } });
    const dependency = Object.values(input.owner.getSnapshot().dependencies)[0];
    if (!dependency) throw new Error('Missing saved direction dependency');
    await act(async () => { await input.owner.delete(dependency); });
    await waitFor(() => expect(screen.queryByRole('form', { name: COPY.renameDirection })).toBeNull());
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.saveDirectionOpen }) as HTMLButtonElement).disabled).toBe(false));
    expect(input.install).not.toHaveBeenCalled();
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
  });

  it('keeps a shared preview and says so when an independent Save Example claimed it', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveDirectionOpen }));
    const field = await screen.findByRole('textbox', { name: COPY.directionName });
    fireEvent.change(field, { target: { value: 'Soft amber' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await screen.findByRole('article', { name: COPY.record('Soft amber') });
    // An explicit standalone Save Example is an independent claim on the same pixels.
    expect(await saveCreativeExampleV1(example, pngFixture())).toMatchObject({ code: 'unchanged' });
    fireEvent.click(screen.getByRole('button', { name: COPY.refresh }));
    await waitFor(() => expect(screen.getByText(COPY.deleteDirectionMeaning)).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.deleteSavedDirection} Soft amber$`) }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(screen.getByText(COPY.deletedPreview['retained-shared'])).not.toBeNull();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [{ example }] });
  });

  it('edits the canonical project brief through its real existing store-backed editor', async () => {
    const input = await setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.editBrief }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Instructions for Ask goal' }), { target: { value: 'Keep a quiet evening mood' } });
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

  it('renames a saved direction without changing its preview, provenance or example count', async () => {
    const input = await setup();
    await act(async () => { await input.owner.prepareDirection(); input.owner.setDirectionName('Soft amber'); await input.owner.saveDirection(input.owner.getSnapshot().direction!); });
    const before = await loadCreativeExamplesV1('project');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.inspect} Soft amber$`) }));
    fireEvent.click(screen.getByRole('button', { name: COPY.renameDirection }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.directionName }), { target: { value: 'Quiet amber' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await screen.findByRole('article', { name: COPY.record('Quiet amber') });
    const after = await loadCreativeExamplesV1('project');
    if (before.code !== 'ready' || after.code !== 'ready') throw new Error('Missing examples');
    expect(after.examples).toEqual(before.examples);
    expect(after.totals.totalImageBytes).toBe(before.totals.totalImageBytes);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ revision: 2, payload: { name: 'Quiet amber', reference: { exampleId: example.id } } }] });
  });

  it('defaults a written veto to This Edit and saves only after the explicit Project scope action', async () => {
    const useForEdit = vi.fn(() => true);
    await setup({ onUseWrittenIntentionForEdit: useForEdit });
    fireEvent.click(screen.getByRole('button', { name: COPY.writeVeto }));
    expect((screen.getByRole('radio', { name: COPY.thisEdit }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: COPY.writtenIntention }), { target: { value: 'No orange skin' } });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
    fireEvent.click(screen.getByRole('radio', { name: COPY.thisProject }));
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await screen.findByRole('article', { name: COPY.record(COPY.kind.veto) });
    expect(useForEdit).not.toHaveBeenCalled();
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ payload: { kind: 'veto', origin: 'written', text: 'No orange skin' }, disposition: 'unresolved' }] });
  });

  it('uses a written intention in the current edit only through the actual host callback without saving', async () => {
    const useForEdit = vi.fn(() => true);
    await setup({ onUseWrittenIntentionForEdit: useForEdit });
    fireEvent.click(screen.getByRole('button', { name: COPY.writeVeto }));
    fireEvent.change(screen.getByRole('textbox', { name: COPY.writtenIntention }), { target: { value: 'Keep natural skin' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.useForEdit }));
    expect(useForEdit).toHaveBeenCalledExactlyOnceWith('Keep natural skin');
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
  });

  it('clears a refused written intention message when text or scope changes, and reports a new refusal', async () => {
    const useForEdit = vi.fn(() => false);
    await setup({ onUseWrittenIntentionForEdit: useForEdit });
    fireEvent.click(screen.getByRole('button', { name: COPY.writeVeto }));
    const text = screen.getByRole('textbox', { name: COPY.writtenIntention }) as HTMLTextAreaElement;
    fireEvent.change(text, { target: { value: 'Keep skin natural' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.useForEdit }));
    expect(screen.getByText(COPY.stale)).toBeTruthy();

    fireEvent.change(text, { target: { value: 'Keep skin natural and bright' } });
    expect(screen.queryByText(COPY.stale)).toBeNull();
    expect(text.value).toBe('Keep skin natural and bright');
    fireEvent.click(screen.getByRole('button', { name: COPY.useForEdit }));
    expect(screen.getByText(COPY.stale)).toBeTruthy();
    expect(useForEdit).toHaveBeenLastCalledWith('Keep skin natural and bright');

    fireEvent.click(screen.getByRole('radio', { name: COPY.thisProject }));
    expect(screen.queryByText(COPY.stale)).toBeNull();
    expect(text.value).toBe('Keep skin natural and bright');
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
  });

  it('cannot save a compared choice without actual stored comparison provenance', async () => {
    const input = await setup();
    await act(async () => { await input.owner.prepareDirection(); input.owner.setDirectionName('Soft amber'); await input.owner.saveDirection(input.owner.getSnapshot().direction!); });
    let saved: boolean | undefined;
    await act(async () => { saved = await input.owner.save({ version: 'project-context-payload-v1', scope: 'project', kind: 'preference', origin: 'compared',
      property: 'temperature', reference: { exampleId: example.id, previewDigest: example.previewDigest }, eventId: 'missing-event', settlementId: 'missing-settlement', sourceDigest: example.sourceDigest }); });
    expect(saved).toBe(false);
    await screen.findByText(COPY.storageFailure['provenance-unavailable']);
    const inventory = await loadProjectContextV1('project');
    expect(inventory).toMatchObject({ code: 'ready', records: [{ payload: { kind: 'direction' } }] });
    if (inventory.code !== 'ready') throw new Error('Missing inventory');
    expect(inventory.records).toHaveLength(1);
  });
});

describe('CP13 project Forget and live preference leaf actions', () => {
  async function saveNote(text: string) {
    fireEvent.click(screen.getByRole('button', { name: COPY.saveNote }));
    fireEvent.change(await screen.findByRole('textbox', { name: COPY.note }), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    return screen.findByRole('article', { name: COPY.record(COPY.kind['unresolved-choice']) });
  }
  async function saveWrittenVeto(text: string) {
    fireEvent.click(screen.getByRole('button', { name: COPY.writeVeto }));
    fireEvent.change(await screen.findByRole('textbox', { name: COPY.writtenIntention }), { target: { value: text } });
    fireEvent.click(screen.getByRole('radio', { name: COPY.thisProject }));
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    return screen.findByRole('article', { name: COPY.record(COPY.kind.veto) });
  }
  const openForget = () => fireEvent.click(screen.getByText(COPY.forgetTitle));

  it('names what survives, requires an explicit confirmation and then forgets only this project', async () => {
    await setup();
    await saveNote('Review the evening sky');
    openForget();
    expect(screen.getByText(COPY.forgetMeaning)).not.toBeNull();
    expect(screen.getByText(COPY.forgetOnlyProject)).not.toBeNull();
    expect(screen.queryByRole('button', { name: COPY.forgetConfirm })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.forgetAction }).className).toBe(BUTTON_DANGER_GHOST);
    fireEvent.click(screen.getByRole('button', { name: COPY.forgetAction }));
    // The first press only asks; nothing has been destroyed yet.
    const confirm = await screen.findByRole('button', { name: COPY.forgetConfirm });
    // Red words for the destructive confirm, and the way out comes first so the destructive press is last.
    expect(confirm.className).toBe(BUTTON_DANGER_GHOST);
    expect(screen.getByRole('button', { name: COPY.forgetCancel }).compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ id: expect.any(String) }] });
    fireEvent.click(screen.getByRole('button', { name: COPY.forgetCancel }));
    expect(screen.queryByRole('button', { name: COPY.forgetConfirm })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.forgetAction }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.forgetConfirm }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(screen.getByText(COPY.forgotten(1, 0, { looks: 0, deletedLooks: 0, photoSets: 0 }))).not.toBeNull();
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [], fence: { revision: 3 } });
    // An empty list after Forget is named, not left ambiguous.
    expect(screen.getByText(COPY.forgottenState)).not.toBeNull();
    expect(screen.queryByText(COPY.empty)).toBeNull();
    // The project itself and its human-authored brief are untouched.
    expect((await loadProjectStrict('project'))?.brief).toMatchObject({ objective: 'Natural light' });
  });

  it('deletes the direction preview it owns when the whole project is forgotten', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveDirectionOpen }));
    fireEvent.change(await screen.findByRole('textbox', { name: COPY.directionName }), { target: { value: 'Soft amber' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await screen.findByRole('article', { name: COPY.record('Soft amber') });
    openForget();
    fireEvent.click(screen.getByRole('button', { name: COPY.forgetAction }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.forgetConfirm }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(screen.getByText(COPY.forgotten(1, 1, { looks: 0, deletedLooks: 0, photoSets: 0 }))).not.toBeNull();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [] });
  });

  it('previews the exact project brief change before saving it through the canonical brief path', async () => {
    await setup();
    await saveWrittenVeto('No orange skin');
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.useAsInstruction }));
    const diff = await screen.findByTestId('project-instruction-diff');
    // A veto proposes the Avoid list, and the exact resulting lines are shown before any save.
    expect((screen.getByRole('radio', { name: COPY.instructionAvoid }) as HTMLInputElement).checked).toBe(true);
    expect(diff.querySelector(`ul[aria-label="${COPY.instructionBefore}"]`)?.textContent).toBe('');
    expect(diff.querySelector(`ul[aria-label="${COPY.instructionAfter}"]`)?.textContent).toContain('No orange skin');
    expect((await loadProjectStrict('project'))?.brief?.avoid).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: COPY.instructionSave }));
    await waitFor(async () => expect((await loadProjectStrict('project'))?.brief?.avoid).toEqual(['No orange skin']));
    expect(await screen.findByText(COPY.instructionSaved)).not.toBeNull();
    // Saving a brief instruction does not remove or duplicate the saved context record.
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ payload: { text: 'No orange skin' } }] });
  });

  it('refuses to duplicate a line that is already a project instruction', async () => {
    await setup();
    await useLibraryStore.getState().setProjectBrief('project', { objective: 'Natural light', keep: [], avoid: ['No orange skin'], successChecks: [] });
    await saveWrittenVeto('No orange skin');
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.useAsInstruction }));
    await screen.findByTestId('project-instruction-diff');
    expect((screen.getByRole('button', { name: COPY.instructionSave }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: COPY.instructionKeep }));
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.instructionSave }) as HTMLButtonElement).disabled).toBe(false));
  });

  it('uses a saved written intention in the current edit through the host callback only', async () => {
    const onUseWrittenIntentionForEdit = vi.fn(() => true);
    await setup({ onUseWrittenIntentionForEdit });
    await saveWrittenVeto('No orange skin');
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.useForThisEdit }));
    expect(onUseWrittenIntentionForEdit).toHaveBeenCalledExactlyOnceWith('No orange skin');
    // Using it live changes no durable record.
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ payload: { text: 'No orange skin' } }] });
  });

  it('says so honestly when the host refuses to use a saved intention live', async () => {
    await setup({ onUseWrittenIntentionForEdit: vi.fn(() => false) });
    await saveWrittenVeto('No orange skin');
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.useForThisEdit }));
    expect(await screen.findByText(COPY.thisEditUnavailable)).not.toBeNull();
  });

  it('marks an explicitly saved unresolved choice resolved', async () => {
    await setup();
    const article = await saveNote('Review the evening sky');
    // The card's own status and the authoritative disposition both read Needs Interpretation.
    expect(screen.getAllByText(COPY.unresolved)).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.markResolved }));
    await waitFor(() => expect(within(article).getByText(COPY.resolved)).not.toBeNull());
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ payload: { status: 'resolved' } }] });
  });
});

describe('reviewed context staging and saved words', () => {
  async function saveQuestion() {
    const inventory = await loadProjectContextV1('project');
    if (inventory.code !== 'ready') throw new Error('Missing inventory');
    const result = await saveProjectContextRecordV1({ projectId: 'project', assignmentId: 'assignment-original', id: 'question',
      expectedProjectRevision: inventory.projectRevision, expectedRevision: null,
      payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'unresolved-choice',
        text: 'Keep the window light natural', status: 'unresolved', reference: null } });
    expect(result.code).toBe('saved');
  }
  function visibleLayout() {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
      return (this.isConnected && !this.closest('[hidden]') ? [new DOMRect(0, 0, 100, 40)] : []) as unknown as DOMRectList;
    });
  }
  it('stages a complete context selection and cancels without installation, invalidation, capture or storage changes', async () => {
    await saveQuestion(); const f = await setup();
    const before = await loadProjectContextV1('project');
    fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.edit }));
    const choice = screen.getByRole('checkbox', { name: `${SELECTION_COPY.proposed} ${COPY.kind['unresolved-choice']}` });
    fireEvent.click(choice); expect((choice as HTMLInputElement).checked).toBe(true);
    expect(f.owner.getSnapshot().includedManifest).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.cancel }));
    expect(f.install).not.toHaveBeenCalled(); expect(f.invalidate).not.toHaveBeenCalled(); expect(f.capture).not.toHaveBeenCalled();
    expect(await loadProjectContextV1('project')).toEqual(before);
  });

  it('applies the exact staged selection once and treats unchanged Apply as a native no-op', async () => {
    await saveQuestion(); const f = await setup();
    fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.edit }));
    fireEvent.click(screen.getByRole('checkbox', { name: `${SELECTION_COPY.proposed} ${COPY.kind['unresolved-choice']}` }));
    const apply = screen.getByRole('button', { name: SELECTION_COPY.apply });
    fireEvent.click(apply); fireEvent.click(apply);
    await screen.findByText(SELECTION_COPY.included);
    expect(f.install).toHaveBeenCalledOnce(); expect(f.capture).not.toHaveBeenCalled();
    expect(f.owner.getSnapshot().includedManifest?.dependencies).toEqual([expect.objectContaining({ id: 'question', kind: 'unresolved-choice', revision: 1 })]);
    const included = f.owner.getSnapshot().includedManifest;
    fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.close }));
    fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.edit }));
    f.invalidate.mockClear(); fireEvent.click(screen.getByRole('button', { name: SELECTION_COPY.apply }));
    expect(screen.getByText(SELECTION_COPY.unchanged)).toBeTruthy(); expect(f.install).toHaveBeenCalledOnce();
    expect(f.invalidate).not.toHaveBeenCalled(); expect(f.owner.getSnapshot().includedManifest).toBe(included);
  });

  it('keeps cancelled and unchanged saved-word proposals inert, then saves one exact native revision with provenance intact', async () => {
    visibleLayout(); await saveQuestion(); const f = await setup();
    const before = await loadProjectContextV1('project');
    if (before.code !== 'ready') throw new Error('Missing inventory');
    fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
    fireEvent.click(screen.getByRole('button', { name: WORDS_COPY.launch }));
    const proposed = await screen.findByRole('textbox', { name: WORDS_COPY.proposed });
    fireEvent.change(proposed, { target: { value: 'An unsaved proposal' } });
    fireEvent.click(screen.getByRole('button', { name: WORDS_COPY.cancel }));
    expect(await loadProjectContextV1('project')).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: WORDS_COPY.launch }));
    fireEvent.click(screen.getByRole('button', { name: WORDS_COPY.save }));
    expect(screen.getByText(WORDS_COPY.unchanged)).toBeTruthy();
    expect(f.invalidate).not.toHaveBeenCalled(); expect(await loadProjectContextV1('project')).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: WORDS_COPY.close }));
    fireEvent.click(screen.getByRole('button', { name: WORDS_COPY.launch }));
    fireEvent.change(screen.getByRole('textbox', { name: WORDS_COPY.proposed }), { target: { value: 'Keep the revised window light natural' } });
    const save = screen.getByRole('button', { name: WORDS_COPY.save }); fireEvent.click(save); fireEvent.click(save);
    await screen.findByText(WORDS_COPY.saved);
    const after = await loadProjectContextV1('project');
    expect(after).toMatchObject({ code: 'ready', projectRevision: before.projectRevision + 1,
      records: [{ id: 'question', assignmentId: 'assignment-original', revision: 2,
        payload: { ...before.records[0].payload, text: 'Keep the revised window light natural' } }] });
    expect(f.install).not.toHaveBeenCalled(); expect(f.capture).not.toHaveBeenCalled();
  });
});
