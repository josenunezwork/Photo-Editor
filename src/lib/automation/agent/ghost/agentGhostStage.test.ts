import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { AutomationDocumentLease } from '@/lib/automation/agent/canvasPort';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import {
  previewAgentGhostPlanV1,
  type AgentGhostStageProposalV1,
} from './agentGhostPlan';
import {
  AGENT_GHOST_MAX_STEPS_V1,
  AGENT_GHOST_RENDER_BUDGET_MS_V1,
  inspectAgentGhostStageDeviceV1,
  inspectAgentGhostStageOfferV1,
  readAgentGhostStageHandoffV1,
  recordAgentGhostRenderDurationV1,
  resetAgentGhostStageSessionV1,
  stageAgentGhostPlanV1,
  type AgentGhostStageOptionsV1,
  type AgentGhostStageRuntimeV1,
} from './agentGhostStage';

let gateSequence = 0;

const providerBoundary = vi.hoisted(() => ({ requestTurn: vi.fn() }));

vi.mock('../agentProvider' + 'Turn', () => ({
  ['runAgentProvider' + 'TurnV1']: providerBoundary.requestTurn,
}));

function fixture(width = 20, height = 20) {
  const layer = createRasterLayer({
    id: 'ghost-layer',
    name: 'Ghost source',
    width,
    height,
  });
  const document = createDocument({
    activeLayerId: layer.id,
    height,
    id: 'ghost-document',
    layers: [layer],
    name: 'Ghost document',
    width,
  });
  document.revision = 4;
  return document;
}

function adjustmentSteps(count = 3): readonly AgentGhostStageProposalV1[] {
  return Object.freeze(
    Array.from({ length: count }, (_, index) =>
      Object.freeze({
        planIndex: index + 1,
        proposal: Object.freeze({
          kind: 'tool-call' as const,
          tool: 'gimpshop.add_adjustment' as const,
          args: Object.freeze({
            action: 'add' as const,
            target: 'document' as const,
            op: 'exposure' as const,
            params: Object.freeze({ exposure: (index + 1) / 10 }),
          }),
        }),
      }),
    ),
  );
}

