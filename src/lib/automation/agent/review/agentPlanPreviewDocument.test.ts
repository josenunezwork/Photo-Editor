import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { deriveAgentPlanPreviewDocumentV1 } from '@/lib/automation/agent/review/agentPlanPreviewDocument';
import type { ProposalPreviewableRequestV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';

function fixture(): Document {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Private', width: 20, height: 20 });
  const document = createDocument({
    id: 'private-document',
    name: 'Private',
    width: 20,
    height: 20,
    layers: [layer],
    activeLayerId: layer.id,
  });
  document.revision = 8;
  return document;
}

function documentBinding(document: Document) {
  return { documentId: document.id, revision: document.revision };
}

/** The shape `proposalPreviewableRequest` builds for a document-target preset act. */
function adjustmentRequest(document: Document, op: string, params: unknown): ProposalPreviewableRequestV1 {
  return {
    family: 'add-adjustment',
    documentBinding: documentBinding(document),
    layerBinding: null,
    proposal: { action: 'add', target: 'document', op, params },
  };
}

function effectRequest(document: Document, op: string, params: unknown): ProposalPreviewableRequestV1 {
  return {
    family: 'manage-effect',
    documentBinding: documentBinding(document),
    layerBinding: { documentId: document.id, revision: document.revision, handle: '' },
    proposal: { action: 'add', target: 'document', op, params },
  };
}

describe('deriveAgentPlanPreviewDocumentV1', () => {
  it('stages one mutating step exactly as the proposal mapper would', () => {
    const document = fixture();
    const sourceLayers = document.layers;

    const result = deriveAgentPlanPreviewDocumentV1(document, [
      adjustmentRequest(document, 'color-temperature', { temperature: 0.18, tint: 0.04 }),
    ]);

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    expect(result.stagedStepCount).toBe(1);
    expect(result.document).not.toBe(document);
    // Identity and revision are the after-shape invariant, not a bump.
    expect(result.document.id).toBe(document.id);
    expect(result.document.revision).toBe(document.revision);
    expect(result.document.layers).toHaveLength(2);
    expect(result.document.activeLayerId).toBe(document.activeLayerId);
    expect(result.document.selection).toBe(document.selection);
    // Derivation is not a mutation.
    expect(document.layers).toBe(sourceLayers);
    expect(document.layers).toHaveLength(1);
  });

  it('folds ordered steps so the staged whole carries every edit, not only the last', () => {
    const document = fixture();

    const result = deriveAgentPlanPreviewDocumentV1(document, [
      adjustmentRequest(document, 'color-temperature', { temperature: 0.18, tint: 0.04 }),
      effectRequest(document, 'vignette', { amount: -0.3, feather: 0.6 }),
    ]);

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    expect(result.stagedStepCount).toBe(2);
    expect(result.document.layers).toHaveLength(3);
    const types = result.document.layers.flatMap((layer) =>
      layer.effects.map((node) => node.type),
    );
    expect(types).toContain('color-temperature');
    expect(types).toContain('vignette');
    // The union of both steps' affected nodes, so a cache flush covers both.
    expect(result.affectedEffectNodeIds).toHaveLength(2);
    expect(new Set(result.affectedEffectNodeIds).size).toBe(2);
  });

  it('binds a later step against the same id and revision the source published', () => {
    const document = fixture();

    const result = deriveAgentPlanPreviewDocumentV1(document, [
      adjustmentRequest(document, 'exposure', { exposure: 0.5 }),
      adjustmentRequest(document, 'exposure', { exposure: -0.5 }),
    ]);

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    // Two steps derived means the second bound successfully against the first
    // step's after-shape: the fold rebinds nothing, and never needs to.
    expect(result.stagedStepCount).toBe(2);
    expect(result.document.revision).toBe(document.revision);
  });

  it('refuses the whole staged frame when any step refuses, naming that step', () => {
    const document = fixture();

    const result = deriveAgentPlanPreviewDocumentV1(document, [
      adjustmentRequest(document, 'color-temperature', { temperature: 0.18, tint: 0.04 }),
      adjustmentRequest(document, 'exposure', { exposure: 42 }),
    ]);

    expect(result.code).toBe('rejected');
    if (result.code !== 'rejected') return;
    expect(result.reason).toBe('invalid-adjustment');
    expect(result.stepIndex).toBe(1);
  });

  it('inherits the mapper’s live-selection refusal rather than staging a scoped edit', () => {
    const document = fixture();
    document.selection = createFullSelection(document.width, document.height);

    const result = deriveAgentPlanPreviewDocumentV1(document, [
      adjustmentRequest(document, 'exposure', { exposure: 0.5 }),
    ]);

    expect(result.code).toBe('rejected');
    if (result.code !== 'rejected') return;
    expect(result.reason).toBe('selection-active');
    expect(result.stepIndex).toBe(0);
  });

  it('refuses an empty list instead of staging the committed document as a plan', () => {
    const result = deriveAgentPlanPreviewDocumentV1(fixture(), []);

    expect(result.code).toBe('rejected');
    if (result.code !== 'rejected') return;
    expect(result.reason).toBe('no-mutating-step');
    expect(result.stepIndex).toBe(-1);
  });

  it('reports an existing node whose semantics a later step changes', () => {
    const document = fixture();
    document.layers[0]!.effects = [createAdjustmentNode('exposure')];
    const existing = document.layers[0]!.effects[0]!;

    const result = deriveAgentPlanPreviewDocumentV1(document, [
      {
        family: 'manage-effect',
        documentBinding: documentBinding(document),
        layerBinding: { documentId: document.id, revision: document.revision, handle: 'layer-1' },
        proposal: {
          action: 'update',
          target: 'layer',
          layer: 'layer-1',
          effectIndex: 0,
          op: 'exposure',
          params: { exposure: 0.75 },
        },
      },
    ]);

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    expect(result.affectedEffectNodeIds).toEqual([existing.id]);
  });
});
