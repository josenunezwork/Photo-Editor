import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import {
  deriveAgentProposalPreviewDocumentV1,
  PROPOSAL_PREVIEWABLE_FAMILIES,
  type ProposalPreviewableRequestV1,
} from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';

function fixture(): Document {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Private', width: 20, height: 20 });
  const document = createDocument({ id: 'private-document', name: 'Private', width: 20, height: 20, layers: [layer], activeLayerId: layer.id });
  document.revision = 8;
  return document;
}

function documentBinding(document: Document) {
  return { documentId: document.id, revision: document.revision };
}

function layerBinding(document: Document, handle = 'layer-1') {
  return { documentId: document.id, revision: document.revision, handle };
}

function effectRequest(document: Document, proposal: unknown, handle = 'layer-1'): ProposalPreviewableRequestV1 {
  return { family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document, handle), proposal };
}

function adjustmentRequest(document: Document, proposal: unknown, handle: string | null = 'layer-1'): ProposalPreviewableRequestV1 {
  return {
    family: 'add-adjustment',
    documentBinding: documentBinding(document),
    layerBinding: handle ? layerBinding(document, handle) : null,
    proposal,
  };
}

function propertiesRequest(document: Document, proposal: unknown, handle = 'layer-1'): ProposalPreviewableRequestV1 {
  return { family: 'set-layer-properties', layerBinding: layerBinding(document, handle), proposal };
}

describe('PROPOSAL_PREVIEWABLE_FAMILIES', () => {
  it('is the closed three-family set the review contract owns', () => {
    expect([...PROPOSAL_PREVIEWABLE_FAMILIES]).toEqual(['manage-effect', 'add-adjustment', 'set-layer-properties']);
  });
});

describe('deriveAgentProposalPreviewDocumentV1 — manage-effect', () => {
  it('derives a document-target add as a fresh root Agent Effect layer without touching the source', () => {
    const document = fixture();
    const sourceLayers = document.layers;

    const result = deriveAgentProposalPreviewDocumentV1(
      document,
      effectRequest(document, { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } }),
    );

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    expect(result.family).toBe('manage-effect');
    expect(result.document).not.toBe(document);
    expect(result.document.revision).toBe(document.revision);
    expect(result.document.layers).toHaveLength(2);
    expect(result.document.layers[1]!.name).toBe('Agent Effect');
    expect(result.document.layers[1]!.effects[0]!.type).toBe('vibrance');
    expect(result.affectedEffectNodeIds).toEqual([result.document.layers[1]!.effects[0]!.id]);
    // Derivation is not a mutation.
    expect(document.layers).toBe(sourceLayers);
    expect(document.layers).toHaveLength(1);
    expect(document.activeLayerId).toBe(result.document.activeLayerId);
  });

  it('derives a layer-target add on to the bound layer and reports only the new node', () => {
    const document = fixture();
    document.layers[0]!.effects = [createAdjustmentNode('exposure')];
    const existing = document.layers[0]!.effects[0]!;

    const result = deriveAgentProposalPreviewDocumentV1(
      document,
      effectRequest(document, { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } }),
    );

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    expect(result.document.layers[0]!.effects).toHaveLength(2);
    expect(result.affectedEffectNodeIds).toEqual([result.document.layers[0]!.effects[1]!.id]);
    expect(result.affectedEffectNodeIds).not.toContain(existing.id);
  });

  it('reports the reused node id for update and toggle, and the departing id for remove', () => {
    const base = fixture();
    base.layers[0]!.effects = [createAdjustmentNode('vibrance')];
    const nodeId = base.layers[0]!.effects[0]!.id;

    for (const proposal of [
      { action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { vibrance: 0.4 } },
      { action: 'toggle', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', enabled: false },
      { action: 'remove', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance' },
    ]) {
      const result = deriveAgentProposalPreviewDocumentV1(base, effectRequest(base, proposal));
      expect(result.code, JSON.stringify(proposal)).toBe('derived');
      if (result.code !== 'derived') continue;
      // Same id, different semantics — the cache for it must still be dropped.
      expect(result.affectedEffectNodeIds).toEqual([nodeId]);
    }
  });

  it('accepts an adjustment-layer target, which add-adjustment refuses', () => {
    const adjustment = createAdjustmentLayer({ name: 'Curve', width: 20, height: 20, effects: [] });
    const document = createDocument({ id: 'd', name: 'D', width: 20, height: 20, layers: [adjustment], activeLayerId: adjustment.id });
    document.revision = 3;

    const effect = deriveAgentProposalPreviewDocumentV1(
      document,
      effectRequest(document, { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } }),
    );
    const add = deriveAgentProposalPreviewDocumentV1(
      document,
      adjustmentRequest(document, { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } }),
    );

    expect(effect.code).toBe('derived');
    expect(add).toEqual({ code: 'rejected', reason: 'target-incompatible' });
  });

  it('refuses an invalid proposal, a stale binding, a live selection, a locked target, and a no-op', () => {
    const document = fixture();
    document.layers[0]!.effects = [createAdjustmentNode('vibrance')];
    const update = { action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { vibrance: 0 } };

    expect(deriveAgentProposalPreviewDocumentV1(document, effectRequest(document, { action: 'update' }))).toEqual({ code: 'rejected', reason: 'invalid-effect' });
    expect(deriveAgentProposalPreviewDocumentV1(document, { family: 'manage-effect', documentBinding: { documentId: 'other', revision: document.revision }, layerBinding: layerBinding(document), proposal: update })).toEqual({ code: 'rejected', reason: 'document-changed' });
    expect(deriveAgentProposalPreviewDocumentV1(document, { family: 'manage-effect', documentBinding: { documentId: document.id, revision: document.revision + 1 }, layerBinding: layerBinding(document), proposal: update })).toEqual({ code: 'rejected', reason: 'revision-changed' });
    expect(deriveAgentProposalPreviewDocumentV1(document, effectRequest(document, update))).toEqual({ code: 'rejected', reason: 'no-op' });
    expect(deriveAgentProposalPreviewDocumentV1(document, effectRequest(document, { ...update, layer: 'layer-2' }, 'layer-2'))).toEqual({ code: 'rejected', reason: 'handle-invalid' });

    document.layers[0]!.locked = true;
    expect(deriveAgentProposalPreviewDocumentV1(document, effectRequest(document, update))).toEqual({ code: 'rejected', reason: 'target-locked' });
    document.layers[0]!.locked = false;

    document.selection = createFullSelection(20, 20);
    expect(deriveAgentProposalPreviewDocumentV1(document, effectRequest(document, update))).toEqual({ code: 'rejected', reason: 'selection-active' });
  });

  it('refuses a binding whose handle does not match the proposal', () => {
    const document = fixture();
    const proposal = { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } };

    expect(deriveAgentProposalPreviewDocumentV1(document, {
      family: 'manage-effect',
      documentBinding: documentBinding(document),
      layerBinding: layerBinding(document, 'layer-2'),
      proposal,
    })).toEqual({ code: 'rejected', reason: 'handle-invalid' });
  });
});

