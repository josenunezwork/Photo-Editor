import { describe, expect, it } from 'vitest';

import {
  OP_PRESETS,
  getPreset,
  instantiateOpPresetNodes,
  loadCustomPresets,
  opPresetInstanceKey,
  validOpPresetNodeCount,
  type OpPreset,
} from '@/engine/ops/presets';
import { lookNodes, rememberLook, replaceLook } from '@/lib/effect/lookOnLayer';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';

import {
  createLookPresetPreview,
  documentForLookPresetPreview,
  lookPresetPreviewMatches,
  lookPresetPreviewSummary,
} from './lookPresetPreview';

function previewDocument() {
  const background = createRasterLayer({ id: 'background', name: 'Background', width: 320, height: 180 });
  const subject = createRasterLayer({ id: 'subject', name: 'Subject', width: 320, height: 180 });

  return createDocument({
    id: 'look-preview-document',
    name: 'Look preview',
    width: 320,
    height: 180,
    layers: [background, subject],
    activeLayerId: subject.id,
  });
}

describe('look preset materialization', () => {
  it('materializes identical ids, params, and procedural seeds for the same canonical key', () => {
    const preset = getPreset('portra-soft');

    if (!preset) {
      throw new Error('Expected Portra Soft');
    }

    const key = opPresetInstanceKey('document:one', 7, 'layer:subject', preset.id);
    const first = instantiateOpPresetNodes(preset, key);
    const second = instantiateOpPresetNodes(preset, key);
    const nextRevision = instantiateOpPresetNodes(
      preset,
      opPresetInstanceKey('document:one', 8, 'layer:subject', preset.id),
    );

    expect(second).toEqual(first);
    expect(nextRevision.map((node) => node.id)).not.toEqual(first.map((node) => node.id));
    expect(nextRevision.find((node) => node.type === 'film-grain')?.params.seed)
      .not.toBe(first.find((node) => node.type === 'film-grain')?.params.seed);
  });

  it('preserves explicit seeds and enabled state, clamps opacity, and filters unsupported nodes', () => {
    const preset: OpPreset = {
      id: 'custom-seeded',
      label: 'Custom Seeded',
      nodes: [
        { type: 'film-grain', params: { intensity: 0.2, seed: 42 }, opacity: 3, enabled: false },
        { type: 'unsupported-op' as OpPreset['nodes'][number]['type'] },
      ],
    };
    const nodes = instantiateOpPresetNodes(preset, 'custom-key');

    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ enabled: false, opacity: 1, type: 'film-grain' });
    expect(nodes[0]?.params.seed).toBe(42);
  });

  it('materializes every built-in preset with unique valid node ids', () => {
    for (const preset of OP_PRESETS) {
      const nodes = instantiateOpPresetNodes(preset, 'all-built-ins:' + preset.id);

      expect(nodes).toHaveLength(preset.nodes.length);
      expect(new Set(nodes.map((node) => node.id)).size).toBe(nodes.length);
    }
  });

  it('sanitizes malformed and obsolete persisted nodes before render or materialization', () => {
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const stored = JSON.stringify([
      {
        id: 'legacy-custom',
        label: 'Legacy Custom',
        nodes: [null, { type: 'removed-op' }, { type: 'vibrance', params: { vibrance: 0.25 } }],
      },
    ]);

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: () => stored },
    });

    try {
      const presets = loadCustomPresets();

      expect(presets).toHaveLength(1);
      expect(presets[0]?.nodes).toEqual([{ type: 'vibrance', params: { vibrance: 0.25 } }]);
      expect(validOpPresetNodeCount(presets[0]!)).toBe(1);
      expect(instantiateOpPresetNodes(presets[0]!, 'legacy-key')).toHaveLength(1);
    } finally {
      if (originalLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    }
  });
});