function automationStatus(): AutomationEditorStatus {
  return {
    activeLayer: {
      blendMode: 'normal',
      effectCount: 0,
      hasMask: false,
      id: 'private-layer-id',
      locked: false,
      name: 'Private Layer Name',
      opacity: 1,
      parentId: null,
      styleCount: 0,
      type: 'raster',
      visible: true,
    },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'web-locks' },
    canRunRecipes: true,
    colors: { background: '#000000', foreground: '#ffffff' },
    experienceMode: 'pro',
    effectComparison: {
      active: false,
      enabled: false,
      peek: false,
      split: 0.5,
    },
    document: {
      dpi: 72,
      height: 20,
      id: 'ghost-document',
      name: 'Ghost document',
      revision: 4,
      width: 20,
    },
    hasDocument: true,
    history: { redoCount: 0, undoCount: 0 },
    guides: { count: 0, snapping: true, visible: true },
    memory: { bytes: 1_600, label: '1.6 kB' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: {
      effectCount: 0,
      groupCount: 0,
      hiddenLayerCount: 0,
      layerCount: 1,
      lockedLayerCount: 0,
      maskCount: 0,
      statusText: '1 layer',
      styleCount: 0,
      visibleLayerCount: 1,
    },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

const HANDOFF = Object.freeze({
  actionDigest: 'a'.repeat(64),
  goalDigest: 'b'.repeat(64),
  plannerVersion: 'agent-local-planner-v1' as const,
  stagingDigest: 'c'.repeat(64),
  syntheticRunId: 'ghost-warm-vintage-bbbbbbbbbbbbbbbb',
});

const CAPTURE_LIMITS = Object.freeze({
  maxBytes: 350_000,
  maxEdge: 512,
  minEdge: 64,
});

interface RuntimeOptions {
  readonly clock?: readonly number[];
  readonly restore?: boolean;
}

function runtime(options: RuntimeOptions = {}) {
  let branches = 0;
  let snapshots = 0;
  let generation = 7;
  let clockIndex = 0;
  const documents: Array<ReturnType<typeof fixture>> = [];
  gateSequence += 1;
  const gate = new AutomationExecutionGate({
    fallbackMode: 'test-fifo',
    lockName: `ghost-stage-test-${gateSequence}`,
  });
  const mapProposal = vi.fn(
    (step: AgentGhostStageProposalV1, document: ReturnType<typeof fixture>) => {
      documents.push(document);
      if (step.proposal.tool === 'gimpshop.manage_effect')
        return {
          family: 'manage-effect' as const,
          documentBinding: {
            documentId: document.id,
            revision: document.revision,
          },
          layerBinding: null,
          proposal: step.proposal.args,
        };
      if (step.proposal.tool !== 'gimpshop.add_adjustment') return null;
      return {
        family: 'add-adjustment' as const,
        documentBinding: {
          documentId: document.id,
          revision: document.revision,
        },
        layerBinding: null,
        proposal: step.proposal.args,
      };
    },
  );
  const actions: AgentGhostStageRuntimeV1['actions'] = {
    snapshotComposite: vi.fn(async () => {
      snapshots += 1;
      return {
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
        dataUrl: '',
        height: 16,
        sourceHeight: 20,
        sourceWidth: 20,
        width: 16,
      };
    }),
    withRevertedDocumentState: async <T,>(
      work: (lease: AutomationDocumentLease) => Promise<T>,
    ): Promise<T> => {
      branches += 1;
      const state = useEditorStore.getState();
      try {
        return await work({} as AutomationDocumentLease);
      } finally {
        if (options.restore !== false)
          useEditorStore.setState({
            document: state.document,
            history: state.history,
          });
      }
    },
  };
  const subject: AgentGhostStageRuntimeV1 = {
    actions,
    gate,
    readGeneration: () => generation,
  };
  return {
    branches: () => branches,
    documents,
    makeStale: () => {
      generation += 1;
    },
    mapProposal,
    now: () => options.clock?.[clockIndex++] ?? 0,
    snapshots: () => snapshots,
    subject,
  };
}

function stageOptions(
  subject: ReturnType<typeof runtime>,
  signal?: AbortSignal,
): AgentGhostStageOptionsV1 {
  return {
    captureLimits: CAPTURE_LIMITS,
    handoff: HANDOFF,
    mapProposal: subject.mapProposal,
    now: subject.now,
    ...(signal ? { signal } : {}),
  };
}

beforeEach(() => {
  resetAgentGhostStageSessionV1();
  providerBoundary.requestTurn.mockReset();
  useEditorStore.getState().setDocument(null);
});

describe('agent ghost stage', () => {
  it('stages three real checked edits in one branch, rebinds each revision, snapshots once, and restores exactly', async () => {
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const history = useEditorStore.getState().history;
    const subject = runtime({ clock: [10, 10, 35, 35] });

    const outcome = await stageAgentGhostPlanV1(
      subject.subject,
      adjustmentSteps(),
      stageOptions(subject),
    );

    expect(outcome).toMatchObject({
      code: 'previewed',
      committed: false,
      isolationDurationMs: 25,
      renderDurationMs: 25,
      sourceRevision: 4,
    });
    expect(subject.branches()).toBe(1);
    expect(subject.snapshots()).toBe(1);
    expect(subject.documents.slice(3).map(({ revision }) => revision)).toEqual([
      4, 5, 6,
    ]);
    expect(new Set(subject.documents.slice(3)).size).toBe(3);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(history);
    expect(subject.subject.readGeneration()).toBe(7);
    expect(source.revision).toBe(4);
    expect(source.layers).toHaveLength(1);
    if (outcome.code !== 'previewed') throw new Error('expected preview');
    const handedOff = readAgentGhostStageHandoffV1(outcome.handoff);
    expect(handedOff?.preview.bytes).toEqual(outcome.preview.bytes);
    expect(handedOff?.preview).not.toBe(outcome.preview);
    expect(
      readAgentGhostStageHandoffV1({
        ...outcome.handoff,
        goalDigest: 'd'.repeat(64),
      }),
    ).toBeNull();
  });

  it('refuses a non-previewable plan whole before opening a branch', async () => {
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    const steps: readonly AgentGhostStageProposalV1[] = [
      {
        planIndex: 1,
        proposal: {
          kind: 'tool-call',
          tool: 'gimpshop.manage_selection',
          args: { action: 'select-all' },
        },
      },
      ...adjustmentSteps(1),
    ];

    await expect(
      stageAgentGhostPlanV1(subject.subject, steps, stageOptions(subject)),
    ).resolves.toEqual({
      code: 'plan-not-fully-previewable',
      stepIndex: 0,
      tool: 'gimpshop.manage_selection',
    });
    expect(subject.branches()).toBe(0);
    expect(subject.snapshots()).toBe(0);
  });

  it('fails at step one through the real executor when every branch step reuses the source binding', async () => {
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    const sourceOnlyMapper = (
      step: AgentGhostStageProposalV1,
      _document: ReturnType<typeof fixture>,
    ) => subject.mapProposal(step, source);

    await expect(
      stageAgentGhostPlanV1(subject.subject, adjustmentSteps(), {
        ...stageOptions(subject),
        mapProposal: sourceOnlyMapper,
      }),
    ).resolves.toEqual({
      code: 'step-not-applicable',
      detail: 'revision-changed',
      stepIndex: 1,
    });
    expect(subject.branches()).toBe(1);
    expect(subject.snapshots()).toBe(0);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('fails closed when the branch does not restore exact document and history identity', async () => {
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime({ restore: false });

    await expect(
      stageAgentGhostPlanV1(
        subject.subject,
        adjustmentSteps(),
        stageOptions(subject),
      ),
    ).resolves.toEqual({ code: 'restore-mismatch' });
    expect(useEditorStore.getState().document).not.toBe(source);
  });

  it('waits for restoration before resolving a mid-stage abort', async () => {
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const history = useEditorStore.getState().history;
    const controller = new AbortController();
    const subject = runtime();
    vi.mocked(subject.subject.actions.snapshotComposite).mockImplementationOnce(
      async () => {
        controller.abort();
        return {
          blob: new Blob([new Uint8Array([1])], { type: 'image/png' }),
          dataUrl: '',
          height: 1,
          sourceHeight: 20,
          sourceWidth: 20,
          width: 1,
        };
      },
    );

    await expect(
      stageAgentGhostPlanV1(
        subject.subject,
        adjustmentSteps(),
        stageOptions(subject, controller.signal),
      ),
    ).resolves.toEqual({ code: 'cancelled' });
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('records a slow render and withdraws later offers for the session', () => {
    const source = fixture();
    recordAgentGhostRenderDurationV1(
      AGENT_GHOST_RENDER_BUDGET_MS_V1 + 1,
    );

    expect(inspectAgentGhostStageDeviceV1()).toEqual({
      lastDurationMs: AGENT_GHOST_RENDER_BUDGET_MS_V1 + 1,
      slow: true,
    });
    expect(inspectAgentGhostStageOfferV1(source, adjustmentSteps(1))).toEqual({
      code: 'slow-device',
      copy:
        'Ghost preview is off on this device — the last one took too long.',
    });
    expect(agentGhostOfferCode(source)).toBe('slow-device');
  });

  it('withholds the offer over the exact source-size and plan-step bounds', () => {
    expect(
      inspectAgentGhostStageOfferV1(fixture(6_001, 4_000), adjustmentSteps(1)),
    ).toMatchObject({ code: 'source-too-large', maxMegapixels: 24 });
    expect(
      inspectAgentGhostStageOfferV1(
        fixture(),
        adjustmentSteps(AGENT_GHOST_MAX_STEPS_V1 + 1),
      ),
    ).toMatchObject({
      code: 'plan-too-long',
      maxSteps: AGENT_GHOST_MAX_STEPS_V1,
    });
  });

  it('detects a generation change as a restoration mismatch', async () => {
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    vi.mocked(subject.subject.actions.snapshotComposite).mockImplementationOnce(
      async () => {
        subject.makeStale();
        return {
          blob: new Blob([new Uint8Array([1])], { type: 'image/png' }),
          dataUrl: '',
          height: 1,
          sourceHeight: 20,
          sourceWidth: 20,
          width: 1,
        };
      },
    );

    await expect(
      stageAgentGhostPlanV1(
        subject.subject,
        adjustmentSteps(1),
        stageOptions(subject),
      ),
    ).resolves.toEqual({ code: 'restore-mismatch' });
  });

  it('does not touch fetch while staging the complete plan', async () => {
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await stageAgentGhostPlanV1(
      subject.subject,
      adjustmentSteps(1),
      stageOptions(subject),
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('keeps a full local plan and stage cycle behind both outbound boundaries', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const source = fixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    try {
      const plan = await previewAgentGhostPlanV1({
        budget: AGENT_RUN_OPERATIONAL_BUDGET,
        goal: 'Give this a warm vintage look.',
        status: automationStatus(),
      });
      if (plan.kind !== 'storyboard') throw new Error('expected storyboard');

      await expect(
        stageAgentGhostPlanV1(
          subject.subject,
          plan.stagingProposals,
          stageOptions(subject),
        ),
      ).resolves.toMatchObject({ code: 'previewed', committed: false });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(providerBoundary.requestTurn).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

function agentGhostOfferCode(
  document: ReturnType<typeof fixture>,
): ReturnType<typeof inspectAgentGhostStageOfferV1>['code'] {
  return inspectAgentGhostStageOfferV1(document, adjustmentSteps(1)).code;
}