describe('deriveAgentProposalPreviewDocumentV1 — add-adjustment', () => {
  it('derives a document-target add as a fresh named root layer', () => {
    const document = fixture();

    const result = deriveAgentProposalPreviewDocumentV1(
      document,
      adjustmentRequest(document, { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } }, null),
    );

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    expect(result.document.layers[1]!.name).toBe('Agent exposure');
    expect(result.affectedEffectNodeIds).toHaveLength(1);
  });

  it('derives a layer-target add on to a group and a raster layer', () => {
    const group = createGroupLayer({ id: 'g', name: 'Group', width: 20, height: 20 });
    const document = createDocument({ id: 'd', name: 'D', width: 20, height: 20, layers: [group], activeLayerId: group.id });
    document.revision = 2;

    const result = deriveAgentProposalPreviewDocumentV1(
      document,
      adjustmentRequest(document, { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.5 } }),
    );

    expect(result.code).toBe('derived');
    if (result.code !== 'derived') return;
    expect(result.document.layers[0]!.effects).toHaveLength(1);
  });

  it('refuses a locked target ahead of a live selection, matching the executor preflight order', () => {
    const document = fixture();
    document.layers[0]!.locked = true;
    document.selection = createFullSelection(20, 20);

    expect(deriveAgentProposalPreviewDocumentV1(
      document,
      adjustmentRequest(document, { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.5 } }),
    )).toEqual({ code: 'rejected', reason: 'target-locked' });
  });

  it('refuses a live selection for a document target', () => {
    const document = fixture();
    document.selection = createFullSelection(20, 20);

    expect(deriveAgentProposalPreviewDocumentV1(
      document,
      adjustmentRequest(document, { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } }, null),
    )).toEqual({ code: 'rejected', reason: 'selection-active' });
  });

  it('refuses an invalid proposal and a stale binding', () => {
    const document = fixture();

    expect(deriveAgentProposalPreviewDocumentV1(document, adjustmentRequest(document, { action: 'add' }, null))).toEqual({ code: 'rejected', reason: 'invalid-adjustment' });
    expect(deriveAgentProposalPreviewDocumentV1(document, {
      family: 'add-adjustment',
      documentBinding: { documentId: document.id, revision: document.revision + 1 },
      layerBinding: null,
      proposal: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } },
    })).toEqual({ code: 'rejected', reason: 'revision-changed' });
  });
});

