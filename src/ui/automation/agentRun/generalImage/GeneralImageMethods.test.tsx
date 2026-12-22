// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import type { GeneralImageMethodPreparedReferenceSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageMethodQualification } from '@/lib/automation/generalImage/methodQualification';
import type { GeneralImageMethodVersion, GeneralImageMethodView } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import { GeneralImageMethods } from './GeneralImageMethods';
import type { GeneralImageMethodLearningObservation } from '@/lib/automation/generalImage/methodLearning';
import { GENERAL_IMAGE_METHOD_LEARNING_COPY as LEARNING_COPY } from './generalImageMethodLearningCopy';
import { GENERAL_IMAGE_METHOD_COMPATIBILITY_COPY as COMPATIBILITY_COPY } from './generalImageMethodCompatibilityCopy';
import { GENERAL_IMAGE_METHODS_COPY as COPY } from './generalImageMethodsCopy';

const store = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn(), appendProjectMethodLearning: vi.fn(), removeProjectMethodLearning: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => store);
const fence = { incarnation: 'first', epoch: 'epoch' };
const version = { methodId: 'method-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
  definition: { schema: 'general-image-method-v1', name: 'Soft backdrop', purpose: 'Blur a background', appliesWhen: 'Subject mask is available', excludes: 'When edges are uncertain', guidance: 'Preserve the subject.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } },
  provenance: { model: 'test', route: 'repair' } } satisfies GeneralImageMethodVersion;
const serviceVersion = { ...version, definition: { ...version.definition, schema: 'general-image-method-v2', parameters: [{ name: 'fabric', type: 'text', maxLength: 64, default: 'linen' }], artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Replace with <img src=x> ' }, { kind: 'parameter', name: 'fabric' }] } } } satisfies GeneralImageMethodVersion;
const expertQualification: GeneralImageMethodQualification = { schema: 'general-image-method-qualification-v1', methodContentDigest: version.contentDigest, serviceContextDigest: null, scopeDigest: 'b'.repeat(64), sourceDigest: 'c'.repeat(64), candidateDigest: 'd'.repeat(64), basis: 'expert', expertReceipt: { taskId: 'task-1', intentEpoch: 1, policyId: 'e'.repeat(64), route: 'expert-critic', model: 'expert-model', reservedMicros: 1000, usage: null } };
const humanQualification: GeneralImageMethodQualification = { ...expertQualification, basis: 'human', expertReceipt: null };
const serviceQualification: GeneralImageMethodQualification = { ...expertQualification, serviceContextDigest: 'd'.repeat(64) };
const summary: GeneralImageMethodView = { methodId: version.methodId, version: 1, contentDigest: version.contentDigest, name: version.definition.name, status: 'tested-here', trials: 1, qualification: expertQualification, origin: 'created', latestTrial: { outcome: 'tested-here', requirementIds: ['req-1'], summary: 'Checked current result.' } };
const projects = [{ id: 'project-1', name: 'Campaign' }];
const evidence = { basis: 'model', requirementCount: 1, sourceDigest: 'c'.repeat(64), qualification: expertQualification } as const;
const controller = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary], requirements: [{ id: 'req-1', text: 'Keep the subject sharp.' }] }), exportMethod: vi.fn(async () => version), methodEvidence: vi.fn(() => evidence), inspectMethod: vi.fn(() => version) } as unknown as GeneralImageTaskController;

beforeEach(() => { vi.clearAllMocks(); store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version], evidence: [], fence }); store.saveProjectMethod.mockResolvedValue({ status: 'saved' }); store.deleteProjectMethod.mockResolvedValue({ status: 'deleted' }); store.appendProjectMethodLearning.mockResolvedValue({ status: 'appended' }); store.removeProjectMethodLearning.mockResolvedValue({ status: 'removed' }); });
afterEach(cleanup);

