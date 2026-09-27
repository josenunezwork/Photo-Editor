// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

import { automationEditorStatus } from '@/lib/automation/recipe/status';
import { sha256Text } from '@/lib/automation/core/index';
import { createBlankDocument, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';

import {
  procedureSkillOutcomeDraft,
  ReviewedProcedureWorkspace,
  canReplaceCheckedLocalProcedureAdmissionV1,
  type ReviewedProcedureAdmissionV1,
} from './ReviewedProcedureWorkspace';
import {
  createProcedureSkillHandoffV1,
  dispatchProcedureSkillHandoffV1,
  resetProcedureSkillHandoffsForTest,
} from '@/automationRuntime/procedureSkillHandoff';
import { AutomationMemoryDatabase } from '@/lib/automation/project/memory';
import { suggestProcedureSkillParameterSlotsV1 } from '@/lib/automation/project/memory/procedureSkillInstantiation';
import { STEPS_INTAKE_FIXTURE_V2 } from './stepsIntakeFixtures';

const companionTurn = vi.hoisted(() => vi.fn());
const localToolExecution = vi.hoisted(() => vi.fn());
const deferredV3Permit = vi.hoisted(() => ({ enabled: false, resolve: null as (() => void) | null }));

vi.mock('@/lib/automation/provider/agentCompanion', () => ({
  requestAgentCompanionTurn: companionTurn,
}));
vi.mock('@/lib/automation/agent/local/agentLocalToolExecution', () => ({
  executeAgentLocalToolV1: localToolExecution,
}));
vi.mock('@/lib/automation/procedure/agentProcedureExecutionContractV3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/procedure/agentProcedureExecutionContractV3')>();
  return {
    ...actual,
    consumeAgentProcedureMilestoneExecutionPermitV3: (...args: Parameters<typeof actual.consumeAgentProcedureMilestoneExecutionPermitV3>) => {
      if (!deferredV3Permit.enabled) return actual.consumeAgentProcedureMilestoneExecutionPermitV3(...args);
      return new Promise<Awaited<ReturnType<typeof actual.consumeAgentProcedureMilestoneExecutionPermitV3>>>((resolve) => {
        deferredV3Permit.resolve = () => resolve(null);
      });
    },
  };
});

const readOnlyProcedure = {
  version: 'agent-procedure-v1',
  title: 'Read locally',
  steps: [{ id: 'status', title: 'Read editor status', tool: 'gimpshop.get_status', args: {} }],
};

const mutationProcedure = {
  version: 'agent-procedure-v1',
  title: 'Hide locally',
  steps: [{
    id: 'hide',
    title: 'Hide active layer',
    tool: 'gimpshop.set_layer_properties',
    target: 'active-layer',
    args: { visible: false },
  }],
};

const v3Procedure = {
  version: 'agent-procedure-v3',
  title: 'Audited V3',
  policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
  roles: [{ key: 'subject', label: 'Subject', accepts: ['raster'] }],
  targetSets: [],
  body: [{
    kind: 'call',
    id: 'show',
    title: 'Show subject',
    tool: 'gimpshop.set_layer_properties',
    target: { kind: 'role', role: 'subject' },
    args: { visible: true },
  }],
};