describe('deriveAgentProposalPreviewDocumentV1 — set-layer-properties', () => {
  it('derives visibility, opacity, and blend-mode changes', () => {
    const document = fixture();

    for (const [proposal, assertion] of [
      [{ layer: 'layer-1', visible: false }, (next: Document) => expect(next.layers[0]!.visible).toBe(false)],
      [{ layer: 'layer-1', opacityBps: 5_000 }, (next: Document) => expect(next.layers[0]!.opacity).toBe(0.5)],
      [{ layer: 'layer-1', blendMode: 'multiply' }, (next: Document) => expect(next.layers[0]!.blendMode).toBe('multiply')],
      [{ layer: 'layer-1', visible: false, opacityBps: 2_500, blendMode: 'screen' }, (next: Document) => {
        expect(next.layers[0]!.visible).toBe(false);
        expect(next.layers[0]!.opacity).toBe(0.25);
        expect(next.layers[0]!.blendMode).toBe('screen');
      }],
    ] as const) {
      const result = deriveAgentProposalPreviewDocumentV1(document, propertiesRequest(document, proposal));
      expect(result.code, JSON.stringify(proposal)).toBe('derived');
      if (result.code !== 'derived') continue;
      assertion(result.document);
      // No effect node changed, so nothing is invalidated.
      expect(result.affectedEffectNodeIds).toEqual([]);
    }
  });

  it('refuses a no-op, an invalid payload, an adjustment-layer blend, and a non-group pass-through', () => {
    const document = fixture();

    expect(deriveAgentProposalPreviewDocumentV1(document, propertiesRequest(document, { layer: 'layer-1', visible: true }))).toEqual({ code: 'rejected', reason: 'no-op' });
    expect(deriveAgentProposalPreviewDocumentV1(document, propertiesRequest(document, { layer: 'layer-1' }))).toEqual({ code: 'rejected', reason: 'invalid-properties' });
    expect(deriveAgentProposalPreviewDocumentV1(document, propertiesRequest(document, { layer: 'layer-1', blendMode: 'pass-through' }))).toEqual({ code: 'rejected', reason: 'semantic-constraint' });

    const adjustment = createAdjustmentLayer({ name: 'Curve', width: 20, height: 20, effects: [] });
    const adjustmentDocument = createDocument({ id: 'd', name: 'D', width: 20, height: 20, layers: [adjustment], activeLayerId: adjustment.id });
    adjustmentDocument.revision = 4;
    expect(deriveAgentProposalPreviewDocumentV1(adjustmentDocument, propertiesRequest(adjustmentDocument, { layer: 'layer-1', blendMode: 'multiply' }))).toEqual({ code: 'rejected', reason: 'semantic-constraint' });
  });

  it('invents no locked-layer or selection refusal, unlike the other two families', () => {
    const document = fixture();
    document.layers[0]!.locked = true;
    document.selection = createFullSelection(20, 20);

    expect(deriveAgentProposalPreviewDocumentV1(document, propertiesRequest(document, { layer: 'layer-1', visible: false })).code).toBe('derived');
  });

  it('resolves the proposal own handle, not the binding handle', () => {
    const document = fixture();

    // The binding names layer-2; the shipped rule is that the proposal's own
    // handle chooses the target, so a one-layer document still resolves.
    const result = deriveAgentProposalPreviewDocumentV1(document, {
      family: 'set-layer-properties',
      layerBinding: layerBinding(document, 'layer-2'),
      proposal: { layer: 'layer-1', visible: false },
    });

    expect(result.code).toBe('derived');
  });
});

describe('deriveAgentProposalPreviewDocumentV1 — hostile input', () => {
  it('fails closed on poisoned prototypes, accessors, and symbol-bearing bindings', () => {
    const document = fixture();
    const proposal = { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } };
    const binding = documentBinding(document);

    let reads = 0;
    const accessor = Object.assign(Object.create(null), { revision: binding.revision });
    Object.defineProperty(accessor, 'documentId', { enumerable: true, get: () => { reads += 1; return binding.documentId; } });
    const symbolBearing = Object.assign({ ...binding }, { [Symbol('x')]: 1 });

    for (const hostile of [Object.assign(Object.create({}), binding), accessor, symbolBearing]) {
      expect(deriveAgentProposalPreviewDocumentV1(document, {
        family: 'manage-effect',
        documentBinding: hostile,
        layerBinding: layerBinding(document),
        proposal,
      })).toEqual({ code: 'rejected', reason: 'document-changed' });
    }
    expect(reads).toBe(0);
  });

  it('refuses an unknown family without deriving anything', () => {
    const document = fixture();

    expect(deriveAgentProposalPreviewDocumentV1(document, { family: 'export' } as unknown as ProposalPreviewableRequestV1))
      .toEqual({ code: 'rejected', reason: 'after-invalid' });
  });

  it('returns after-invalid rather than throwing when the source document is hostile', () => {
    const document = fixture();
    const hostile = Object.defineProperty({ ...document }, 'selection', {
      enumerable: true,
      get() { throw new Error('hostile'); },
    }) as Document;

    expect(deriveAgentProposalPreviewDocumentV1(hostile, effectRequest(document, { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } })))
      .toEqual({ code: 'rejected', reason: 'after-invalid' });
  });
});