function Setup() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [selected, setSelected] = useState<readonly GeneralImageMethodVersion[]>([]);
  const [mode, setMode] = useState<'automatic' | 'manual'>('automatic');
  return <GeneralImageMethods projectId={projectId} projects={projects} onProjectChange={setProjectId} starting={false} selectionMode={mode} onSelectionModeChange={setMode} admitted={[]} assignmentProjectId={null} assignmentFence={null} started={false} controller={null} methods={[]} selected={selected} onSelectedChange={setSelected} />;
}

describe('GeneralImageMethods', () => {
  it('leaves out a look with a version that cannot be read, and says so once', async () => {
    const other = { ...version, methodId: 'method-2', contentDigest: 'f'.repeat(64), definition: { ...version.definition, name: 'Bright whites' } };
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version, other], evidence: [], fence, unreadableMethodIds: [version.methodId] });
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]}
      assignmentProjectId={null} assignmentFence={null} selected={[]} onSelectedChange={vi.fn()} controller={controller as never} methods={[]} started={false} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    expect(await screen.findAllByText(COPY.someUnreadable)).toHaveLength(1);
    expect(screen.getByRole('checkbox', { name: COPY.select('Bright whites') })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: COPY.select(version.definition.name) })).toBeNull();
  });

  it('explains automatic exclusions while preserving explicit manual selection', async () => {
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [serviceVersion], evidence: [], fence });
    const onSelectedChange = vi.fn();
    const props = { projectId: 'project-1', projects, onProjectChange: vi.fn(), starting: false, selectionMode: 'automatic' as const, onSelectionModeChange: vi.fn(), admitted: [], assignmentProjectId: null, assignmentFence: null, started: false, controller: null, methods: [], selected: [serviceVersion], onSelectedChange, retrievalContext: { goal: '', referenceCount: 0, supportsRegions: false } };
    const view = render(<GeneralImageMethods {...props} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    expect(await screen.findByText(COMPATIBILITY_COPY.excluded)).toBeTruthy();
    expect(screen.getByText(COMPATIBILITY_COPY.reasons['region-missing'])).toBeTruthy();
    expect(onSelectedChange).toHaveBeenCalledOnce();
    expect(onSelectedChange).toHaveBeenCalledWith([serviceVersion], fence);
    view.rerender(<GeneralImageMethods {...props} selectionMode="manual" />);
    const checkbox = screen.getByRole('checkbox', { name: COPY.select(serviceVersion.definition.name) });
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    expect((checkbox as HTMLInputElement).disabled).toBe(false);
    expect(onSelectedChange).toHaveBeenCalledOnce();
    fireEvent.click(checkbox);
    expect(onSelectedChange).toHaveBeenCalledTimes(2);
    expect(onSelectedChange).toHaveBeenCalledWith([], fence);
  });

  const observation: GeneralImageMethodLearningObservation = { methodId: version.methodId, contentDigest: version.contentDigest, outcome: 'failed-here', reason: 'critic-rejected', reviewBasis: 'routine', conditions: { artifactKind: 'python', referenceCount: 0, targetMode: 'whole-image', protectedArea: false }, summary: 'A later use left the edge uneven.' };
  const observed = { ...summary, saved: true, learningObservations: [observation] };
  const record = { methodId: version.methodId, contentDigest: version.contentDigest, observations: [], warning: null, qualified: true };
  function learningController() {
    let phase = 'ready';
    const task = { ...controller, getSnapshot: () => ({ ...controller.getSnapshot(), phase, methods: [observed], transitionPending: false }) } as GeneralImageTaskController;
    return { task, stop: () => { phase = 'stopped'; } };
  }
  function learningPanel(task: GeneralImageTaskController) {
    return render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={task} methods={[observed]} selected={[]} onSelectedChange={vi.fn()} />);
  }
  it('retains only through an explicit gesture on an existing qualified exact saved method', async () => {
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version], evidence: [], learning: [record], fence });
    const live = learningController();
    learningPanel(live.task);
    expect(store.appendProjectMethodLearning).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(LEARNING_COPY.inspect));
    fireEvent.click(screen.getByRole('button', { name: LEARNING_COPY.retain }));
    await waitFor(() => expect(store.appendProjectMethodLearning).toHaveBeenCalledWith('project-1', fence, record, observation, expect.any(Function)));
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
    expect(store.deleteProjectMethod).not.toHaveBeenCalled();
    expect(store.appendProjectMethodLearning.mock.calls[0]![4]()).toBe(true);
    live.stop();
    expect(store.appendProjectMethodLearning.mock.calls[0]![4]()).toBe(false);
  });

  it('refuses retention if Stop arrives while the saved method is being checked', async () => {
    let finish!: (value: unknown) => void;
    store.listProjectMethods.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const live = learningController();
    learningPanel(live.task);
    fireEvent.click(screen.getByText(LEARNING_COPY.inspect));
    fireEvent.click(screen.getByRole('button', { name: LEARNING_COPY.retain }));
    await waitFor(() => expect(store.listProjectMethods).toHaveBeenCalled());
    live.stop();
    await act(async () => { finish({ status: 'ready', methods: [version], evidence: [], learning: [record], fence }); });
    expect(store.appendProjectMethodLearning).not.toHaveBeenCalled();
  });

  it('refuses to persist observations when the exact saved version has no qualification', async () => {
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version], evidence: [], learning: [{ ...record, qualified: false }], fence });
    learningPanel(learningController().task);
    fireEvent.click(screen.getByText(LEARNING_COPY.inspect));
    fireEvent.click(screen.getByRole('button', { name: LEARNING_COPY.retain }));
    expect(await screen.findByText(LEARNING_COPY.unavailable)).toBeTruthy();
    expect(store.appendProjectMethodLearning).not.toHaveBeenCalled();
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
  });

  it('removes a retained observation through its issued record without deleting the saved method', async () => {
    const retained = { ...record, observations: [observation] };
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version], evidence: [], learning: [retained], fence });
    learningPanel(learningController().task);
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    await waitFor(() => expect(screen.getByText(LEARNING_COPY.retainedHistory)).toBeTruthy());
    fireEvent.click(screen.getByText(LEARNING_COPY.retainedHistory));
    fireEvent.click(screen.getByRole('button', { name: LEARNING_COPY.remove }));
    await waitFor(() => expect(store.removeProjectMethodLearning).toHaveBeenCalledWith('project-1', fence, retained, 0, expect.any(Function)));
    expect(store.deleteProjectMethod).not.toHaveBeenCalled();
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
  });

  it('loads project methods only on request and lets the user inspect, select and delete one', async () => {
    render(<Setup />);
    expect(store.listProjectMethods).not.toHaveBeenCalled();
    chooseSelectOption(screen.getByRole('combobox', { name: COPY.chooseProject }), 'Campaign');
    fireEvent.click(screen.getByLabelText(COPY.manual));
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    expect(await screen.findByLabelText(COPY.select(version.definition.name))).toBeTruthy();
    expect(store.listProjectMethods).toHaveBeenCalledWith('project-1');
    fireEvent.click(screen.getByLabelText(COPY.select(version.definition.name)));
    expect(screen.getByText(COPY.selected(1))).toBeTruthy();
    fireEvent.click(screen.getByText(COPY.inspect));
    expect(screen.getByText(version.definition.guidance)).toBeTruthy();
    expect(screen.getByText(COPY.unqualifiedExample)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.remove(version.definition.name) }));
    await waitFor(() => expect(store.deleteProjectMethod).toHaveBeenCalledWith('project-1', fence, version.methodId, version.contentDigest));
    expect(screen.queryByText(COPY.selected(1))).toBeNull();
  });

  it('shows an expert example for stored qualification without implying all future results pass', async () => {
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [version], evidence: [{ methodId: version.methodId, contentDigest: version.contentDigest, summary: evidence }], fence });
    render(<Setup />);
    chooseSelectOption(screen.getByRole('combobox', { name: COPY.chooseProject }), 'Campaign');
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    expect(await screen.findByText(COPY.expertExample)).toBeTruthy();
    expect(screen.queryByText(COPY.unqualifiedExample)).toBeNull();
  });

  it('keeps unsupported prepared-reference history readable without selection or save controls', async () => {
    const historical = { ...version, definition: { ...version.definition, schema: 'general-image-method-v4', referenceSlots: [{ name: 'guide', required: true }], regionPreparation: { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-text-region-preparation-v1' }, queryParts: [{ kind: 'literal', text: 'the target' }], matches: 'exactly-one', target: 'inside' } } } satisfies GeneralImageMethodVersion;
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [], evidence: [], fence, readOnlyHistory: [{ version: historical, evidence, reason: 'requires-prepared-reference-support' }] });
    const onSelectedChange = vi.fn();
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId={null} assignmentFence={null} started={false} controller={null} methods={[]} selected={[]} onSelectedChange={onSelectedChange} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    expect(await screen.findByText(COPY.preparedSupportRequired)).toBeTruthy();
    expect(screen.getByRole('region', { name: COPY.readOnlyHistory })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: COPY.select(historical.definition.name) })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
    expect(onSelectedChange).toHaveBeenCalledOnce();
    expect(onSelectedChange).toHaveBeenCalledWith([], fence);
  });

  it('forwards the actual advertised prepared-reference capability to explicit storage read and save', async () => {
    const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [] };
    const props = { retrievalContext: { goal: '', referenceCount: 1, methodPreparedReference: capability }, projectId: 'project-1', projects, onProjectChange: vi.fn(), starting: false, selectionMode: 'manual' as const, onSelectionModeChange: vi.fn(), admitted: [], assignmentProjectId: 'project-1', assignmentFence: fence, started: true, controller, methods: [summary], selected: [], onSelectedChange: vi.fn() };
    const rendered = render(<GeneralImageMethods {...props} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(store.saveProjectMethod).toHaveBeenCalledWith('project-1', fence, version, expect.any(Function), evidence, capability));
    rendered.rerender(<GeneralImageMethods {...props} started={false} controller={null} methods={[]} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    await waitFor(() => expect(store.listProjectMethods).toHaveBeenCalledWith('project-1', capability));
  });

  it('uses the actual ready V4 capability for qualification labels, save admission and continued authorization', async () => {
    const model = { modelId: 'sam', checkpointSha256: 'b'.repeat(64), executionRevision: 'sam-text-region-preparation-v1' };
    const preparedVersion = { ...version, definition: { ...version.definition, schema: 'general-image-method-v4', referenceSlots: [{ name: 'logo', required: true }], regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'the logo' }], matches: 'exactly-one', target: 'inside' } } } satisfies GeneralImageMethodVersion;
    const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [model] };
    const preparation: GeneralImageMethodPreparedReferenceSummary = { proofRevision: 'sam-source-reference-v1', methodContentDigest: preparedVersion.contentDigest, originalInvocationDigest: 'b'.repeat(64), resolvedInvocationDigest: 'c'.repeat(64), sourceDigest: 'c'.repeat(64), sourceSha256: 'c'.repeat(64), protectionDigest: null, effectiveMaskSha256: 'd'.repeat(64), model, completedOperations: 1, logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'prepared-1', supportKey: 'e'.repeat(64), referenceWitness: { slotName: 'logo', width: 1, height: 1, pixelDigest: 'f'.repeat(64), canonicalPngDigest: '1'.repeat(64), canonicalPngBytes: 100, decodeRevision: 'general-image-raster-decode-v1' }, referenceWitnessDigest: '2'.repeat(64) };
    const qualification: GeneralImageMethodQualification = { schema: 'general-image-method-qualification-v1', methodContentDigest: preparedVersion.contentDigest, serviceContextDigest: null, scopeDigest: 'b'.repeat(64), sourceDigest: preparation.sourceDigest, candidateDigest: 'd'.repeat(64), preparation, basis: 'human', expertReceipt: null };
    const preparedEvidence = { ...evidence, qualification, preparation };
    const preparedSummary = { ...summary, qualification };
    const preparedController: GeneralImageTaskController = { ...controller, exportMethod: vi.fn(async () => preparedVersion), inspectMethod: () => preparedVersion, methodEvidence: () => preparedEvidence, getSnapshot: () => ({ ...controller.getSnapshot(), methods: [preparedSummary] }) };
    const props = { retrievalContext: { goal: '', referenceCount: 1, methodPreparedReference: capability }, projectId: 'project-1', projects, onProjectChange: vi.fn(), starting: false, selectionMode: 'manual' as const, onSelectionModeChange: vi.fn(), admitted: [], assignmentProjectId: 'project-1', assignmentFence: fence, started: true, controller: preparedController, methods: [preparedSummary], selected: [], onSelectedChange: vi.fn() };
    const rendered = render(<GeneralImageMethods {...props} />);
    expect(screen.getByText(COPY.humanExample)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(store.saveProjectMethod).toHaveBeenCalledWith('project-1', fence, preparedVersion, expect.any(Function), preparedEvidence, capability));
    const stillAuthorized = store.saveProjectMethod.mock.calls[0]![3];
    expect(stillAuthorized()).toBe(true);
    rendered.rerender(<GeneralImageMethods {...props} retrievalContext={{ ...props.retrievalContext, methodPreparedReference: { ...capability, ready: false } }} />);
    expect(stillAuthorized()).toBe(false);
    expect(screen.getByText(COPY.recordedReviewWithoutSupport('human'))).toBeTruthy();
    expect(screen.queryByText(COPY.unqualifiedExample)).toBeNull();
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    store.saveProjectMethod.mockClear();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
    rendered.rerender(<GeneralImageMethods {...props} retrievalContext={{ ...props.retrievalContext, methodPreparedReference: { ...capability, models: [{ ...model, checkpointSha256: '9'.repeat(64) }] } }} />);
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(COPY.recordedReviewWithoutSupport('human'))).toBeTruthy();
    rendered.rerender(<GeneralImageMethods {...props} />);
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(false);
    rendered.rerender(<GeneralImageMethods {...props} methods={[{ ...preparedSummary, qualification: { ...qualification, scopeDigest: 'invalid' } }]} />);
    expect(screen.getByText(COPY.unqualifiedExample)).toBeTruthy();
    expect(screen.queryByText(COPY.recordedReviewWithoutSupport('human'))).toBeNull();
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('uses the existing V5 method review and explicit save surface with the actual third capability', async () => {
    const fixture = await createGeneralImageSupportSetFixture();
    const methodView = { ...summary, methodId: fixture.version.methodId, contentDigest: fixture.version.contentDigest, name: fixture.version.definition.name, qualification: fixture.qualification };
    const task: GeneralImageTaskController = { ...controller, exportMethod: vi.fn(async () => fixture.version), inspectMethod: () => fixture.version, methodEvidence: () => fixture.evidence, getSnapshot: () => ({ ...controller.getSnapshot(), methods: [methodView] }) };
    const props = { retrievalContext: { goal: 'Edit groups', referenceCount: 0, methodSupportSet: fixture.capability }, projectId: 'project-1', projects, onProjectChange: vi.fn(), starting: false, selectionMode: 'manual' as const, onSelectionModeChange: vi.fn(), admitted: [], assignmentProjectId: 'project-1', assignmentFence: fence, started: true, controller: task, methods: [methodView], selected: [], onSelectedChange: vi.fn() };
    const view = render(<GeneralImageMethods {...props} />);
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
    expect(screen.getByText(COPY.humanExample)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(store.saveProjectMethod).toHaveBeenCalledWith('project-1', fence, fixture.version, expect.any(Function), fixture.evidence, undefined, fixture.capability));
    const authorized = store.saveProjectMethod.mock.calls[0]![3]; expect(authorized()).toBe(true);
    view.rerender(<GeneralImageMethods {...props} retrievalContext={{ ...props.retrievalContext, methodSupportSet: { ...fixture.capability, ready: false } }} />);
    expect(authorized()).toBe(false);
    expect(screen.getByText(COPY.recordedSupportSetReviewWithoutSupport('human'))).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<GeneralImageMethods {...props} started={false} methods={[]} controller={null} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    await waitFor(() => expect(store.listProjectMethods).toHaveBeenCalledWith('project-1', undefined, fixture.capability));
  });

  it('keeps unsupported V5 grouped-method history inspectable without selection or saving', async () => {
    const fixture = await createGeneralImageSupportSetFixture();
    store.listProjectMethods.mockResolvedValue({ status: 'ready', methods: [], evidence: [], fence, readOnlyHistory: [{ version: fixture.version, evidence: fixture.evidence, reason: 'requires-support-set-support' }] });
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId={null} assignmentFence={null} started={false} controller={null} methods={[]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.load }));
    expect(await screen.findByText(COPY.supportSetSupportRequired)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull(); expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
  });

  it('saves only a tested method using the fence captured for the assignment', async () => {
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={controller} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.getByText('Checked current result.')).toBeTruthy();
    expect(screen.getByText(COPY.expertExample)).toBeTruthy();
    expect(screen.getByText(COPY.purposeSummary(version.definition.purpose))).toBeTruthy();
    expect(screen.getByText(COPY.applicabilitySummary(version.definition.appliesWhen))).toBeTruthy();
    expect(screen.getByText(COPY.reviewedRequirements(['Keep the subject sharp.']))).toBeTruthy();
    expect(screen.queryByText(/req-1/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(store.saveProjectMethod).toHaveBeenCalledWith('project-1', fence, version, expect.any(Function), evidence));
    expect((await screen.findByRole('status')).textContent).toContain(COPY.saved);
    expect(store.saveProjectMethod.mock.calls[0]![4].qualification).toBe(expertQualification);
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

  it('shows service template and region guidance as inert text with a fresh-review explanation', () => {
    const serviceController = { ...controller, inspectMethod: () => serviceVersion } as GeneralImageTaskController;
    const { rerender } = render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={serviceController} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByText(COPY.inspect));
    expect(screen.getByRole('region', { name: COPY.serviceTemplate }).textContent).toContain('Replace with <img src=x>');
    expect(screen.getByText(COPY.parameterPlaceholder('fabric'))).toBeTruthy();
    expect(screen.getByText(COPY.serviceRegion)).toBeTruthy();
    expect(screen.getByText(COPY.serviceFreshReview)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText(/Native composition/)).toBeNull();
    const wholeArea = { ...serviceVersion, definition: { ...serviceVersion.definition, artifact: { kind: 'image-service' as const, target: 'task-allowed-area' as const, promptParts: [{ kind: 'literal' as const, text: 'Apply material' }] } } };
    rerender(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={{ ...serviceController, inspectMethod: () => wholeArea }} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.getByText(COPY.serviceAllowedArea)).toBeTruthy();
  });

  it('revokes an in-flight save when service context changes', async () => {
    let context = 'd'.repeat(64);
    let finishSave: (() => void) | null = null;
    const serviceController = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary] }),
      inspectMethod: () => serviceVersion, exportMethod: async () => serviceVersion,
      methodEvidence: () => ({ ...evidence, serviceContextDigest: context, qualification: serviceQualification }),
    } as unknown as GeneralImageTaskController;
    store.saveProjectMethod.mockImplementationOnce(async (_project, _fence, _version, authorized: () => boolean) => {
      await new Promise<void>(resolve => { finishSave = resolve; });
      return { status: authorized() ? 'saved' : 'stale' };
    });
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={serviceController} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(finishSave).not.toBeNull());
    context = 'e'.repeat(64);
    await act(async () => { (finishSave as unknown as () => void)(); });
    expect((await screen.findByRole('status')).textContent).toBe(COPY.saveError);
    expect(screen.queryByText(COPY.saved)).toBeNull();
  });

  it('does not save an image-service method without current service-context evidence', async () => {
    const serviceController = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary] }),
      inspectMethod: () => serviceVersion, exportMethod: async () => serviceVersion, methodEvidence: () => evidence,
    } as unknown as GeneralImageTaskController;
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={serviceController} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect((await screen.findByRole('status')).textContent).toBe(COPY.saveUnavailable);
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
  });

  it('does not enable saving an unqualified model-accepted trial', () => {
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={controller} methods={[{ ...summary, qualification: undefined }]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.getByText(COPY.unqualifiedExample)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    expect(store.saveProjectMethod).not.toHaveBeenCalled();
  });

  it('saves an explicit human-reviewed example with its distinct qualification', async () => {
    const humanEvidence = { basis: 'human' as const, requirementCount: 1, sourceDigest: 'c'.repeat(64), qualification: humanQualification };
    const humanController = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [{ ...summary, qualification: humanQualification }] }),
      inspectMethod: () => version, exportMethod: async () => version, methodEvidence: () => humanEvidence,
    } as unknown as GeneralImageTaskController;
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={humanController} methods={[{ ...summary, qualification: humanQualification }]} selected={[]} onSelectedChange={vi.fn()} />);
    expect(screen.getByText(COPY.humanExample)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(store.saveProjectMethod).toHaveBeenCalledWith('project-1', fence, version, expect.any(Function), humanEvidence));
    expect(store.saveProjectMethod.mock.calls[0]![4].qualification).toBe(humanQualification);
  });

  it('rejects an in-flight save when only the qualification changes', async () => {
    let current = expertQualification;
    let finishSave: (() => void) | null = null;
    const changing = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary] }),
      inspectMethod: () => version, exportMethod: async () => version, methodEvidence: () => ({ ...evidence, qualification: current }),
    } as unknown as GeneralImageTaskController;
    store.saveProjectMethod.mockImplementationOnce(async (_project, _fence, _version, authorized: () => boolean) => {
      await new Promise<void>(resolve => { finishSave = resolve; });
      return { status: authorized() ? 'saved' : 'stale' };
    });
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={changing} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(finishSave).not.toBeNull());
    current = { ...expertQualification, candidateDigest: 'f'.repeat(64) };
    await act(async () => { (finishSave as unknown as () => void)(); });
    expect((await screen.findByRole('status')).textContent).toBe(COPY.saveError);
    expect(screen.queryByText(COPY.saved)).toBeNull();
  });

  it('rejects in-place changes to a captured qualification before save commits', async () => {
    const mutable = { ...expertQualification };
    let finishSave: (() => void) | null = null;
    const changing = { getSnapshot: () => ({ taskId: 'task-1', intentRevision: 1, phase: 'ready', pendingDirection: null, methods: [summary] }),
      inspectMethod: () => version, exportMethod: async () => version, methodEvidence: () => ({ ...evidence, qualification: mutable }),
    } as unknown as GeneralImageTaskController;
    store.saveProjectMethod.mockImplementationOnce(async (_project, _fence, _version, authorized: () => boolean) => {
      await new Promise<void>(resolve => { finishSave = resolve; });
      return { status: authorized() ? 'saved' : 'stale' };
    });
    render(<GeneralImageMethods projectId="project-1" projects={projects} onProjectChange={vi.fn()} starting={false} selectionMode="manual" onSelectionModeChange={vi.fn()} admitted={[]} assignmentProjectId="project-1" assignmentFence={fence} started controller={changing} methods={[summary]} selected={[]} onSelectedChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    await waitFor(() => expect(finishSave).not.toBeNull());
    Object.assign(mutable, { candidateDigest: 'f'.repeat(64) });
    await act(async () => { (finishSave as unknown as () => void)(); });
    expect((await screen.findByRole('status')).textContent).toBe(COPY.saveError);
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