function ActionsRegistrar({ actions, children }: { actions: CanvasActions; children: ReactNode }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

function ActionStateProbe() {
  return <output data-testid="canvas-actions-ready">{useCanvasActions() ? 'ready' : 'missing'}</output>;
}

function installLocalStatus(document: Document): void {
  useEditorStore.setState({ document });
  window.gimpshopAutomation = {
    getStatus: () => {
      const state = useEditorStore.getState();
      return automationEditorStatus({
        activeTool: state.activeTool,
        backgroundColor: state.backgroundColor,
        builtInRecipeCount: 0,
        compareEffectsEnabled: state.compareEffectsEnabled,
        compareEffectsPeek: state.compareEffectsPeek,
        compareEffectsSplit: state.compareEffectsSplit,
        customRecipeCount: 0,
        dirty: state.dirty,
        document: state.document,
        experienceMode: state.experienceMode,
        foregroundColor: state.foregroundColor,
        history: state.history,
        savedProjectName: state.savedProjectName,
        viewport: state.viewport,
      });
    },
  } as unknown as NonNullable<typeof window.gimpshopAutomation>;
}

function renderWorkspace(options: {
  checkedLocalTaskActive?: boolean;
  executionAvailable?: boolean;
  onAdmissionChange?: (admission: ReviewedProcedureAdmissionV1 | null) => void;
} = {}) {
  const snapshotComposite = vi.fn(async () => ({
    blob: new window.Blob(['local preview'], { type: 'image/png' }),
    dataUrl: 'data:image/png;base64,abc',
    height: 24,
    width: 32,
  }));
  const actions = { snapshotComposite } as unknown as CanvasActions;
  const release = vi.fn();
  const detach = vi.fn();
  const settle = vi.fn();
  const onExactPublication = vi.fn();
  let active = true;
  const acquireExecutionLease = vi.fn(() => ({
    generation: 1,
    isActive: () => active,
    release: () => { active = false; release(); },
    detach,
    settle,
    onExactPublication,
  }));
  render(
    <CanvasActionsProvider>
      <ActionsRegistrar actions={actions}>
        <ActionStateProbe />
        <ReviewedProcedureWorkspace
          checkedLocalTaskActive={options.checkedLocalTaskActive}
          executionAvailable={options.executionAvailable ?? true}
          acquireExecutionLease={acquireExecutionLease}
          onAdmissionChange={options.onAdmissionChange}
        />
      </ActionsRegistrar>
    </CanvasActionsProvider>,
  );
  return { acquireExecutionLease, release, detach, settle, onExactPublication, snapshotComposite };
}

/**
 * Every action button in this workspace is `busy`-gated: it stays `disabled`
 * for the whole of the asynchronous tail behind the previous click. Preparing a
 * preview, for instance, is only *started* when `snapshotComposite` is called —
 * the run control does not become actionable until the composite resolves, its
 * digest is computed, and `status` reaches `preview-ready`. Waiting on the spy
 * therefore proves the work began, not that the next control is live.
 *
 * userEvent silently swallows a click on a disabled element, so a find-then-
 * click against a still-settling control is a no-op that fails much later and
 * somewhere else — typically as a `waitFor` on the spy the swallowed click was
 * supposed to trigger. On an idle worker the tail drains inside userEvent's own
 * inter-event delays and the race is invisible; on a fork contended by the rest
 * of the suite it does not, which is why this only ever showed up under file
 * parallelism. Wait for actionability before every busy-gated click.
 */
async function clickWhenEnabled(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  await user.click(button);
}

async function admitWithPaste(user: ReturnType<typeof userEvent.setup>, procedure: unknown): Promise<void> {
  await user.click(screen.getByLabelText('Reviewed procedure JSON'));
  await user.paste(JSON.stringify(procedure));
  await user.click(screen.getByRole('button', { name: 'Review Imported Procedure' }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  companionTurn.mockReset();
  localToolExecution.mockReset();
  delete window.gimpshopAutomation;
  useEditorStore.setState({ document: null, dirty: false });
  deferredV3Permit.enabled = false;
  deferredV3Permit.resolve = null;
  resetProcedureSkillHandoffsForTest();
});

describe('Reviewed Procedure boundaries', () => {
  it.each([
    ['V2', STEPS_INTAKE_FIXTURE_V2, 'Reviewed Procedure'],
    ['V3', JSON.stringify(v3Procedure), 'Reviewed Procedure V3'],
  ])('hands focus from the typed import action to the %s review heading', async (_version, source, headingName) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const user = userEvent.setup();
    renderWorkspace({ executionAvailable: false });
    fireEvent.change(screen.getByLabelText('Reviewed procedure JSON'), { target: { value: source } });
    await user.click(screen.getByRole('button', { name: 'Review Imported Procedure' }));
    const heading = await screen.findByRole('heading', { name: headingName, exact: true });
    expect(document.activeElement).toBe(heading);
    expect((screen.getByRole('button', { name: /Run Until Next Review/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('ignores a selected file after the person revises the JSON draft', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    let finishRead!: (text: string) => void;
    const file = new File(['deferred'], 'reviewed.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: () => new Promise<string>((resolve) => { finishRead = resolve; }) });
    await user.upload(screen.getByLabelText('Choose Reviewed Procedure JSON File…'), file);
    const textarea = screen.getByLabelText('Reviewed procedure JSON') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '{"my": "new draft"}' } });
    await act(async () => { finishRead(JSON.stringify(v3Procedure)); });
    expect(textarea.value).toBe('{"my": "new draft"}');
    expect(screen.queryByRole('heading', { name: 'Reviewed Procedure V3' })).toBeNull();
    expect(companionTurn).not.toHaveBeenCalled();
  });

  it('does not restore admission focus after the person focuses elsewhere while a file is read', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const user = userEvent.setup();
    renderWorkspace();
    let finishRead!: (text: string) => void;
    const file = new File(['deferred'], 'reviewed.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: () => new Promise<string>((resolve) => { finishRead = resolve; }) });
    await user.upload(screen.getByLabelText('Choose Reviewed Procedure JSON File…'), file);
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    outside.remove();
    await act(async () => { finishRead(JSON.stringify(v3Procedure)); });
    const heading = await screen.findByRole('heading', { name: 'Reviewed Procedure V3' });
    expect(document.activeElement).not.toBe(heading);
    expect((screen.getByRole('button', { name: /Run Until Next Review/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reports whether the admitted version can settle a checked-local task', async () => {
    const user = userEvent.setup();
    const onAdmissionChange = vi.fn();
    renderWorkspace({ onAdmissionChange });

    await admitWithPaste(user, readOnlyProcedure);
    await waitFor(() => expect(onAdmissionChange).toHaveBeenLastCalledWith({
      version: 'agent-procedure-v1',
      canSettleCheckedLocal: false,
    }));

    cleanup();
    onAdmissionChange.mockClear();
    renderWorkspace({ onAdmissionChange });
    await admitWithPaste(user, v3Procedure);
    await waitFor(() => expect(onAdmissionChange).toHaveBeenLastCalledWith({
      version: 'agent-procedure-v3',
      canSettleCheckedLocal: true,
    }));
  });

  it('refuses a legacy replacement while a V3 checked-local task is paused', () => {
    expect(canReplaceCheckedLocalProcedureAdmissionV1(true, 'agent-procedure-v1')).toBe(false);
    expect(canReplaceCheckedLocalProcedureAdmissionV1(true, 'agent-procedure-v2')).toBe(false);
    expect(canReplaceCheckedLocalProcedureAdmissionV1(true, 'agent-procedure-v3')).toBe(true);
    expect(canReplaceCheckedLocalProcedureAdmissionV1(false, 'agent-procedure-v1')).toBe(true);
  });

  it('keeps a cleared checked-local pause from admitting legacy steps', async () => {
    const user = userEvent.setup();
    renderWorkspace({ checkedLocalTaskActive: true });
    await admitWithPaste(user, v3Procedure);
    await screen.findByText('Reviewed Procedure V3');

    await user.click(screen.getByRole('button', { name: 'Clear Procedure' }));
    await admitWithPaste(user, readOnlyProcedure);
    expect(await screen.findByText(/remains bound to its admitted Procedure V3/i)).toBeTruthy();
    expect(screen.queryByText(/Read locally · 0\/4 edits/i)).toBeNull();
  });

  it('reduces only an accepted, proven skill terminal proof to a privacy-safe local outcome draft', () => {
    const lineage = { skillId: 'audited-v3', version: 1, artifactDigest: 'a'.repeat(64), assignments: [{ key: 'show-visible', value: true }] } as const;
    const accepted = {
      version: 'agent-procedure-terminal-outcome-proof-v3',
      completion: 'complete',
      settlement: 'proven',
      humanReview: 'accepted',
      operationClassCounts: { inspection: 0, branch: 0, mutation: 1, assertion: 1 },
      closedActionClassCounts: { 'set-layer-opacity': 0, 'set-layer-visibility': 1 },
      assertionOutcomeCounts: { passed: 1, failed: 0 },
    } as const;
    expect(procedureSkillOutcomeDraft(lineage, accepted)).toMatchObject({
      skillId: 'audited-v3',
      skillVersion: 1,
      parameters: [{ key: 'show-visible', value: true }],
      result: { status: 'accepted', mutationBand: '1', assertionsPassed: 1, recoveryCount: 0 },
    });
    expect(procedureSkillOutcomeDraft(lineage, { ...accepted, settlement: 'uncertain' } as never)).toBeNull();
    expect(procedureSkillOutcomeDraft(lineage, { ...accepted, humanReview: 'not-accepted' } as never)).toBeNull();
    expect(procedureSkillOutcomeDraft(lineage, { ...accepted, assertionOutcomeCounts: { passed: 0, failed: 1 } } as never)).toBeNull();
    expect(procedureSkillOutcomeDraft(lineage, { ...accepted, operationClassCounts: { ...accepted.operationClassCounts, mutation: 0 } } as never)).toBeNull();
  });

  it('preserves the preview digest byte-for-byte through the shared core helper', async () => {
    await expect(sha256Text('data:image/png;base64,abc')).resolves.toBe(
      'd593032f9f570528d171dd79762e450269d3a9244d3490e043f4733b565a2597',
    );
  });

  it('requires local admission, acknowledgement, and an exact preview before the run control becomes available', async () => {
    const user = userEvent.setup();
    const document = createBlankDocument(32, 24, 'Admission test');
    installLocalStatus(document);
    const { snapshotComposite } = renderWorkspace();
    await waitFor(() => expect(screen.getByTestId('canvas-actions-ready').textContent).toBe('ready'));
    expect(window.gimpshopAutomation?.getStatus().document?.id).toBe(document.id);

    expect((screen.getByRole('button', { name: 'Review Imported Procedure' }) as HTMLButtonElement).disabled).toBe(true);
    await admitWithPaste(user, readOnlyProcedure);

    await screen.findByText(/Read locally · 0\/4 edits/i);
    const acknowledgement = screen.getByRole('checkbox', { name: /I acknowledge/i });
    const preview = screen.getByRole('button', { name: 'Prepare Local Preview' });
    const run = screen.getByRole('button', { name: 'Run Until Next Review' });
    expect((preview as HTMLButtonElement).disabled).toBe(true);
    expect((run as HTMLButtonElement).disabled).toBe(true);

    await user.click(acknowledgement);
    expect((preview as HTMLButtonElement).disabled).toBe(false);
    await user.click(preview);

    await waitFor(() => expect(snapshotComposite).toHaveBeenCalledTimes(1));
    await screen.findByRole('img', { name: 'Exact local procedure preview' });
    expect(snapshotComposite).toHaveBeenCalledWith(expect.objectContaining({
      documentId: document.id,
      expectedDocument: document,
      expectedRevision: document.revision,
      includeDataUrl: true,
    }));
    expect((run as HTMLButtonElement).disabled).toBe(false);
    expect(companionTurn).not.toHaveBeenCalled();
  });

  it('consumes an opaque saved-skill handoff into fresh V3 admission without restoring execution authority', async () => {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
    const database = new AutomationMemoryDatabase();
    const slots = suggestProcedureSkillParameterSlotsV1(v3Procedure as never);
    const saved = await database.saveProcedureSkillVersion({
      skillId: 'audited-v3',
      version: 1,
      procedure: v3Procedure as never,
      parameters: slots,
    });
    expect(saved.status).toBe('created');
    if (saved.status !== 'created') return;
    renderWorkspace({ executionAvailable: false });
    const handoff = createProcedureSkillHandoffV1({
      skillId: saved.skill.skillId,
      version: saved.skill.version,
      artifactDigest: saved.skill.artifactDigest,
      assignments: [
        { key: 'show-visible', value: true },
      ],
    });
    expect(handoff).toBeTruthy();
    expect(dispatchProcedureSkillHandoffV1(handoff!)).toBe(true);
    await screen.findByText(/Reviewed Procedure V3/i);
    expect((screen.getByRole('button', { name: /Run Until Next Review/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(companionTurn).not.toHaveBeenCalled();
    expect(localToolExecution).not.toHaveBeenCalled();
  });

  it('admits a reviewed JSON file through the same local gate and keeps execution disabled when the editor has not granted authority', async () => {
    const user = userEvent.setup();
    renderWorkspace({ executionAvailable: false });

    const file = new File([JSON.stringify(readOnlyProcedure)], 'reviewed.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(readOnlyProcedure) });
    await user.upload(
      screen.getByLabelText('Choose Reviewed Procedure JSON File…'),
      file,
    );

    await screen.findByText(/Read locally · 0\/4 edits/i);
    const acknowledgement = screen.getByRole('checkbox', { name: /I acknowledge/i });
    await user.click(acknowledgement);
    expect((screen.getByRole('button', { name: 'Prepare Local Preview' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Run Until Next Review' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Execution is unavailable until the editor enables local automation/i)).toBeTruthy();
    expect(companionTurn).not.toHaveBeenCalled();
  });

  it('keeps a provider-free committed mutation in the recovery-review state when its post-commit preview is unavailable', async () => {
    const user = userEvent.setup();
    const document = createBlankDocument(32, 24, 'Execution test');
    installLocalStatus(document);
    localToolExecution.mockImplementation(async (input: { observedDocument: Document }) => {
      const after = {
        ...input.observedDocument,
        layers: input.observedDocument.layers.map((layer) => ({ ...layer, visible: false })),
        revision: input.observedDocument.revision + 1,
      };
      useEditorStore.setState({ document: after, dirty: true });
      return { kind: 'committed', revisionBefore: input.observedDocument.revision, revisionAfter: after.revision };
    });
    const { acquireExecutionLease, release, snapshotComposite } = renderWorkspace();
    await waitFor(() => expect(screen.getByTestId('canvas-actions-ready').textContent).toBe('ready'));
    expect(window.gimpshopAutomation?.getStatus().document?.id).toBe(document.id);

    await admitWithPaste(user, mutationProcedure);
    await screen.findByText(/Hide locally · 1\/4 edits/i);
    await user.click(screen.getByRole('checkbox', { name: /I acknowledge/i }));
    await clickWhenEnabled(user, 'Prepare Local Preview');
    await waitFor(() => expect(snapshotComposite).toHaveBeenCalledTimes(1));
    await screen.findByRole('img', { name: 'Exact local procedure preview' });
    await clickWhenEnabled(user, 'Run Until Next Review');

    await screen.findByText(/Checkpoint retained\. The post-mutation preview is unavailable/i);
    expect(useEditorStore.getState().document?.layers[0]?.visible).toBe(false);
    expect(screen.getByRole('button', { name: 'Prepare Recovery Preview' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Run Until Next Review' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Stop Procedure' }) as HTMLButtonElement).disabled).toBe(false);
    expect(acquireExecutionLease).toHaveBeenCalledTimes(1);
    expect(companionTurn).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Stop Procedure' }));
    await screen.findByText('Stopped. Any applied local edits remain undoable.');
    expect(useEditorStore.getState().document?.layers[0]?.visible).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('routes V3 imports to the provider-free local audit workspace and fails closed before role binding', async () => {
    const user = userEvent.setup();
    renderWorkspace();

    await admitWithPaste(user, v3Procedure);

    await screen.findByText('Reviewed Procedure V3');
    const workspace = screen.getByLabelText('Reviewed Procedure');
    expect(workspace.getAttribute('data-agent-procedure-v3-status')).toBe('binding');
    expect((screen.getByRole('button', { name: /Run Until Next Review/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Clear Procedure' })).toBeTruthy();
    await waitFor(() => expect(companionTurn).not.toHaveBeenCalled());
  });

  it('unwraps an agent-procedure-envelope-v1 file through the unchanged dispatcher, and rejects one tampered after its digest was minted', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    const { digestAgentProcedureV3, parseAgentProcedureV3 } = await import(
      '@/lib/automation/procedure/agentProcedureV3'
    );
    const parsed = parseAgentProcedureV3(v3Procedure as never);
    expect(parsed).not.toBeNull();
    const digest = await digestAgentProcedureV3(parsed!);
    const envelope = {
      version: 'agent-procedure-envelope-v1',
      sourceDigest: digest,
      manifest: { claimed: true },
      procedure: v3Procedure,
    };

    await admitWithPaste(user, envelope);
    await screen.findByText('Reviewed Procedure V3');
    await waitFor(() => expect(companionTurn).not.toHaveBeenCalled());
    cleanup();

    renderWorkspace();
    const tampered = {
      ...envelope,
      procedure: { ...v3Procedure, body: [{ ...v3Procedure.body[0]!, args: { visible: false } }] },
    };
    await admitWithPaste(user, tampered);
    await screen.findByText(/Procedure import was rejected: digest-mismatch\./i);
  });

  it('reclaims a pending V3 lease when unmounted during deferred permit consumption', async () => {
    const user = userEvent.setup();
    const document = createBlankDocument(32, 24, 'Deferred permit');
    installLocalStatus(document);
    const { acquireExecutionLease, release, detach, settle, snapshotComposite } = renderWorkspace();
    await admitWithPaste(user, v3Procedure);
    await screen.findByText('Reviewed Procedure V3');
    const select = await screen.findByLabelText('Bind Subject');
    await user.selectOptions(select, (select as HTMLSelectElement).options[1]!.value);
    await clickWhenEnabled(user, 'Bind Roles');
    await screen.findByText(/Roles bound to exact local layers/i);
    await clickWhenEnabled(user, 'Prepare Exact Preview');
    await waitFor(() => expect(snapshotComposite).toHaveBeenCalled());
    deferredV3Permit.enabled = true;
    const warning = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await clickWhenEnabled(user, 'Run Until Next Review');
    await waitFor(() => expect(acquireExecutionLease).toHaveBeenCalledTimes(1));
    cleanup();
    deferredV3Permit.resolve?.();
    await Promise.resolve(); await Promise.resolve();
    expect(detach).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith('idle');
    expect(useEditorStore.getState().document).toBe(document);
    expect(warning).not.toHaveBeenCalled();
    warning.mockRestore();
  });
});
