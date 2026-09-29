import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { useEditorStore } from '@/state/editorStore';

import { parseAgentSetLayerPropertiesV1, type AgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import type { AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import type { AgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';

import {
  createProposalPreviewCoordinator,
  deriveProposalStrengthVariants,
  fingerprintProposalStrengthSourceV2,
  previewImageDataUrl,
  proposalStrengthContinuousEligibleV2,
  proposalStrengthFixedEligibleV1,
  proposalStrengthVariantMatchesSource,
  PROPOSAL_PREVIEW_MAX_BYTES,
  PROPOSAL_PREVIEW_REJECTED_FAMILIES,
  PROPOSAL_STRENGTH_MAX_PERMILLE_V2,
  PROPOSAL_STRENGTH_MAX_REQUESTED_VARIANTS_V2,
  PROPOSAL_STRENGTH_MIN_PERMILLE_V2,
  PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2,
  PROPOSAL_STRENGTH_VARIANT_MAX_TOTAL_BYTES,
  PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT,
  type AgentProposalPreviewRequestV1,
  type ProposalPreviewableRequestV1,
} from './proposalPreviewCoordinator';

let gateSequence = 0;

/** Real (test-fifo) gate, instrumented so tests can count transient commits. */
class CountingGate extends AutomationExecutionGate {
  acquisitions = 0;

  constructor() {
    gateSequence += 1;
    super({ fallbackMode: 'test-fifo', lockName: `proposal-preview-test-${gateSequence}` });
  }

  override async runExclusive<T>(
    work: () => Promise<T> | T,
    options: { signal?: AbortSignal } = {},
  ): Promise<T> {
    this.acquisitions += 1;
    return super.runExclusive(work, options);
  }
}

function documentFixture() {
  const layer = createRasterLayer({ id: 'proposal-layer', name: 'Proposal', width: 20, height: 20 });
  const document = createDocument({ id: 'proposal-document', name: 'Proposal', width: 20, height: 20, layers: [layer], activeLayerId: layer.id });
  document.revision = 4;
  return document;
}

interface RuntimeOptions {
  readonly snapshotBytes?: number;
  readonly failSnapshot?: boolean;
  readonly skipRestore?: boolean;
  readonly onSnapshot?: () => void;
}

function runtime(options: RuntimeOptions = {}) {
  let generation = 7;
  let branches = 0;
  let restores = 0;
  let snapshots = 0;
  let liveBranches = 0;
  let maxLiveBranches = 0;
  const gate = new CountingGate();
  return {
    actions: {
      snapshotComposite: async () => {
        snapshots += 1;
        options.onSnapshot?.();
        if (options.failSnapshot) throw new Error('capture failed');
        const current = useEditorStore.getState().document;
        if (!current) return null;
        return {
          blob: new Blob([new Uint8Array(options.snapshotBytes ?? 5)], { type: 'image/png' }),
          dataUrl: '',
          height: 16,
          sourceHeight: 20,
          sourceWidth: 20,
          width: 16,
        };
      },
      withRevertedDocumentState: async <T,>(work: (lease: never) => Promise<T>) => {
        branches += 1;
        liveBranches += 1;
        maxLiveBranches = Math.max(maxLiveBranches, liveBranches);
        const document = useEditorStore.getState().document;
        const history = useEditorStore.getState().history;
        try {
          return await work(undefined as never);
        } finally {
          liveBranches -= 1;
          if (!options.skipRestore) {
            useEditorStore.setState({ document, history });
            restores += 1;
          }
        }
      },
    },
    gate,
    readGeneration: () => generation,
    branches: () => branches,
    restores: () => restores,
    snapshots: () => snapshots,
    maxLiveBranches: () => maxLiveBranches,
    makeStale: () => { generation += 1; },
  };
}

/**
 * Standard preamble: a live 20×20 document plus a coordinator over an
 * instrumented runtime. Tests whose runtime options must reference the subject
 * or coordinator themselves (dispose/makeStale re-entrancy) stay inline.
 */
function setup(options: RuntimeOptions = {}) {
  const source = documentFixture();
  useEditorStore.getState().setDocument(source);
  const subject = runtime(options);
  const coordinator = createProposalPreviewCoordinator(subject);
  return { source, subject, coordinator };
}

const DOCUMENT_BINDING = Object.freeze({ documentId: 'proposal-document', revision: 4 });
const LAYER_BINDING = Object.freeze({ documentId: 'proposal-document', revision: 4, handle: 'layer-1' });

function opacityProposal(opacityBps: number): ProposalPreviewableRequestV1 {
  return {
    family: 'set-layer-properties',
    layerBinding: LAYER_BINDING,
    proposal: { layer: 'layer-1', opacityBps },
  };
}

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('proposal preview coordinator', () => {
  it('previews a layer-properties proposal as an uncommitted capture and restores the exact prior state', async () => {
    const { source, subject, coordinator } = setup();
    const historyBefore = useEditorStore.getState().history;

    const outcome = await coordinator.requestPreview(opacityProposal(5_000));

    expect(outcome.code).toBe('previewed');
    if (outcome.code !== 'previewed') throw new Error('expected a preview');
    expect(outcome.committed).toBe(false);
    expect(outcome.family).toBe('set-layer-properties');
    expect(outcome.sourceRevision).toBe(4);
    expect(outcome.preview.bytes.byteLength).toBe(5);
    expect(outcome.preview.byteLength).toBe(5);
    expect(outcome.preview.mimeType).toBe('image/png');

    // Byte-exact restoration: the exact same document/history objects are
    // live again and the source object itself was never mutated in place.
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(historyBefore);
    expect(source.revision).toBe(4);
    expect(source.layers[0]?.opacity).toBe(1);
    expect(subject.branches()).toBe(1);
    expect(subject.restores()).toBe(1);
    expect(subject.snapshots()).toBe(1);
  });

  it('previews effect and adjustment proposals through the same disposable branch', async () => {
    const { source, subject, coordinator } = setup();

    const effect = await coordinator.requestPreview({
      family: 'manage-effect',
      documentBinding: DOCUMENT_BINDING,
      layerBinding: LAYER_BINDING,
      proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.1 } },
    });
    const adjustment = await coordinator.requestPreview({
      family: 'add-adjustment',
      documentBinding: DOCUMENT_BINDING,
      layerBinding: LAYER_BINDING,
      proposal: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 1 } },
    });

    expect(effect.code).toBe('previewed');
    expect(adjustment.code).toBe('previewed');
    expect(useEditorStore.getState().document).toBe(source);
    expect(source.layers).toHaveLength(1);
    expect(source.layers[0]?.effects).toHaveLength(0);
    expect(subject.branches()).toBe(2);
    expect(subject.restores()).toBe(2);
  });

  it('consumes no mutation-authority units and mints no history entry, checkpoint, or witness', async () => {
    const { source, subject, coordinator } = setup();

    const outcome = await coordinator.requestPreview(opacityProposal(5_000));

    expect(outcome.code).toBe('previewed');
    // The one gate acquisition is the transient branch commit; nothing about
    // it survives the branch, and no receipt/witness reaches the caller.
    expect(subject.gate.acquisitions).toBe(1);
    expect(Object.prototype.hasOwnProperty.call(outcome, 'receipt')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(outcome, 'revisionAfter')).toBe(false);
    expect((outcome as { committed?: unknown }).committed).toBe(false);
    // No published revision, no reversible command: undo has nothing to undo.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toBe(source);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().document?.revision).toBe(4);
  });

  it('rejects every destructive, selection, spatial, and export family with a closed code before any branch or gate work', async () => {
    const { source, subject, coordinator } = setup();

    for (const family of PROPOSAL_PREVIEW_REJECTED_FAMILIES) {
      const outcome = await coordinator.requestPreview({ family });
      expect(outcome).toEqual({ code: 'family-not-previewable', family });
    }
    const unknown = await coordinator.requestPreview({ family: 'shell-command' } as unknown as AgentProposalPreviewRequestV1);
    expect(unknown).toEqual({ code: 'unknown-family' });

    expect(subject.branches()).toBe(0);
    expect(subject.snapshots()).toBe(0);
    expect(subject.gate.acquisitions).toBe(0);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('fails closed on an invalid proposal without opening a branch', async () => {
    const { subject, coordinator } = setup();

    const outcome = await coordinator.requestPreview({
      family: 'set-layer-properties',
      layerBinding: LAYER_BINDING,
      proposal: { layer: 'layer-1' },
    });

    expect(outcome).toEqual({ code: 'invalid-proposal' });
    expect(subject.branches()).toBe(0);
    expect(subject.gate.acquisitions).toBe(0);
  });

  it("reports the executor's closed detail when the proposal is not applicable, still restoring the branch", async () => {
    const { source, subject, coordinator } = setup();

    // Opacity already 1.0: the checked executor resolves the plan to a no-op.
    const outcome = await coordinator.requestPreview(opacityProposal(10_000));

    expect(outcome).toEqual({ code: 'proposal-not-applicable', detail: 'no-op' });
    expect(subject.branches()).toBe(1);
    expect(subject.restores()).toBe(1);
    expect(subject.snapshots()).toBe(0);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('rejects an oversized capture and keeps the restored state', async () => {
    const { source, subject, coordinator } = setup({ snapshotBytes: PROPOSAL_PREVIEW_MAX_BYTES + 1 });

    const outcome = await coordinator.requestPreview(opacityProposal(5_000));

    expect(outcome).toEqual({ code: 'capture-unavailable' });
    expect(subject.restores()).toBe(1);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('queues concurrent requests strictly serially in FIFO order through one live branch', async () => {
    // Each capture records the transient branch document's applied opacity, so
    // the sequence proves both submission order and one-branch-at-a-time.
    const capturedOpacities: Array<number | undefined> = [];
    const { source, subject, coordinator } = setup({
      onSnapshot: () => capturedOpacities.push(useEditorStore.getState().document?.layers[0]?.opacity),
    });

    const first = coordinator.requestPreview(opacityProposal(5_000));
    const second = coordinator.requestPreview(opacityProposal(2_500));

    const outcomes = await Promise.all([first, second]);
    expect(outcomes.map((outcome) => outcome.code)).toEqual(['previewed', 'previewed']);
    // FIFO: the first submission's branch (opacity 0.5) captures strictly
    // before the second's (0.25), and no two branches ever overlap.
    expect(capturedOpacities).toEqual([0.5, 0.25]);
    expect(subject.maxLiveBranches()).toBe(1);
    expect(subject.branches()).toBe(2);
    expect(subject.restores()).toBe(2);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('dispose mid-preview cancels cooperatively, restores the branch, and drains queued requests', async () => {
    const source = documentFixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime({ onSnapshot: () => coordinator.dispose() });
    const coordinator = createProposalPreviewCoordinator(subject);

    const live = coordinator.requestPreview(opacityProposal(5_000));
    const queued = coordinator.requestPreview(opacityProposal(2_500));

    await expect(live).resolves.toEqual({ code: 'cancelled' });
    await expect(queued).resolves.toEqual({ code: 'cancelled' });
    expect(subject.branches()).toBe(1);
    expect(subject.restores()).toBe(1);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    await expect(coordinator.requestPreview(opacityProposal(5_000))).resolves.toEqual({ code: 'cancelled' });
    expect(subject.branches()).toBe(1);
  });

  it('honors a caller AbortSignal set before the queued request starts', async () => {
    const { subject, coordinator } = setup();
    const controller = new AbortController();
    controller.abort();

    const outcome = await coordinator.requestPreview(opacityProposal(5_000), { signal: controller.signal });

    expect(outcome).toEqual({ code: 'cancelled' });
    expect(subject.branches()).toBe(0);
    expect(subject.gate.acquisitions).toBe(0);
  });

  it('fails closed with restore-mismatch when a branch does not restore the exact prior state', async () => {
    const { coordinator } = setup({ skipRestore: true });

    const outcome = await coordinator.requestPreview(opacityProposal(5_000));

    expect(outcome).toEqual({ code: 'restore-mismatch' });
  });

  it('fails closed with restore-mismatch when the host generation changes across the branch', async () => {
    const source = documentFixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime({ onSnapshot: () => subject.makeStale() });
    const coordinator = createProposalPreviewCoordinator(subject);

    const outcome = await coordinator.requestPreview(opacityProposal(5_000));

    expect(outcome).toEqual({ code: 'restore-mismatch' });
    expect(subject.restores()).toBe(1);
  });

  it('maps a throwing capture to capture-unavailable after proving restoration', async () => {
    const { source, subject, coordinator } = setup({ failSnapshot: true });

    const outcome = await coordinator.requestPreview(opacityProposal(5_000));

    expect(outcome).toEqual({ code: 'capture-unavailable' });
    expect(subject.restores()).toBe(1);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('renders a preview image as a base64 data URL over its exact bytes', () => {
    const bytes = new Uint8Array([1, 2, 3, 250, 251, 252, 0]);
    const url = previewImageDataUrl({
      bytes,
      byteLength: bytes.byteLength,
      height: 1,
      mimeType: 'image/png',
      width: 1,
    });
    expect(url).toBe(`data:image/png;base64,${Buffer.from(bytes).toString('base64')}`);
  });

  it('reports document-missing without a live document', async () => {
    const subject = runtime();
    const coordinator = createProposalPreviewCoordinator(subject);

    const outcome = await coordinator.requestPreview(opacityProposal(5_000));

    expect(outcome).toEqual({ code: 'document-missing' });
    expect(subject.branches()).toBe(0);
  });
});

function adjustmentRequest(params: Record<string, number>): AgentProposalPreviewRequestV1 {
  return {
    family: 'add-adjustment',
    documentBinding: DOCUMENT_BINDING,
    layerBinding: LAYER_BINDING,
    proposal: { action: 'add', target: 'document', op: 'exposure', params },
  };
}

describe('proposal strength presentation admission', () => {
  const layerRequest = (properties: Record<string, unknown>): AgentProposalPreviewRequestV1 => ({
    family: 'set-layer-properties',
    layerBinding: LAYER_BINDING,
    proposal: { layer: 'layer-1', ...properties },
  });
  const effectAction = (action: 'remove' | 'toggle'): AgentProposalPreviewRequestV1 => ({
    family: 'manage-effect',
    documentBinding: DOCUMENT_BINDING,
    layerBinding: LAYER_BINDING,
    proposal: {
      action, target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance',
      ...(action === 'toggle' ? { enabled: false } : {}),
    },
  });
  const cases: readonly (readonly [string, AgentProposalPreviewRequestV1, boolean, boolean])[] = [
    ['opacity', opacityProposal(6_000), true, true],
    ['exposure', adjustmentRequest({ exposure: 2 }), true, true],
    ['numeric effect', effectRequest('vibrance', { vibrance: 0.4 }), true, true],
    ['clamped exposure', adjustmentRequest({ exposure: 8 }), true, true],
    ['one surviving fixed option', opacityProposal(9_999), false, true],
    ['neutral opacity', opacityProposal(10_000), false, false],
    ['neutral exposure', adjustmentRequest({ exposure: 0 }), false, false],
    ['visibility', layerRequest({ visible: false }), false, false],
    ['blend mode', layerRequest({ blendMode: 'multiply' }), false, false],
    ['mixed visibility', layerRequest({ opacityBps: 6_000, visible: true }), true, false],
    ['mixed blend mode', layerRequest({ opacityBps: 6_000, blendMode: 'multiply' }), true, false],
    ['mixed registry boolean', effectRequest('channel-mixer', { rr: 1.5, monochrome: false }), true, false],
    ['mixed registry choice', effectRequest('radial-blur', { amount: 40, mode: 'zoom' }), true, false],
    ['parameterless effect', effectRequest('invert-perceptual', {}), false, false],
    ['remove', effectAction('remove'), false, false],
    ['toggle', effectAction('toggle'), false, false],
    ['invalid proposal', layerRequest({}), false, false],
    ['rejected family', { family: 'export' }, false, false],
    ['unknown family', { family: 'unknown' } as unknown as AgentProposalPreviewRequestV1, false, false],
  ];

  it.each(cases)('keeps %s eligibility aligned with actual derivation', async (_name, request, fixed, continuous) => {
    expect(proposalStrengthFixedEligibleV1(request)).toBe(fixed);
    expect(proposalStrengthContinuousEligibleV2(request)).toBe(continuous);
    const fixedResult = await deriveProposalStrengthVariants(request);
    expect(fixedResult.code === 'derived').toBe(fixed);
    const continuousResult = await deriveProposalStrengthVariants(request, { strengthsPermille: [1_000] });
    expect(continuousResult.code === 'derived').toBe(continuous);
  });
});

describe('proposal strength variants', () => {
  it('scales the proposed delta against registry-neutral baselines, strictly inside validated ranges', async () => {
    const derivation = await deriveProposalStrengthVariants(adjustmentRequest({ exposure: 2 }));

    expect(derivation.code).toBe('derived');
    if (derivation.code !== 'derived') throw new Error('expected derived variants');
    expect(derivation.family).toBe('add-adjustment');
    expect(derivation.variants.map((variant) => variant.scalePercent)).toEqual([...PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT]);
    // exposure default 0, range [-8, 8]: 50%/100%/150% of the +2 delta.
    expect(derivation.variants.map((variant) => (variant.proposal as AgentAddAdjustmentV1).params.exposure)).toEqual([1, 2, 3]);
    expect(derivation.variants.map((variant) => variant.exactValues)).toEqual([
      [{ parameter: 'exposure', label: 'Exposure', value: 1, suffix: ' stops' }],
      [{ parameter: 'exposure', label: 'Exposure', value: 2, suffix: ' stops' }],
      [{ parameter: 'exposure', label: 'Exposure', value: 3, suffix: ' stops' }],
    ]);
    for (const variant of derivation.variants) {
      expect(variant.family).toBe('add-adjustment');
      // The concrete proposal is the exact object its preview request carries.
      expect((variant.request as { proposal: unknown }).proposal).toBe(variant.proposal);
      expect((variant.request as { documentBinding: unknown }).documentBinding).toBe(DOCUMENT_BINDING);
    }
  });

  it('clamps out-of-range scales to the parameter bound and skips the resulting duplicate variant', async () => {
    const derivation = await deriveProposalStrengthVariants(adjustmentRequest({ exposure: 8 }));

    expect(derivation.code).toBe('derived');
    if (derivation.code !== 'derived') throw new Error('expected derived variants');
    // 150% of +8 clamps back onto the 100% variant, so only two survive.
    expect(derivation.variants.map((variant) => variant.scalePercent)).toEqual([50, 100]);
    expect(derivation.variants.map((variant) => (variant.proposal as AgentAddAdjustmentV1).params.exposure)).toEqual([4, 8]);
  });

  it('scales layer-opacity deltas against fully opaque and manage-effect params against their defaults', async () => {
    const opacity = await deriveProposalStrengthVariants(opacityProposal(6_000));
    expect(opacity.code).toBe('derived');
    if (opacity.code !== 'derived') throw new Error('expected derived variants');
    // Delta from 10000 bps: -4000 → 50% -2000, 100% -4000, 150% -6000.
    expect(opacity.variants.map((variant) => (variant.proposal as AgentSetLayerPropertiesV1).opacityBps)).toEqual([8_000, 6_000, 4_000]);
    expect(opacity.variants.map((variant) => variant.exactValues[0])).toEqual([
      { parameter: 'opacityBps', label: 'Opacity', value: 80, suffix: '%' },
      { parameter: 'opacityBps', label: 'Opacity', value: 60, suffix: '%' },
      { parameter: 'opacityBps', label: 'Opacity', value: 40, suffix: '%' },
    ]);

    const effect = await deriveProposalStrengthVariants({
      family: 'manage-effect',
      documentBinding: DOCUMENT_BINDING,
      layerBinding: LAYER_BINDING,
      proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.4 } },
    });
    expect(effect.code).toBe('derived');
    if (effect.code !== 'derived') throw new Error('expected derived variants');
    expect(effect.variants.map((variant) => (variant.proposal as AgentManageEffectV1).params?.vibrance)).toEqual([0.2, 0.4, 0.6]);
  });

  it('admits only non-neutral magnitude-pure continuous strength sources', () => {
    expect(proposalStrengthContinuousEligibleV2(opacityProposal(6_000))).toBe(true);
    expect(proposalStrengthContinuousEligibleV2(adjustmentRequest({ exposure: 0.5 }))).toBe(true);
    expect(proposalStrengthContinuousEligibleV2({
      family: 'set-layer-properties', layerBinding: LAYER_BINDING,
      proposal: { layer: 'layer-1', visible: false },
    })).toBe(false);
    expect(proposalStrengthContinuousEligibleV2({
      family: 'set-layer-properties', layerBinding: LAYER_BINDING,
      proposal: { layer: 'layer-1', opacityBps: 10_000 },
    })).toBe(false);
  });

  it('skips variants that collapse to the identity edit and fails closed when nothing scalable remains', async () => {
    // Zero delta on every scalable field: all scales collapse to identity.
    await expect(deriveProposalStrengthVariants(adjustmentRequest({ exposure: 0 }))).resolves.toEqual({ code: 'no-scalable-delta' });
    // No scalable field at all (visibility carries no strength).
    await expect(deriveProposalStrengthVariants({
      family: 'set-layer-properties',
      layerBinding: LAYER_BINDING,
      proposal: { layer: 'layer-1', visible: false },
    })).resolves.toEqual({ code: 'no-scalable-delta' });
    // remove/toggle actions carry no strength either.
    await expect(deriveProposalStrengthVariants({
      family: 'manage-effect',
      documentBinding: DOCUMENT_BINDING,
      layerBinding: LAYER_BINDING,
      proposal: { action: 'remove', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance' },
    })).resolves.toEqual({ code: 'no-scalable-delta' });
  });

  it('keeps derivation closed over the same family and validity gates as single previews', async () => {
    for (const family of PROPOSAL_PREVIEW_REJECTED_FAMILIES) {
      await expect(deriveProposalStrengthVariants({ family })).resolves.toEqual({ code: 'family-not-previewable', family });
    }
    await expect(deriveProposalStrengthVariants({ family: 'shell-command' } as unknown as AgentProposalPreviewRequestV1))
      .resolves.toEqual({ code: 'unknown-family' });
    await expect(deriveProposalStrengthVariants({
      family: 'set-layer-properties',
      layerBinding: LAYER_BINDING,
      proposal: { layer: 'layer-1' },
    })).resolves.toEqual({ code: 'invalid-proposal' });
  });

  it('gives every distinct variant a distinct canonical fingerprint and a re-validatable concrete proposal', async () => {
    const derivation = await deriveProposalStrengthVariants(opacityProposal(6_000));

    expect(derivation.code).toBe('derived');
    if (derivation.code !== 'derived') throw new Error('expected derived variants');
    const fingerprints = derivation.variants.map((variant) => variant.fingerprint);
    expect(new Set(fingerprints).size).toBe(derivation.variants.length);
    for (const fingerprint of fingerprints) expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    for (const variant of derivation.variants) {
      // Same closed validation path: the concrete proposal round-trips the parser.
      const reparsed = parseAgentSetLayerPropertiesV1(variant.proposal);
      expect(reparsed).not.toBeNull();
      expect(reparsed?.opacityBps).toBe((variant.proposal as AgentSetLayerPropertiesV1).opacityBps);
    }
    // Deterministic: deriving again reproduces the same fingerprints.
    const again = await deriveProposalStrengthVariants(opacityProposal(6_000));
    if (again.code !== 'derived') throw new Error('expected derived variants');
    expect(again.variants.map((variant) => variant.fingerprint)).toEqual(fingerprints);
  });

  it('distinguishes a fresh value-equivalent Proposed variant from an actual value change', async () => {
    const source = opacityProposal(6_000);
    const derivation = await deriveProposalStrengthVariants(source);
    if (derivation.code !== 'derived') throw new Error('expected derived variants');
    const proposed = derivation.variants.find(
      (variant) => variant.scalePercent === 100,
    );
    const subtle = derivation.variants.find(
      (variant) => variant.scalePercent === 50,
    );
    if (!proposed || !subtle) throw new Error('expected Proposed and Subtle variants');

    expect(proposed.proposal).not.toBe(source.proposal);
    expect(proposalStrengthVariantMatchesSource(source, proposed)).toBe(true);
    expect(proposalStrengthVariantMatchesSource(source, subtle)).toBe(false);
    expect(
      proposalStrengthVariantMatchesSource(source, {
        family: 'add-adjustment',
        proposal: proposed.proposal,
      }),
    ).toBe(false);
  });

  it('previews each variant sequentially through disposable branches that all restore before the next begins', async () => {
    const { source, subject, coordinator } = setup();
    const historyBefore = useEditorStore.getState().history;

    const outcome = await coordinator.requestStrengthVariantPreviews(opacityProposal(6_000));

    expect(outcome.code).toBe('strength-variants-previewed');
    if (outcome.code !== 'strength-variants-previewed') throw new Error('expected variant previews');
    expect(outcome.committed).toBe(false);
    expect(outcome.family).toBe('set-layer-properties');
    expect(outcome.sourceRevision).toBe(4);
    expect(outcome.variants).toHaveLength(3);
    for (const entry of outcome.variants) {
      expect(entry.committed).toBe(false);
      expect(entry.sourceRevision).toBe(4);
      expect(entry.preview.byteLength).toBe(5);
      expect(entry.preview.mimeType).toBe('image/png');
      expect(Object.prototype.hasOwnProperty.call(entry, 'receipt')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(entry, 'revisionAfter')).toBe(false);
    }
    // One branch per variant, strictly serial, each restored, no history residue.
    expect(subject.branches()).toBe(3);
    expect(subject.restores()).toBe(3);
    expect(subject.maxLiveBranches()).toBe(1);
    expect(subject.gate.acquisitions).toBe(3);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(historyBefore);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(source.layers[0]?.opacity).toBe(1);
  });

  it('reserves one FIFO queue job for the whole option set before a later preview', async () => {
    const capturedOpacities: Array<number | undefined> = [];
    const { source, subject, coordinator } = setup({
      onSnapshot: () =>
        capturedOpacities.push(
          useEditorStore.getState().document?.layers[0]?.opacity,
        ),
    });

    const comparison = coordinator.requestStrengthVariantPreviews(
      opacityProposal(6_000),
    );
    const laterPreview = coordinator.requestPreview(opacityProposal(2_500));

    const [comparisonOutcome, previewOutcome] = await Promise.all([
      comparison,
      laterPreview,
    ]);
    expect(comparisonOutcome.code).toBe('strength-variants-previewed');
    expect(previewOutcome.code).toBe('previewed');
    expect(capturedOpacities).toEqual([0.8, 0.6, 0.4, 0.25]);
    expect(subject.maxLiveBranches()).toBe(1);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('consumes only an exact current-set member once and rejects a same-revision document replacement', async () => {
    const { coordinator } = setup();
    const outcome = await coordinator.requestStrengthVariantPreviews(
      opacityProposal(6_000),
    );
    if (outcome.code !== 'strength-variants-previewed')
      throw new Error('expected option previews');
    const proposed = outcome.variants.find(
      (variant) => variant.scalePercent === 100,
    );
    if (!proposed) throw new Error('expected Proposed option');

    expect(coordinator.selectStrengthVariant(outcome, proposed)).toEqual({
      code: 'selected',
      variant: proposed,
    });
    expect(coordinator.selectStrengthVariant(outcome, proposed)).toEqual({
      code: 'selection-invalid',
    });

    const fresh = await coordinator.requestStrengthVariantPreviews(
      opacityProposal(6_000),
    );
    if (fresh.code !== 'strength-variants-previewed')
      throw new Error('expected fresh option previews');
    const replacement = documentFixture();
    expect(replacement.revision).toBe(fresh.sourceRevision);
    useEditorStore.getState().setDocument(replacement);
    expect(
      coordinator.selectStrengthVariant(fresh, fresh.variants[0]!),
    ).toEqual({ code: 'selection-stale' });
  });

  it('fails a forged member closed and revokes the real option set', async () => {
    const { coordinator } = setup();
    const outcome = await coordinator.requestStrengthVariantPreviews(
      opacityProposal(6_000),
    );
    if (outcome.code !== 'strength-variants-previewed')
      throw new Error('expected option previews');
    const real = outcome.variants[0]!;
    const forged = Object.freeze({ ...real });

    expect(
      coordinator.selectStrengthVariant(outcome, forged),
    ).toEqual({ code: 'selection-invalid' });
    expect(coordinator.selectStrengthVariant(outcome, real)).toEqual({
      code: 'selection-invalid',
    });
  });

  it('enforces one aggregate byte budget across the atomic option set', async () => {
    const bytesPerPreview = 340_000;
    expect(bytesPerPreview).toBeLessThan(PROPOSAL_PREVIEW_MAX_BYTES);
    expect(bytesPerPreview * 3).toBeGreaterThan(
      PROPOSAL_STRENGTH_VARIANT_MAX_TOTAL_BYTES,
    );
    const { source, subject, coordinator } = setup({
      snapshotBytes: bytesPerPreview,
    });

    const outcome = await coordinator.requestStrengthVariantPreviews(
      opacityProposal(6_000),
    );

    expect(outcome).toEqual({
      code: 'variant-preview-unavailable',
      scalePercent: 150,
      detail: 'preview-budget-exceeded',
    });
    expect(subject.branches()).toBe(3);
    expect(subject.restores()).toBe(3);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fails the whole sheet closed when a variant preview cannot render', async () => {
    const subject = runtime();
    const coordinator = createProposalPreviewCoordinator(subject);

    // No live document: the first variant fails and no later variant runs.
    const outcome = await coordinator.requestStrengthVariantPreviews(opacityProposal(6_000));

    expect(outcome).toEqual({ code: 'variant-preview-unavailable', scalePercent: 50, detail: 'document-missing' });
    expect(subject.branches()).toBe(0);
  });

  it('propagates restore-mismatch from any variant branch verbatim', async () => {
    const { subject, coordinator } = setup({ skipRestore: true });

    const outcome = await coordinator.requestStrengthVariantPreviews(opacityProposal(6_000));

    expect(outcome).toEqual({ code: 'restore-mismatch' });
    expect(subject.branches()).toBe(1);
  });

  it('cancels cooperatively before any branch on a pre-aborted signal and after dispose', async () => {
    const { subject, coordinator } = setup();
    const controller = new AbortController();
    controller.abort();

    await expect(coordinator.requestStrengthVariantPreviews(opacityProposal(6_000), { signal: controller.signal }))
      .resolves.toEqual({ code: 'cancelled' });
    coordinator.dispose();
    await expect(coordinator.requestStrengthVariantPreviews(opacityProposal(6_000))).resolves.toEqual({ code: 'cancelled' });
    expect(subject.branches()).toBe(0);
    expect(subject.gate.acquisitions).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// CR3: caller-supplied per-mille scaling (V2)
// ---------------------------------------------------------------------------

function effectRequest(op: string, params: Record<string, unknown>): AgentProposalPreviewRequestV1 {
  return {
    family: 'manage-effect',
    documentBinding: DOCUMENT_BINDING,
    layerBinding: LAYER_BINDING,
    proposal: { action: 'add', target: 'layer', layer: 'layer-1', op, params },
  } as AgentProposalPreviewRequestV1;
}

async function derivedAt(
  request: AgentProposalPreviewRequestV1,
  strengthsPermille: readonly number[],
) {
  const derivation = await deriveProposalStrengthVariants(request, { strengthsPermille });
  if (derivation.code !== 'derived') {
    throw new Error(`expected derived variants, got ${derivation.code}`);
  }
  return derivation;
}

const CONTINUOUS_POSITIONS = [0, 1, 657, 1_000, 1_700, 2_000] as const;

describe('proposal strength variants — caller-supplied per mille', () => {
  it('exposes the closed per-mille vocabulary as exact integers', () => {
    expect(PROPOSAL_STRENGTH_MIN_PERMILLE_V2).toBe(0);
    expect(PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2).toBe(1_000);
    expect(PROPOSAL_STRENGTH_MAX_PERMILLE_V2).toBe(2_000);
    expect(PROPOSAL_STRENGTH_MAX_REQUESTED_VARIANTS_V2).toBe(3);
    // The deprecated compatibility unit keeps its percent meaning: the two
    // numeric units must never be silently swapped under one constant.
    expect([...PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT]).toEqual([50, 100, 150]);
  });

  it('scales one exact caller-supplied position for an adjustment, an effect, and layer opacity', async () => {
    const adjustment: number[] = [];
    const effect: Array<number | undefined> = [];
    const opacity: number[] = [];
    for (const permille of CONTINUOUS_POSITIONS) {
      const one = await derivedAt(adjustmentRequest({ exposure: 2 }), [permille]);
      expect(one.variants).toHaveLength(1);
      expect(one.variants[0]!.strengthPermille).toBe(permille);
      adjustment.push((one.variants[0]!.proposal as AgentAddAdjustmentV1).params.exposure as number);

      const two = await derivedAt(effectRequest('vibrance', { vibrance: 0.4 }), [permille]);
      effect.push((two.variants[0]!.proposal as AgentManageEffectV1).params?.vibrance as number);

      const three = await derivedAt(opacityProposal(6_000), [permille]);
      opacity.push((three.variants[0]!.proposal as AgentSetLayerPropertiesV1).opacityBps as number);
    }
    // exposure default 0, range [-8, 8]: per mille of the +2 delta.
    expect(adjustment).toEqual([0, 0.002, 1.314, 2, 3.4, 4]);
    // vibrance default 0, range [-1, 1]: per mille of the +0.4 delta.
    expect(effect).toEqual([0, 0.0004, 0.2628, 0.4, 0.68, 0.8]);
    // opacity measured from fully opaque 10_000 bps: per mille of the -4000 delta.
    expect(opacity).toEqual([10_000, 9_996, 7_372, 6_000, 3_200, 2_000]);
  });

  it('retains an explicitly requested registry-neutral 0 and fingerprints it as a real proposal', async () => {
    const neutralAdjustment = await derivedAt(adjustmentRequest({ exposure: 2 }), [0]);
    const zero = neutralAdjustment.variants[0]!;
    expect(zero.strengthPermille).toBe(0);
    expect(zero.atNeutralBaseline).toBe(true);
    expect(zero.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(zero.exactValues).toEqual([
      { parameter: 'exposure', label: 'Exposure', value: 0, suffix: ' stops' },
    ]);
    // The concrete proposal is a real re-parsed proposal on its own request.
    expect((zero.request as { proposal: unknown }).proposal).toBe(zero.proposal);

    // Zero opacity strength is fully OPAQUE, not transparent and not "Original".
    const neutralOpacity = await derivedAt(opacityProposal(6_000), [0]);
    expect((neutralOpacity.variants[0]!.proposal as AgentSetLayerPropertiesV1).opacityBps).toBe(10_000);
    expect(neutralOpacity.variants[0]!.exactValues[0]).toEqual({
      parameter: 'opacityBps', label: 'Opacity', value: 100, suffix: '%',
    });
    expect(neutralOpacity.variants[0]!.atNeutralBaseline).toBe(true);

    // Every other position reports itself as away from the neutral baseline.
    const moved = await derivedAt(adjustmentRequest({ exposure: 2 }), [1, 1_000, 2_000]);
    expect(moved.variants.map((variant) => variant.atNeutralBaseline)).toEqual([false, false, false]);
  });

  it('refuses every malformed scale list before classifying or hashing anything', async () => {
    const bad: unknown[] = [
      { strengthsPermille: [-1] },
      { strengthsPermille: [2_001] },
      { strengthsPermille: [1.5] },
      { strengthsPermille: [Number.NaN] },
      { strengthsPermille: [Number.POSITIVE_INFINITY] },
      { strengthsPermille: ['1000'] },
      { strengthsPermille: [null] },
      { strengthsPermille: [] },
      { strengthsPermille: [0, 1_000, 1_500, 2_000] },
      { strengthsPermille: 1_000 },
      { strengthsPermille: [1_000], extra: 1 },
      { strengths: [1_000] },
      {},
      [1_000],
      1_000,
      null,
    ];
    for (const scales of bad) {
      await expect(
        deriveProposalStrengthVariants(
          adjustmentRequest({ exposure: 2 }),
          scales as never,
        ),
      ).resolves.toEqual({ code: 'invalid-scale-request' });
    }

    // A hole is not a zero: a sparse array refuses rather than densifying.
    const sparse: number[] = [0, 1_000];
    delete sparse[0];
    await expect(
      deriveProposalStrengthVariants(adjustmentRequest({ exposure: 2 }), { strengthsPermille: sparse }),
    ).resolves.toEqual({ code: 'invalid-scale-request' });

    // A decorated array refuses too.
    const decorated = [1_000] as number[] & { note?: string };
    decorated.note = 'extra';
    await expect(
      deriveProposalStrengthVariants(adjustmentRequest({ exposure: 2 }), { strengthsPermille: decorated }),
    ).resolves.toEqual({ code: 'invalid-scale-request' });

    // A symbol-carrying request refuses.
    const symbolled = { strengthsPermille: [1_000], [Symbol('tag')]: 1 };
    await expect(
      deriveProposalStrengthVariants(adjustmentRequest({ exposure: 2 }), symbolled),
    ).resolves.toEqual({ code: 'invalid-scale-request' });
  });

  it('refuses a proposal that mixes a magnitude with an orthogonal enum, boolean, visibility, or blend delta', async () => {
    // A checkbox parameter has no defined "65.7% of it".
    await expect(
      deriveProposalStrengthVariants(
        effectRequest('channel-mixer', { rr: 1.5, monochrome: false }),
        { strengthsPermille: [1_000] },
      ),
    ).resolves.toEqual({ code: 'not-magnitude-pure' });
    // The same op WITHOUT the orthogonal field is admitted.
    const pure = await derivedAt(effectRequest('channel-mixer', { rr: 1.5 }), [2_000]);
    expect((pure.variants[0]!.proposal as AgentManageEffectV1).params?.rr).toBe(2);

    // Layer properties must be opacity and nothing else.
    await expect(
      deriveProposalStrengthVariants(
        { family: 'set-layer-properties', layerBinding: LAYER_BINDING, proposal: { layer: 'layer-1', opacityBps: 6_000, visible: true } },
        { strengthsPermille: [1_000] },
      ),
    ).resolves.toEqual({ code: 'not-magnitude-pure' });
    await expect(
      deriveProposalStrengthVariants(
        { family: 'set-layer-properties', layerBinding: LAYER_BINDING, proposal: { layer: 'layer-1', opacityBps: 6_000, blendMode: 'multiply' } },
        { strengthsPermille: [1_000] },
      ),
    ).resolves.toEqual({ code: 'not-magnitude-pure' });
    await expect(
      deriveProposalStrengthVariants(
        { family: 'set-layer-properties', layerBinding: LAYER_BINDING, proposal: { layer: 'layer-1', visible: false } },
        { strengthsPermille: [1_000] },
      ),
    ).resolves.toEqual({ code: 'not-magnitude-pure' });
  });

  it('keeps the same closed family, validity, and no-delta refusals as the fixed tuple', async () => {
    for (const family of PROPOSAL_PREVIEW_REJECTED_FAMILIES) {
      await expect(
        deriveProposalStrengthVariants({ family }, { strengthsPermille: [1_000] }),
      ).resolves.toEqual({ code: 'family-not-previewable', family });
    }
    await expect(
      deriveProposalStrengthVariants(
        { family: 'shell-command' } as unknown as AgentProposalPreviewRequestV1,
        { strengthsPermille: [1_000] },
      ),
    ).resolves.toEqual({ code: 'unknown-family' });
    await expect(
      deriveProposalStrengthVariants(
        { family: 'set-layer-properties', layerBinding: LAYER_BINDING, proposal: { layer: 'layer-1' } },
        { strengthsPermille: [1_000] },
      ),
    ).resolves.toEqual({ code: 'invalid-proposal' });
    // remove/toggle carry no strength at all.
    await expect(
      deriveProposalStrengthVariants(
        {
          family: 'manage-effect',
          documentBinding: DOCUMENT_BINDING,
          layerBinding: LAYER_BINDING,
          proposal: { action: 'remove', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance' },
        },
        { strengthsPermille: [1_000] },
      ),
    ).resolves.toEqual({ code: 'no-scalable-delta' });
    // A source ALREADY on its neutral baseline has no delta to scale, even
    // though 0 per mille is otherwise a retained endpoint.
    await expect(
      deriveProposalStrengthVariants(adjustmentRequest({ exposure: 0 }), { strengthsPermille: [0] }),
    ).resolves.toEqual({ code: 'no-scalable-delta' });
    await expect(
      deriveProposalStrengthVariants(adjustmentRequest({ exposure: 0 }), { strengthsPermille: [1_700] }),
    ).resolves.toEqual({ code: 'no-scalable-delta' });
    await expect(
      deriveProposalStrengthVariants(opacityProposal(10_000), { strengthsPermille: [1_000] }),
    ).resolves.toEqual({ code: 'no-scalable-delta' });
  });

  it('re-scopes the minimum-two refusal to the fixed-tuple call path only', async () => {
    // Arm 1: one caller-supplied position is a complete answer.
    const single = await derivedAt(adjustmentRequest({ exposure: 2 }), [657]);
    expect(single.variants).toHaveLength(1);
    expect(single.variants[0]!.strengthPermille).toBe(657);

    // Arm 2: the legacy fixed-tuple request still refuses below two distinct
    // survivors — 150% of an already-maximal +8 clamps back onto 100%...
    const legacy = await deriveProposalStrengthVariants(adjustmentRequest({ exposure: 8 }));
    if (legacy.code !== 'derived') throw new Error('expected derived variants');
    expect(legacy.variants.map((variant) => variant.scalePercent)).toEqual([50, 100]);
    // ...and a source at its neutral baseline yields none at all.
    await expect(deriveProposalStrengthVariants(adjustmentRequest({ exposure: 0 })))
      .resolves.toEqual({ code: 'no-scalable-delta' });
  });

  it('fingerprints the re-parsed concrete proposal, deterministically, and deduplicates clamp collisions', async () => {
    const first = await derivedAt(opacityProposal(6_000), [0, 657, 2_000]);
    const again = await derivedAt(opacityProposal(6_000), [0, 657, 2_000]);
    expect(again.variants.map((variant) => variant.fingerprint))
      .toEqual(first.variants.map((variant) => variant.fingerprint));
    expect(new Set(first.variants.map((variant) => variant.fingerprint)).size).toBe(3);

    // Every V2 proposal is the family parser's OWN output, not the pre-parse
    // draft: the parsers freeze what they return, an object literal is not
    // frozen, and the fingerprint covers exactly the object handed back.
    for (const variant of first.variants) expect(Object.isFrozen(variant.proposal)).toBe(true);
    const effect = await derivedAt(effectRequest('vibrance', { vibrance: 0.4 }), [1_700]);
    expect(Object.isFrozen(effect.variants[0]!.proposal)).toBe(true);
    const adjustment = await derivedAt(adjustmentRequest({ exposure: 2 }), [1_700]);
    expect(Object.isFrozen(adjustment.variants[0]!.proposal)).toBe(true);

    // The 1000-per-mille fingerprint is exactly the source's own V2 digest, so
    // a release can state the base it departed from without re-deriving it.
    const source = opacityProposal(6_000);
    const proposed = await derivedAt(source, [1_000]);
    await expect(fingerprintProposalStrengthSourceV2(source))
      .resolves.toBe(proposed.variants[0]!.fingerprint);
    await expect(fingerprintProposalStrengthSourceV2({ family: 'export' })).resolves.toBeNull();

    // 1700 and 2000 per mille of an already-maximal +8 both clamp onto +8:
    // one concrete proposal, one grant, not three.
    const clamped = await derivedAt(adjustmentRequest({ exposure: 8 }), [1_000, 1_700, 2_000]);
    expect(clamped.variants).toHaveLength(1);
    expect(clamped.variants[0]!.strengthPermille).toBe(1_000);
    expect((clamped.variants[0]!.proposal as AgentAddAdjustmentV1).params.exposure).toBe(8);
  });

  it('leaves the shipped fixed-tuple contract byte-behaviourally unchanged', async () => {
    // The V1 overload still returns `scalePercent`-keyed variants, and the
    // fallback entry type the contact sheet reads is untouched.
    const legacy = await deriveProposalStrengthVariants(opacityProposal(6_000));
    if (legacy.code !== 'derived') throw new Error('expected derived variants');
    expect(legacy.variants.map((variant) => variant.scalePercent)).toEqual([50, 100, 150]);
    for (const variant of legacy.variants) {
      expect(Object.prototype.hasOwnProperty.call(variant, 'strengthPermille')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(variant, 'atNeutralBaseline')).toBe(false);
    }
    // A proposal the fixed tuple accepts today keeps working there even though
    // the per-mille path refuses it as magnitude-impure.
    const impure = effectRequest('channel-mixer', { rr: 1.5, monochrome: false });
    const impureLegacy = await deriveProposalStrengthVariants(impure);
    expect(impureLegacy.code).toBe('derived');
  });
});
