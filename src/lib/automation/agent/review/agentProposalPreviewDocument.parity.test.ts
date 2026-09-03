import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentAddAdjustmentV1 } from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { executeAgentManageEffectV1 } from '@/lib/automation/agent/layer/agentEffectExecution';
import { executeAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/layer/agentLayerExecution';
import {
  deriveAgentProposalPreviewDocumentV1,
  type ProposalPreviewableRequestV1,
} from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import type { ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

/**
 * The load-bearing proof of CR1: what the canvas shows before approval is the
 * checked executor's own unbumped `after` object, produced by the same shared
 * builder from the same parsed proposal.
 *
 * Identity is minted, not derived, so these cases control the complete UUID
 * stream on both halves — with the executor's extra leading id for the history
 * witness node it builds before its real work — and require zero `Math.random`
 * calls, because none of the closed agent ops is seeded. Cross-time identity
 * equality is deliberately NOT claimed: a later Approve mints different ids and
 * the preview is never a witness.
 */

const gate = () => new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'cr1-parity' });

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

/**
 * Installs a scripted `crypto.randomUUID` stream and forbids `Math.random`.
 * The stream must be fully consumed: an unconsumed id means the half under
 * test minted fewer identities than the matrix claims.
 */
async function withScriptedIdentity<T>(uuids: readonly string[], run: () => Promise<T> | T): Promise<T> {
  const queue = [...uuids];
  const randomSpy = vi.spyOn(Math, 'random');
  const uuidSpy = vi.spyOn(crypto, 'randomUUID').mockImplementation((() => {
    const next = queue.shift();
    if (next === undefined) throw new Error('scripted UUID stream exhausted');
    return next as `${string}-${string}-${string}-${string}-${string}`;
  }) as typeof crypto.randomUUID);
  try {
    const value = await run();
    expect(queue, 'scripted UUID stream must be fully consumed').toEqual([]);
    expect(randomSpy, 'the closed agent ops carry no seeded definition').not.toHaveBeenCalled();
    return value;
  } finally {
    uuidSpy.mockRestore();
    randomSpy.mockRestore();
  }
}

function snapshot(document: Document): string {
  return JSON.stringify(document, (_key, value) => (ArrayBuffer.isView(value) ? '<binary>' : value));
}

/** The compositor-only copy CanvasView renders: the after-shape at a negative revision. */
function canvasRenderCopy(after: Document, renderRevision: number): Document {
  return { ...after, revision: renderRevision };
}

interface SuccessCase {
  readonly name: string;
  readonly document: () => Document;
  readonly request: (document: Document) => ProposalPreviewableRequestV1;
  readonly derivationStream: readonly string[];
  readonly executorStream: readonly string[];
  readonly execute: (document: Document, request: ProposalPreviewableRequestV1, onExactPublication: (publication: ExactAgentPublication) => void) => Promise<{ code: string }>;
}

const NODE_A = '11111111-1111-4111-8111-111111111111';
const LAYER_A = '22222222-2222-4222-8222-222222222222';
const WITNESS = '33333333-3333-4333-8333-333333333333';

const executeEffect: SuccessCase['execute'] = (document, request, onExactPublication) => {
  const effect = request as Extract<ProposalPreviewableRequestV1, { family: 'manage-effect' }>;
  return executeAgentManageEffectV1(effect.documentBinding, effect.layerBinding, effect.proposal, {
    expectedDocument: document,
    gate: gate(),
    onExactPublication,
  });
};

const executeAdjustment: SuccessCase['execute'] = (document, request, onExactPublication) => {
  const adjustment = request as Extract<ProposalPreviewableRequestV1, { family: 'add-adjustment' }>;
  return executeAgentAddAdjustmentV1(adjustment.documentBinding, adjustment.layerBinding, adjustment.proposal, {
    expectedDocument: document,
    gate: gate(),
    onExactPublication,
  });
};

const executeProperties: SuccessCase['execute'] = (document, request, onExactPublication) => {
  const properties = request as Extract<ProposalPreviewableRequestV1, { family: 'set-layer-properties' }>;
  return executeAgentSetLayerPropertiesV1(properties.layerBinding, properties.proposal, {
    expectedDocument: document,
    gate: gate(),
    onExactPublication,
  });
};