describe('look preset preview documents', () => {
  it('appends prepared nodes only to a compositor-derived active layer', () => {
    const document = previewDocument();
    const preset = getPreset('warm-sunset');

    if (!preset) {
      throw new Error('Expected Warm Sunset');
    }

    const canonicalJson = JSON.stringify(document);
    const preview = createLookPresetPreview(document, 'subject', preset, -2);
    const derived = documentForLookPresetPreview(document, preview);

    expect(preview).not.toBeNull();
    expect(derived).not.toBe(document);
    expect(derived.revision).toBe(-2);
    expect(derived.layers).not.toBe(document.layers);
    expect(derived.layers[0]).toBe(document.layers[0]);
    expect(derived.layers[1]).not.toBe(document.layers[1]);
    expect(derived.layers[1]?.effects).toEqual(preview?.nodes);
    expect(JSON.stringify(document)).toBe(canonicalJson);
  });

  it('returns the canonical document for stale or forged preview metadata', () => {
    const document = previewDocument();
    const preset = getPreset('vivid');

    if (!preset) {
      throw new Error('Expected Vivid');
    }

    const preview = createLookPresetPreview(document, 'subject', preset, -2);
    const revisedDocument = { ...document, revision: document.revision + 1 };
    const differentActiveLayer = { ...document, activeLayerId: 'background' };

    expect(documentForLookPresetPreview(document, null)).toBe(document);
    expect(documentForLookPresetPreview(revisedDocument, preview)).toBe(revisedDocument);
    expect(documentForLookPresetPreview(document, preview ? { ...preview, renderRevision: -1 } : null)).toBe(document);
    expect(documentForLookPresetPreview(differentActiveLayer, preview)).toBe(differentActiveLayer);
  });

  it('rejects group targets, empty presets, and unsupported preset stacks', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 100, height: 100 });
    const groupDocument = createDocument({
      id: 'group-document',
      name: 'Group',
      width: 100,
      height: 100,
      layers: [group],
      activeLayerId: group.id,
    });
    const empty: OpPreset = { id: 'empty', label: 'Empty', nodes: [] };
    const unsupported: OpPreset = {
      id: 'unsupported',
      label: 'Unsupported',
      nodes: [{ type: 'not-real' as OpPreset['nodes'][number]['type'] }],
    };

    expect(createLookPresetPreview(groupDocument, group.id, OP_PRESETS[0]!, -2)).toBeNull();
    expect(createLookPresetPreview(previewDocument(), 'subject', empty, -2)).toBeNull();
    expect(createLookPresetPreview(previewDocument(), 'subject', unsupported, -2)).toBeNull();
  });

  it('fades every effect of a look by the chosen strength, and a new strength is a new preview', () => {
    const document = previewDocument();
    const preset = getPreset('portra-soft')!;
    const full = createLookPresetPreview(document, 'subject', preset, nextTransientRenderRevision(0))!;
    const half = createLookPresetPreview(document, 'subject', preset, nextTransientRenderRevision(0), null, 0.5)!;
    expect(half.nodes.map((node) => node.id)).toEqual(full.nodes.map((node) => node.id));
    expect(half.nodes.map((node) => node.params)).toEqual(full.nodes.map((node) => node.params));
    half.nodes.forEach((node, index) => expect(node.opacity).toBeCloseTo((full.nodes[index]!.opacity ?? 1) / 2));
    expect(lookPresetPreviewMatches(half, document, 'subject', preset, 0.5)).toBe(true);
    expect(lookPresetPreviewMatches(half, document, 'subject', preset)).toBe(false);
  });

  it('guards matching by canonical target and current custom-preset content', () => {
    const document = previewDocument();
    const preset: OpPreset = {
      id: 'custom',
      label: 'Custom',
      nodes: [{ type: 'vibrance', params: { vibrance: 0.2 } }],
    };
    const preview = createLookPresetPreview(document, 'subject', preset, -2);

    expect(lookPresetPreviewMatches(preview, document, 'subject', preset)).toBe(true);
    expect(lookPresetPreviewMatches(preview, document, 'subject', {
      ...preset,
      nodes: [{ type: 'vibrance', params: { vibrance: 0.8 } }],
    })).toBe(false);
    expect(lookPresetPreviewMatches(preview, document, 'subject', {
      ...preset,
      label: 'Renamed Custom',
    })).toBe(false);
    expect(lookPresetPreviewMatches(preview, { ...document, revision: 2 }, 'subject', preset)).toBe(false);
  });

  it('summarizes valid nodes and shares a decreasing transient revision sequence', () => {
    const document = previewDocument();
    const preset = getPreset('warm-sunset');

    if (!preset) {
      throw new Error('Expected Warm Sunset');
    }

    const blendRevision = nextTransientRenderRevision(-1);
    const lookRevision = nextTransientRenderRevision(blendRevision);
    const preview = createLookPresetPreview(document, 'subject', preset, lookRevision);

    expect([blendRevision, lookRevision]).toEqual([-2, -3]);
    expect(preview && lookPresetPreviewSummary(preview)).toEqual({
      nodeCount: preset.nodes.length,
      presetId: 'warm-sunset',
      presetLabel: 'Warm Sunset',
    });
  });
});

describe('a look on a photo under adjustment layers', () => {
  const size = { width: 320, height: 180 };
  const photo = createRasterLayer({ id: 'photo', name: 'Photo', ...size });
  const correction = (id: string) => createAdjustmentLayer({ id, name: 'Photo', ...size, effects: [] });
  const wear = (document: Document, preset: OpPreset | null): Document => {
    const placed = replaceLook(document, 'photo', preset ? lookNodes(document, 'photo', preset, null, 1) : [], preset?.label ?? '');
    if (!placed.ok) throw new Error(placed.message);
    if (preset) rememberLook({ preset, strength: 1, photo: null, nodes: placed.nodes });
    return placed.document;
  };
  const stack = ({ layers }: Document) => layers.map(({ effects, id, name }) => (effects.length > 0 ? name + ' ' + effects.length : id));

  it('lies over every one of them, also over one made after the look before it', () => {
    const corrected = createDocument({ id: 'corrected', name: 'Photo', ...size, layers: [photo, correction('cooler')], activeLayerId: 'photo' });
    const sepia = wear(corrected, getPreset('sepia')!);
    expect(stack(sepia)).toEqual(['photo', 'cooler', 'Sepia 2']);
    expect(sepia.activeLayerId).toBe('photo');
    const vivid = wear({ ...sepia, layers: [...sepia.layers, correction('lighter')] }, getPreset('vivid')!);
    expect(stack(vivid)).toEqual(['photo', 'cooler', 'lighter', 'Vivid ' + getPreset('vivid')!.nodes.length]);
    expect(stack(wear(vivid, null))).toEqual(['photo', 'cooler', 'lighter']);
  });

  it('stays on the photo where one over them would reach the layers under it too', () => {
    const under = createRasterLayer({ id: 'under', name: 'Under', ...size });
    const document = createDocument({ id: 'two', name: 'Two', ...size, layers: [under, photo, correction('cooler')], activeLayerId: 'photo' });
    expect(stack(wear(document, getPreset('sepia')!))).toEqual(['under', 'Photo 2', 'cooler']);
  });
});
