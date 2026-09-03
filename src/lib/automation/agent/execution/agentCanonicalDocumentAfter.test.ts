import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  binaryViewKind,
  isCanonicalAgentDocumentAfter,
} from '@/lib/automation/agent/execution/agentCanonicalDocumentAfter';
import { makeAdjustmentLayer, makeGroupLayer, makeRasterLayer, makeSingleLayerDocument } from '@/test/factories';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';

function documentWithLayers(layers: Layer[], overrides: Partial<Document> = {}): Document {
  const base = makeSingleLayerDocument();
  return { ...base, layers, activeLayerId: layers[0]?.id ?? null, ...overrides };
}

describe('isCanonicalAgentDocumentAfter', () => {
  it('accepts an unbumped after-shape that appends a root adjustment layer', () => {
    const before = makeSingleLayerDocument();
    const after: Document = { ...before, layers: [...before.layers, makeAdjustmentLayer({ width: before.width, height: before.height })] };

    expect(isCanonicalAgentDocumentAfter(before, after)).toBe(true);
  });

  it('rejects identity, revision, dimension, and DPI drift', () => {
    const before = makeSingleLayerDocument();

    expect(isCanonicalAgentDocumentAfter(before, { ...before, id: 'other' })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, { ...before, revision: before.revision + 1 })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, { ...before, width: before.width + 1 })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, { ...before, height: before.height + 1 })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, { ...before, dpi: before.dpi + 1 })).toBe(false);
  });

  it('rejects a non-positive or non-integer canvas geometry', () => {
    const before = { ...makeSingleLayerDocument(), width: 0 };

    expect(isCanonicalAgentDocumentAfter(before, { ...before })).toBe(false);
    const fractional = { ...makeSingleLayerDocument(), width: 10.5 };
    expect(isCanonicalAgentDocumentAfter(fractional, { ...fractional })).toBe(false);
    const zeroDpi = { ...makeSingleLayerDocument(), dpi: 0 };
    expect(isCanonicalAgentDocumentAfter(zeroDpi, { ...zeroDpi })).toBe(false);
  });

  it('requires binary storage of the right kind for selection and colour profile', () => {
    const before = makeSingleLayerDocument();
    const selection = (width: number, height: number, data: Float32Array): Selection =>
      ({ id: 'sel', width, height, data, bounds: null, feather: 0 });

    expect(isCanonicalAgentDocumentAfter(before, { ...before, embeddedColorProfile: new Uint8Array([1, 2]) })).toBe(true);
    expect(isCanonicalAgentDocumentAfter(before, {
      ...before,
      embeddedColorProfile: new Float32Array([1]) as unknown as Uint8Array,
    })).toBe(false);

    const size = before.width * before.height;
    expect(isCanonicalAgentDocumentAfter(before, {
      ...before,
      selection: selection(before.width, before.height, new Float32Array(size)),
    })).toBe(true);
    expect(isCanonicalAgentDocumentAfter(before, {
      ...before,
      selection: selection(before.width, before.height, new Float32Array(size - 1)),
    })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, {
      ...before,
      selection: selection(before.width - 1, before.height, new Float32Array(size)),
    })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, {
      ...before,
      selection: selection(before.width, before.height, new Uint8Array(size) as unknown as Float32Array),
    })).toBe(false);
  });

  it('rejects a duplicated layer id and an unsupported layer type', () => {
    const layer = makeRasterLayer();
    const before = documentWithLayers([layer]);

    expect(isCanonicalAgentDocumentAfter(before, { ...before, layers: [layer, { ...layer }] })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, {
      ...before,
      layers: [{ ...layer, type: 'text' as unknown as Layer['type'] }],
    })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, {
      ...before,
      layers: [{ ...layer, id: '' }],
      activeLayerId: null,
    })).toBe(false);
  });

  it('rejects an active layer that is not in the after-shape', () => {
    const layer = makeRasterLayer();
    const before = documentWithLayers([layer]);

    expect(isCanonicalAgentDocumentAfter(before, { ...before, activeLayerId: 'missing' })).toBe(false);
    expect(isCanonicalAgentDocumentAfter(before, { ...before, activeLayerId: null })).toBe(true);
  });

  it('rejects parentage and clipping that are not already normalized', () => {
    const group = makeGroupLayer();
    const child = makeRasterLayer({ parentId: group.id });
    const normalized = documentWithLayers([group, child]);

    expect(isCanonicalAgentDocumentAfter(normalized, normalized)).toBe(true);
    // A child whose parent id names no group in the stack must be normalized
    // away before publication, so an un-normalized shape is refused.
    const orphan = { ...child, parentId: 'no-such-group' };
    expect(isCanonicalAgentDocumentAfter(normalized, { ...normalized, layers: [group, orphan] })).toBe(false);
  });

  it('fails closed on a hostile getter', () => {
    const before = makeSingleLayerDocument();
    const hostile = Object.defineProperty({ ...before }, 'layers', {
      enumerable: true,
      get() { throw new Error('hostile'); },
    }) as Document;

    expect(isCanonicalAgentDocumentAfter(before, hostile)).toBe(false);
  });
});

describe('binaryViewKind', () => {
  it('names the built-in view prototypes and refuses everything else', () => {
    expect(binaryViewKind(new Uint8Array(1))).toBe('u8');
    expect(binaryViewKind(new Float32Array(1))).toBe('f32');
    expect(binaryViewKind(new DataView(new ArrayBuffer(1)))).toBe('dv');
    expect(binaryViewKind({})).toBeUndefined();
    expect(binaryViewKind([])).toBeUndefined();
  });
});

describe('agentCanonicalDocumentAfter neutrality', () => {
  const source = readFileSync(new URL('./agentCanonicalDocumentAfter.ts', import.meta.url), 'utf8');
  const importSpecifiers = [
    ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
    ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
  ].map((match) => match[1]!);

  it('is a pure shape invariant with no store, history, gate, or executor edge', () => {
    expect([...importSpecifiers].sort()).toEqual(['@/model/Document', '@/model/LayerClipping']);
    for (const token of ['useEditorStore', 'executionGate', 'commitDocumentChange', 'Execution', 'Witness'] as const) {
      expect(source, `validator must not reference ${token}`).not.toContain(token);
    }
  });
});