function documentWithExistingEffect(): Document {
  const document = fixture();
  document.layers[0]!.effects = [createAdjustmentNode('vibrance')];
  return document;
}

function groupDocument(): Document {
  const group = createGroupLayer({ id: 'group-layer', name: 'Group', width: 20, height: 20 });
  const document = createDocument({ id: 'private-document', name: 'Private', width: 20, height: 20, layers: [group], activeLayerId: group.id });
  document.revision = 8;
  return document;
}

const SUCCESS_CASES: readonly SuccessCase[] = [
  {
    name: 'manage-effect · document target · add',
    document: fixture,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 }, opacityBps: 8_000 } }),
    derivationStream: [NODE_A, LAYER_A],
    executorStream: [WITNESS, NODE_A, LAYER_A],
    execute: executeEffect,
  },
  {
    name: 'manage-effect · layer target · add',
    document: fixture,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } } }),
    derivationStream: [NODE_A],
    executorStream: [WITNESS, NODE_A],
    execute: executeEffect,
  },
  {
    name: 'manage-effect · layer target · update',
    document: documentWithExistingEffect,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { vibrance: 0.45 }, opacityBps: 7_000 } }),
    derivationStream: [],
    executorStream: [WITNESS],
    execute: executeEffect,
  },
  {
    name: 'manage-effect · layer target · toggle',
    document: documentWithExistingEffect,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'toggle', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', enabled: false } }),
    derivationStream: [],
    executorStream: [WITNESS],
    execute: executeEffect,
  },
  {
    name: 'manage-effect · layer target · remove',
    document: documentWithExistingEffect,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'remove', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance' } }),
    derivationStream: [],
    executorStream: [WITNESS],
    execute: executeEffect,
  },
  {
    name: 'add-adjustment · document target',
    document: fixture,
    request: (document) => ({ family: 'add-adjustment', documentBinding: documentBinding(document), layerBinding: null, proposal: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } } }),
    derivationStream: [NODE_A, LAYER_A],
    executorStream: [WITNESS, NODE_A, LAYER_A],
    execute: executeAdjustment,
  },
  {
    name: 'add-adjustment · raster layer target',
    document: fixture,
    request: (document) => ({ family: 'add-adjustment', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.5 }, opacityBps: 6_000 } }),
    derivationStream: [NODE_A],
    executorStream: [WITNESS, NODE_A],
    execute: executeAdjustment,
  },
  {
    name: 'add-adjustment · group layer target',
    document: groupDocument,
    request: (document) => ({ family: 'add-adjustment', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.3 } } }),
    derivationStream: [NODE_A],
    executorStream: [WITNESS, NODE_A],
    execute: executeAdjustment,
  },
  {
    name: 'set-layer-properties · visibility',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1', visible: false } }),
    derivationStream: [],
    executorStream: [],
    execute: executeProperties,
  },
  {
    name: 'set-layer-properties · opacity',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1', opacityBps: 4_200 } }),
    derivationStream: [],
    executorStream: [],
    execute: executeProperties,
  },
  {
    name: 'set-layer-properties · blend mode',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1', blendMode: 'multiply' } }),
    derivationStream: [],
    executorStream: [],
    execute: executeProperties,
  },
  {
    name: 'set-layer-properties · combined',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1', visible: false, opacityBps: 2_500, blendMode: 'screen' } }),
    derivationStream: [],
    executorStream: [],
    execute: executeProperties,
  },
];

beforeEach(() => useEditorStore.getState().setDocument(null));
afterEach(() => vi.restoreAllMocks());

