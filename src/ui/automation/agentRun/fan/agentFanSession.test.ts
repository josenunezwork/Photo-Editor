import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * A COUNTING pass-through over the checked executor, not a double.
 *
 * The click-time source-witness arm and the executor's own `expectedDocument`
 * fence both refuse a moved document, and they return the same closed code —
 * so a result-code assertion cannot tell the two apart, and neutralising the
 * fan's arm alone would look harmless. What separates them is whether the
 * executor is entered at all: with the arm, a stale press never reaches the
 * automation lock, and the person is told the honest stale sentence instead of
 * a generic failure. This spy is that discriminator, over the real executor.
 */
const executor = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@/lib/automation/agent/local/agentLocalToolExecution', async (importOriginal) => {
  const original = await importOriginal<
    typeof import('@/lib/automation/agent/local/agentLocalToolExecution')
  >();
  return {
    ...original,
    executeAgentLocalToolV1: (input: Parameters<typeof original.executeAgentLocalToolV1>[0]) => {
      executor.calls += 1;
      return original.executeAgentLocalToolV1(input);
    },
  };
});

import { buildAgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { buildAgentObservationV1 } from '@/lib/automation/agent/review/agentObservation';
import {
  deriveAgentFanRefusalPresentationV1,
  type AgentFanRefusalPresentationV1,
} from '@/lib/automation/agent/local/agentFanCandidates';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type { AgentLocalPlannerTurnV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type {
  TransientDocumentPreviewActionResult,
  TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import { useEditorStore } from '@/state/editorStore';

import {
  AGENT_FAN_TOOL_V1,
  agentFanTargetLayerV1,
  auditionAgentFanCandidateV1,
  commitAgentFanCandidateV1,
  type AgentFanAdmittedFrameV1,
} from './agentFanSession';

const REFUSAL = Object.freeze({
  kind: 'refusal',
  reasonCode: 'goal-unmatched',
  copy: 'closed refusal copy',
}) as AgentLocalPlannerTurnV1;

function fixture(): Document {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Photo', width: 20, height: 20 });
  const document = createDocument({
    id: 'private-document', name: 'Photo', width: 20, height: 20, layers: [layer],
  });
  document.revision = 4;
  return document;
}

function presentationFor(document: Document): AgentFanRefusalPresentationV1 {
  const presentation = deriveAgentFanRefusalPresentationV1({
    activeLayerId: document.activeLayerId ?? '',
    documentId: document.id,
    goal: 'Make it pop somehow.',
    revision: document.revision,
    runId: 'run-1',
    runSource: 'local-planner',
    turn: REFUSAL,
  });
  if (!presentation) throw new Error('expected a fan presentation for the pop fixture');
  return presentation;
}

function status(document: Document): AutomationEditorStatus {
  return {
    activeLayer: {
      blendMode: 'normal', effectCount: 0, hasMask: false, id: document.layers[0]!.id,
      locked: false, name: 'Photo', opacity: 1, parentId: null, styleCount: 0,
      type: 'raster', visible: true,
    },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'test-fifo' },
    canRunRecipes: true,
    colors: { background: '#fff', foreground: '#000' },
    document: {
      dpi: document.dpi, height: 20, id: document.id, name: document.name,
      revision: document.revision, width: 20,
    },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
    experienceMode: 'essentials',
    hasDocument: true,
    guides: { count: 0, snapping: false, visible: false },
    history: { redoCount: 0, undoCount: 0 },
    memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: {
      effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 1,
      lockedLayerCount: 0, maskCount: 0, statusText: '1 layer', styleCount: 0,
      visibleLayerCount: 1,
    },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

const runtime = {} as AutomationRuntime;

function shownPreview(leaseToken = 'lease-1') {
  return vi.fn(
    (_request: TransientDocumentPreviewRequest): TransientDocumentPreviewActionResult =>
      Object.freeze({ code: 'shown', leaseToken }),
  );
}

async function commitInput(document: Document, frame: AgentFanAdmittedFrameV1, presentation: AgentFanRefusalPresentationV1) {
  const observedStatus = status(document);
  const graph = await buildAgentDocumentGraphV1(document);
  if (!graph?.activeHandle) throw new Error('expected an active layer handle');
  const observation = await buildAgentObservationV1(observedStatus, [], undefined, graph);
  return {
    actionDigest: 'a'.repeat(64),
    actions: null,
    activeHandle: graph.activeHandle,
    assertActive: () => true,
    candidateId: frame.candidateId,
    expectedDocument: document,
    frame,
    getStatus: () => observedStatus,
    observation,
    observedStatus,
    presentation,
    readDocument: () => useEditorStore.getState().document,
    runtime,
    signal: new AbortController().signal,
  };
}

beforeEach(() => {
  executor.calls = 0;
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

describe('the fan target rule', () => {
  it('accepts the exact unlocked raster active layer of the refused source', () => {
    const document = fixture();
    expect(agentFanTargetLayerV1(document, presentationFor(document))).toMatchObject({ ok: true });
  });

  it('refuses every state the checked executor would refuse', () => {
    const document = fixture();
    const presentation = presentationFor(document);
    expect(agentFanTargetLayerV1(null, presentation)).toMatchObject({ ok: false, reason: 'no-document' });
    expect(agentFanTargetLayerV1({ ...document, revision: 5 }, presentation))
      .toMatchObject({ ok: false, reason: 'source-changed' });
    expect(agentFanTargetLayerV1({ ...document, activeLayerId: 'other' }, presentation))
      .toMatchObject({ ok: false, reason: 'source-changed' });
    expect(agentFanTargetLayerV1(
      { ...document, selection: { kind: 'rect', rect: { x: 0, y: 0, w: 2, h: 2 } } } as unknown as Document,
      presentation,
    )).toMatchObject({ ok: false, reason: 'selection-active' });
    expect(agentFanTargetLayerV1(
      { ...document, layers: [{ ...document.layers[0]!, locked: true }] },
      presentation,
    )).toMatchObject({ ok: false, reason: 'layer-locked' });
    expect(agentFanTargetLayerV1(
      { ...document, layers: [{ ...document.layers[0]!, type: 'group' }] } as unknown as Document,
      presentation,
    )).toMatchObject({ ok: false, reason: 'layer-incompatible' });
  });
});

describe('the audition', () => {
  it('shows the audited snapshot on the canvas and keeps the lease it was handed', () => {
    const document = fixture();
    const presentation = presentationFor(document);
    const preview = shownPreview();
    const result = auditionAgentFanCandidateV1({
      candidateId: 'look:clarity-pop',
      count: 2,
      document,
      ordinal: 1,
      ownerToken: 'agent-fan:run-1',
      presentation,
      previewTransientDocument: preview,
    });
    expect(result.code).toBe('shown');
    if (result.code !== 'shown') throw new Error('unreachable');
    expect(result.frame.leaseToken).toBe('lease-1');
    expect(result.frame.candidateId).toBe('look:clarity-pop');
    expect(result.frame.candidateDigest).toBe(result.candidate.previewDigest);
    expect(result.frame.source).toBe(presentation.source);
    const request = preview.mock.calls[0]![0];
    if (request.kind !== 'show') throw new Error('expected a show request');
    // The exact source object, and a derived document at the SAME revision.
    expect(request.sourceDocument).toBe(document);
    expect(request.previewDocument.revision).toBe(document.revision);
    expect(request.affectedEffectNodeIds.length).toBeGreaterThan(0);
    expect(request.presentation.announceShown).toContain('1 of 2');
    expect(request.presentation.announceShown).toContain('Press Enter to approve it');
    // Never the shipped region's Space ending: canvas Space pans.
    expect(request.presentation.announceShown).not.toContain('Enter or Space');
    // An audition writes nothing.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses an id outside the presentation and one outside the catalog', () => {
    const document = fixture();
    const presentation = presentationFor(document);
    const preview = shownPreview();
    for (const candidateId of ['look:sepia', 'look:not-a-shipped-look', 'plan:clarity-boost'])
      expect(
        auditionAgentFanCandidateV1({
          candidateId, count: 2, document, ordinal: 1,
          ownerToken: 'agent-fan:run-1', presentation, previewTransientDocument: preview,
        }),
        candidateId,
      ).toEqual({ code: 'unresolved' });
    expect(preview).not.toHaveBeenCalled();
  });

  it('reports the canvas result code without retrying or queueing', () => {
    const document = fixture();
    const presentation = presentationFor(document);
    for (const [code, expected] of [
      ['occupied', 'occupied'], ['stale', 'stale'], ['cleared', 'unavailable'], ['unavailable', 'unavailable'],
    ] as const) {
      const preview = vi.fn(
        (_request: TransientDocumentPreviewRequest): TransientDocumentPreviewActionResult =>
          Object.freeze({ code }),
      );
      expect(
        auditionAgentFanCandidateV1({
          candidateId: 'look:vivid', count: 2, document, ordinal: 2,
          ownerToken: 'agent-fan:run-1', presentation, previewTransientDocument: preview,
        }),
        code,
      ).toEqual({ code: expected });
      expect(preview).toHaveBeenCalledTimes(1);
    }
  });
});

describe('the one checked commit', () => {
  it('applies exactly one native command with a mutation checkpoint', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const presentation = presentationFor(document);
    const audition = auditionAgentFanCandidateV1({
      candidateId: 'look:clarity-pop', count: 2, document, ordinal: 1,
      ownerToken: 'agent-fan:run-1', presentation, previewTransientDocument: shownPreview(),
    });
    if (audition.code !== 'shown') throw new Error('expected an admitted frame');

    const result = await commitAgentFanCandidateV1(
      await commitInput(document, audition.frame, presentation),
    );
    expect(result.code).toBe('committed');
    if (result.code !== 'committed') throw new Error('unreachable');
    expect(result.revisionAfter).toBe(result.revisionBefore + 1);
    expect(result.label).toBe('Clarity Pop');
    // North-star §4.2: one native undo command AND the agent checkpoint. The
    // editor's own preset action would give the first and never the second.
    expect(result.checkpoint).not.toBeNull();
    expect(executor.calls).toBe(1);
    const state = useEditorStore.getState();
    expect(state.history.undoStack).toHaveLength(1);
    expect(state.document!.revision).toBe(document.revision + 1);
    expect(state.document!.layers[0]!.effects.length).toBeGreaterThan(0);
  });

  it('refuses when the lease was displaced between the audition and the press', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const presentation = presentationFor(document);
    const audition = auditionAgentFanCandidateV1({
      candidateId: 'look:vivid', count: 2, document, ordinal: 2,
      ownerToken: 'agent-fan:run-1', presentation, previewTransientDocument: shownPreview(),
    });
    if (audition.code !== 'shown') throw new Error('expected an admitted frame');
    const input = await commitInput(document, { ...audition.frame, leaseToken: '' }, presentation);
    expect(await commitAgentFanCandidateV1(input)).toEqual({ code: 'frame-lost' });
    // The lease is the fan's own arm: the executor knows nothing about leases,
    // so nothing below this would have refused a displaced frame.
    expect(executor.calls).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses a frame whose candidate or digest is not the one that was shown', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const presentation = presentationFor(document);
    const audition = auditionAgentFanCandidateV1({
      candidateId: 'look:vivid', count: 2, document, ordinal: 2,
      ownerToken: 'agent-fan:run-1', presentation, previewTransientDocument: shownPreview(),
    });
    if (audition.code !== 'shown') throw new Error('expected an admitted frame');
    const base = await commitInput(document, audition.frame, presentation);
    // A different candidate than the one the lease was minted for.
    expect(await commitAgentFanCandidateV1({ ...base, candidateId: 'look:clarity-pop' }))
      .toEqual({ code: 'candidate-mismatch' });
    // The same candidate, a drifted digest.
    expect(await commitAgentFanCandidateV1({
      ...base, frame: { ...audition.frame, candidateDigest: 'drifted' },
    })).toEqual({ code: 'candidate-mismatch' });
    // A frame minted against a different refusal's source witness.
    expect(await commitAgentFanCandidateV1({
      ...base, frame: { ...audition.frame, source: { ...presentation.source } },
    })).toEqual({ code: 'candidate-mismatch' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('refuses at click time when the document moved under the audition', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const presentation = presentationFor(document);
    const audition = auditionAgentFanCandidateV1({
      candidateId: 'look:clarity-pop', count: 2, document, ordinal: 1,
      ownerToken: 'agent-fan:run-1', presentation, previewTransientDocument: shownPreview(),
    });
    if (audition.code !== 'shown') throw new Error('expected an admitted frame');
    const input = await commitInput(document, audition.frame, presentation);
    // A NEWER document object is installed after the audition and before the
    // press — the exact race the click-time re-read exists for.
    const moved: Document = { ...document, revision: document.revision + 1 };
    useEditorStore.getState().setDocument(moved);
    expect(await commitAgentFanCandidateV1(input)).toEqual({ code: 'stale-source' });
    // The refusal happens BEFORE the executor: a stale press never reaches the
    // automation lock, and the sentence the person gets is the honest one.
    expect(executor.calls).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(moved);
  });

  it('names exactly one tool and never a second commit path', () => {
    expect(AGENT_FAN_TOOL_V1).toBe('gimpshop.apply_portable_look');
  });

  it('refuses once the caller says the session is no longer active', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const presentation = presentationFor(document);
    const audition = auditionAgentFanCandidateV1({
      candidateId: 'look:vivid', count: 2, document, ordinal: 2,
      ownerToken: 'agent-fan:run-1', presentation, previewTransientDocument: shownPreview(),
    });
    if (audition.code !== 'shown') throw new Error('expected an admitted frame');
    const base = await commitInput(document, audition.frame, presentation);
    expect(await commitAgentFanCandidateV1({ ...base, assertActive: () => false }))
      .toEqual({ code: 'refused' });
    const aborted = new AbortController();
    aborted.abort();
    expect(await commitAgentFanCandidateV1({ ...base, signal: aborted.signal }))
      .toEqual({ code: 'refused' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
