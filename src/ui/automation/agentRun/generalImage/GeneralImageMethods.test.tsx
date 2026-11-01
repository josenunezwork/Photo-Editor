// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { GeneralImageMethodVersion, GeneralImageMethodView } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import { GeneralImageMethods } from './GeneralImageMethods';
import { GENERAL_IMAGE_METHODS_COPY as COPY } from './generalImageMethodsCopy';

const store = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => store);
const fence = { incarnation: 'first', epoch: 'epoch' };
const version: GeneralImageMethodVersion = { methodId: 'method-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
  definition: { schema: 'general-image-method-v1', name: 'Soft backdrop', purpose: 'Blur a background', appliesWhen: 'Subject mask is available', excludes: 'When edges are uncertain', guidance: 'Preserve the subject.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } },
  provenance: { model: 'test', route: 'repair' } };
const summary: GeneralImageMethodView = { methodId: version.methodId, version: 1, contentDigest: version.contentDigest, name: version.definition.name, status: 'tested-here', trials: 1, origin: 'created', latestTrial: { outcome: 'tested-here', requirementIds: ['req-1'], summary: 'Checked current result.' } };
const projects = [{ id: 'project-1', name: 'Campaign' }];
const evidence = { basis: 'model', requirementCount: 1, sourceDigest: 'c'.repeat(64) } as const;
const controller = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary], requirements: [{ id: 'req-1', text: 'Keep the subject sharp.' }] }), exportMethod: vi.fn(async () => version), methodEvidence: vi.fn(() => evidence), inspectMethod: vi.fn(() => version) } as unknown as GeneralImageTaskController;

beforeEach(() => { vi.clearAllMocks(); store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version], fence }); store.saveProjectMethod.mockResolvedValue({ status: 'saved' }); store.deleteProjectMethod.mockResolvedValue({ status: 'deleted' }); });
afterEach(cleanup);

function Setup() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [selected, setSelected] = useState<readonly GeneralImageMethodVersion[]>([]);
  const [mode, setMode] = useState<'automatic' | 'manual'>('automatic');
  return <GeneralImageMethods projectId={projectId} projects={projects} onProjectChange={setProjectId} starting={false} selectionMode={mode} onSelectionModeChange={setMode} admitted={[]} assignmentProjectId={null} assignmentFence={null} started={false} controller={null} methods={[]} selected={selected} onSelectedChange={setSelected} />;
}

describe('GeneralImageMethods', () => {
  it('loads project methods only on request and lets the user inspect, select and delete one', async () => {
    render(<Setup />);
    expect(store.listProjectMethods).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(COPY.chooseProject), { target: { value: 'project-1' } });
    fireEvent.click(screen.getByLabelText(COPY.manual));
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    expect(await screen.findByLabelText(COPY.select(version.definition.name))).toBeTruthy();
    expect(store.listProjectMethods).toHaveBeenCalledWith('project-1');
    fireEvent.click(screen.getByLabelText(COPY.select(version.definition.name)));
    expect(screen.getByText(COPY.selected(1))).toBeTruthy();
    fireEvent.click(screen.getByText(COPY.inspect));
    expect(screen.getByText(version.definition.guidance)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.remove(version.definition.name) }));
    await waitFor(() => expect(store.deleteProjectMethod).toHaveBeenCalledWith('project-1', fence, version.methodId, version.contentDigest));
    expect(screen.queryByText(COPY.selected(1))).toBeNull();
  });

  it('saves only a tested method using the fence captured for the assignment', async () => {
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={controller} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.getByText('Checked current result.')).toBeTruthy();
    expect(screen.getByText(COPY.purposeSummary(version.definition.purpose))).toBeTruthy();
    expect(screen.getByText(COPY.applicabilitySummary(version.definition.appliesWhen))).toBeTruthy();
    expect(screen.getByText(COPY.reviewedRequirements(['Keep the subject sharp.']))).toBeTruthy();
    expect(screen.queryByText(/req-1/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(store.saveProjectMethod).toHaveBeenCalledWith('project-1', fence, version, expect.any(Function), evidence));
    expect((await screen.findByRole('status')).textContent).toContain(COPY.saved);
  });

  it('does not claim unreviewed or failed trials passed and omits unknown requirement IDs', () => {
    const { rerender } = render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={controller} methods={[{ ...summary, status: 'unreviewed', latestTrial: { outcome: 'unreviewed', requirementIds: ['unknown-id'], summary: null } }]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.getByText(new RegExp(COPY.status.unreviewed))).toBeTruthy();
    expect(screen.queryByText(/unknown-id/)).toBeNull();
    expect(screen.queryByText(new RegExp(COPY.status['tested-here']))).toBeNull();
    rerender(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={controller} methods={[{ ...summary, status: 'failed-here', latestTrial: { outcome: 'failed-here', requirementIds: ['req-1'], summary: null } }]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.getByText(new RegExp(COPY.status['failed-here']))).toBeTruthy();
    expect(screen.getByText(COPY.reviewedRequirements(['Keep the subject sharp.']))).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
  });

  it('does not offer a save for a failed method or a changed project', () => {
    const { rerender } = render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={controller} methods={[{ ...summary, status: 'failed-here' }]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
    rerender(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="old-project" assignmentFence={fence} started controller={controller} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
    expect(screen.getByText(COPY.staleProject)).toBeTruthy();
  });

  it('does not save when Stop revokes a pending method export', async () => {
    let resolveExport: ((value: GeneralImageMethodVersion | null) => void) | null = null;
    let phase = 'ready';
    const pendingController = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase, pendingDirection: null, methods: [summary] }),
      inspectMethod: () => version,
      methodEvidence: () => evidence,
      exportMethod: () => new Promise<GeneralImageMethodVersion | null>(resolve => { resolveExport = resolve; }),
    } as unknown as GeneralImageTaskController;
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={pendingController} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    phase = 'stopped';
    if (!resolveExport) throw new Error('Export was not requested.');
    (resolveExport as (value: GeneralImageMethodVersion | null) => void)(version);
    expect(await screen.findByRole('status')).toHaveProperty('textContent', COPY.saveUnavailable);
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
  });


  it('does not save if the current trial has no eligible evidence', async () => {
    const ineligible = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary] }),
      inspectMethod: () => version, exportMethod: async () => version, methodEvidence: () => null,
    } as unknown as GeneralImageTaskController;
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={ineligible} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', COPY.saveUnavailable);
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
  });


  it('saves a tested method while an unrelated requirement remains open', async () => {
    const partial = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'partial', pendingDirection: null, methods: [summary], requirements: [{ id: 'other', status: 'open' }] }),
      inspectMethod: () => version, exportMethod: async () => version, methodEvidence: () => evidence,
    } as unknown as GeneralImageTaskController;
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={partial} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(store.saveProjectMethod).toHaveBeenCalledWith('project-1', fence, version, expect.any(Function), evidence));
  });

  it('refuses to save new evidence with a missing or malformed source digest', async () => {
    const invalid = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary] }),
      inspectMethod: () => version, exportMethod: async () => version, methodEvidence: () => ({ basis: 'model', requirementCount: 1, sourceDigest: 'bad' }),
    } as unknown as GeneralImageTaskController;
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={invalid} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', COPY.saveUnavailable);
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
  });

});