describe('agent proposal preview document parity', () => {
  it('covers every previewable family, target, and effect action', () => {
    expect(SUCCESS_CASES).toHaveLength(12);
  });

  for (const testCase of SUCCESS_CASES) {
    it(`derives the executor after-shape for ${testCase.name}`, async () => {
      const source = testCase.document();
      const request = testCase.request(source);
      const sourceLayers = source.layers;
      const unrelatedLayerRef = source.layers[0]!;
      const before = snapshot(source);

      // ── Derivation half. The store is deliberately empty: a derivation that
      // needed a store would fail here rather than quietly reading one.
      const derivedResult = await withScriptedIdentity(testCase.derivationStream, () =>
        deriveAgentProposalPreviewDocumentV1(source, request));

      expect(derivedResult.code).toBe('derived');
      if (derivedResult.code !== 'derived') return;
      expect(useEditorStore.getState().document).toBeNull();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
      expect(snapshot(source), 'derivation must not mutate its source').toBe(before);
      expect(source.layers).toBe(sourceLayers);
      expect(source.layers[0]).toBe(unrelatedLayerRef);
      expect(source.revision).toBe(8);

      // ── Executor half, against the same source object.
      useEditorStore.getState().setDocument(source);
      let publication: ExactAgentPublication | null = null;
      const result = await withScriptedIdentity(testCase.executorStream, () =>
        testCase.execute(source, request, (value) => { publication = value; }));

      expect(result.code).toBe('committed');
      expect(publication).not.toBeNull();
      const witnessed = publication as unknown as ExactAgentPublication;

      // The whole claim, with no normalization and no ignored field.
      expect(derivedResult.document).toEqual(witnessed.after);
      expect(witnessed.published).toEqual({ ...witnessed.after, revision: witnessed.after.revision + 1 });
      expect(canvasRenderCopy(derivedResult.document, -2)).toEqual({ ...witnessed.after, revision: -2 });
      expect(derivedResult.document.revision).toBe(source.revision);
    });
  }
});

interface RejectionCase {
  readonly name: string;
  readonly document: () => Document;
  readonly request: (document: Document) => ProposalPreviewableRequestV1;
  readonly execute: SuccessCase['execute'];
  readonly code: string;
}

const REJECTION_CASES: readonly RejectionCase[] = [
  {
    name: 'manage-effect · unparsable proposal',
    document: fixture,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'update' } }),
    execute: executeEffect,
    code: 'invalid-effect',
  },
  {
    name: 'manage-effect · stale document binding',
    document: fixture,
    request: (document) => ({ family: 'manage-effect', documentBinding: { documentId: 'other-document', revision: document.revision }, layerBinding: layerBinding(document), proposal: { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } } }),
    execute: executeEffect,
    code: 'document-changed',
  },
  {
    name: 'manage-effect · stale revision',
    document: fixture,
    request: (document) => ({ family: 'manage-effect', documentBinding: { documentId: document.id, revision: document.revision - 1 }, layerBinding: layerBinding(document), proposal: { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } } }),
    execute: executeEffect,
    code: 'revision-changed',
  },
  {
    name: 'manage-effect · hostile prototype binding',
    document: fixture,
    request: (document) => ({ family: 'manage-effect', documentBinding: Object.assign(Object.create({}), documentBinding(document)), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } } }),
    execute: executeEffect,
    code: 'document-changed',
  },
  {
    name: 'manage-effect · handle mismatch',
    document: fixture,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document, 'layer-2'), proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } } }),
    execute: executeEffect,
    code: 'handle-invalid',
  },
  {
    name: 'manage-effect · no-op update',
    document: documentWithExistingEffect,
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { vibrance: 0 } } }),
    execute: executeEffect,
    code: 'no-op',
  },
  {
    name: 'manage-effect · locked target',
    document: () => { const document = fixture(); document.layers[0]!.locked = true; return document; },
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } } }),
    execute: executeEffect,
    code: 'target-locked',
  },
  {
    name: 'manage-effect · live selection',
    document: () => { const document = fixture(); document.selection = createFullSelection(20, 20); return document; },
    request: (document) => ({ family: 'manage-effect', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } } }),
    execute: executeEffect,
    code: 'selection-active',
  },
  {
    name: 'add-adjustment · unparsable proposal',
    document: fixture,
    request: (document) => ({ family: 'add-adjustment', documentBinding: documentBinding(document), layerBinding: null, proposal: { action: 'add' } }),
    execute: executeAdjustment,
    code: 'invalid-adjustment',
  },
  {
    name: 'add-adjustment · adjustment-layer target is incompatible',
    document: () => {
      const adjustment = createAdjustmentLayer({ id: 'adjustment-layer', name: 'Curve', width: 20, height: 20, effects: [] });
      const document = createDocument({ id: 'private-document', name: 'Private', width: 20, height: 20, layers: [adjustment], activeLayerId: adjustment.id });
      document.revision = 8;
      return document;
    },
    request: (document) => ({ family: 'add-adjustment', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.5 } } }),
    execute: executeAdjustment,
    code: 'target-incompatible',
  },
  {
    name: 'add-adjustment · locked target',
    document: () => { const document = fixture(); document.layers[0]!.locked = true; return document; },
    request: (document) => ({ family: 'add-adjustment', documentBinding: documentBinding(document), layerBinding: layerBinding(document), proposal: { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.5 } } }),
    execute: executeAdjustment,
    code: 'target-locked',
  },
  {
    name: 'add-adjustment · live selection',
    document: () => { const document = fixture(); document.selection = createFullSelection(20, 20); return document; },
    request: (document) => ({ family: 'add-adjustment', documentBinding: documentBinding(document), layerBinding: null, proposal: { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } } }),
    execute: executeAdjustment,
    code: 'selection-active',
  },
  {
    name: 'set-layer-properties · unparsable proposal',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1' } }),
    execute: executeProperties,
    code: 'invalid-properties',
  },
  {
    name: 'set-layer-properties · stale revision',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: { documentId: document.id, revision: document.revision - 1, handle: 'layer-1' }, proposal: { layer: 'layer-1', visible: false } }),
    execute: executeProperties,
    code: 'revision-changed',
  },
  {
    name: 'set-layer-properties · adjustment-layer blend is a semantic constraint',
    document: () => {
      const adjustment = createAdjustmentLayer({ id: 'adjustment-layer', name: 'Curve', width: 20, height: 20, effects: [] });
      const document = createDocument({ id: 'private-document', name: 'Private', width: 20, height: 20, layers: [adjustment], activeLayerId: adjustment.id });
      document.revision = 8;
      return document;
    },
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1', blendMode: 'multiply' } }),
    execute: executeProperties,
    code: 'semantic-constraint',
  },
  {
    name: 'set-layer-properties · non-group pass-through is a semantic constraint',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1', blendMode: 'pass-through' } }),
    execute: executeProperties,
    code: 'semantic-constraint',
  },
  {
    name: 'set-layer-properties · no-op',
    document: fixture,
    request: (document) => ({ family: 'set-layer-properties', layerBinding: layerBinding(document), proposal: { layer: 'layer-1', visible: true } }),
    execute: executeProperties,
    code: 'no-op',
  },
];

describe('agent proposal preview document rejection parity', () => {
  for (const testCase of REJECTION_CASES) {
    it(`refuses ${testCase.name} exactly as the executor does`, async () => {
      const source = testCase.document();
      const request = testCase.request(source);

      const derivedResult = deriveAgentProposalPreviewDocumentV1(source, request);
      expect(derivedResult).toEqual({ code: 'rejected', reason: testCase.code });

      useEditorStore.getState().setDocument(source);
      const historyBefore = useEditorStore.getState().history.undoStack.length;
      const result = await testCase.execute(source, request, () => {
        throw new Error('a refused proposal must never publish');
      });

      expect(result.code).toBe(testCase.code);
      expect(useEditorStore.getState().document).toBe(source);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore);
    });
  }
});

describe('non-canonical helper output', () => {
  it('is refused as after-invalid by the mapper before any canvas call', async () => {
    vi.resetModules();
    vi.doMock('@/lib/automation/agent/layer/agentEffectDocumentMutation', async () => {
      const actual = await vi.importActual<typeof import('@/lib/automation/agent/layer/agentEffectDocumentMutation')>(
        '@/lib/automation/agent/layer/agentEffectDocumentMutation',
      );
      return {
        ...actual,
        // A structurally non-canonical shape: a duplicated layer id. The exact
        // publication path refuses this; so must the preview mapper.
        agentEffectAfterDocumentV1: (before: Document) => ({ ...before, layers: [before.layers[0]!, { ...before.layers[0]! }] }),
      };
    });
    const { deriveAgentProposalPreviewDocumentV1: derive } = await import('@/lib/automation/agent/review/agentProposalPreviewDocument');
    const source = fixture();

    expect(derive(source, {
      family: 'manage-effect',
      documentBinding: documentBinding(source),
      layerBinding: layerBinding(source),
      proposal: { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } },
    })).toEqual({ code: 'rejected', reason: 'after-invalid' });

    vi.doUnmock('@/lib/automation/agent/layer/agentEffectDocumentMutation');
    vi.resetModules();
  });
});
