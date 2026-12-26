import { describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_LOOK_REVISION,
  OP_PRESETS,
  getPreset,
  instantiateOpPresetNodes,
  isSupportedOpPresetNode,
  loadCustomPresets,
  opPresetButtonMeta,
  opPresetInstanceKey,
  persistCustomPresets,
  validOpPresetNodeCount,
  type OpPreset,
  type OpPresetNode,
} from './presets';
import { resolveRecordedLookPreset } from '@/lib/automation/recorded/recordedEffectRender';
import { createGimpshopArchive, readGimpshopManifest, parseEffects } from '@/lib/project/gimpshop';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { unzipSync } from 'fflate';
import {
  CURVE_CHANNELS,
  LEVELS_CHANNELS,
  OP_DEFINITIONS,
  createAdjustmentNode,
  defaultCurveMap,
  defaultGradientRamp,
  defaultLevelsMap,
  getOpDefinition,
  isAdjustmentParamValue,
  isCurveMap,
  isGradientRamp,
  isLevelsMap,
  isOpParamValue,
} from './registry';

const CUSTOM_PRESETS_KEY = 'gimpshop:customPresets';

function writeRaw(value: string): void {
  localStorage.setItem(CUSTOM_PRESETS_KEY, value);
}

describe('loadCustomPresets — malformed localStorage input', () => {
  it('excludes document-owned 3D LUT references from reusable Looks', () => {
    expect(isSupportedOpPresetNode({ type: '3d-lut', params: { assetId: 'lut-a', digest: 'sha256:' + 'a'.repeat(64) } })).toBe(false);
  });
  it('returns [] when the key is missing', () => {
    expect(loadCustomPresets()).toEqual([]);
  });

  it('returns [] when localStorage is unavailable', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: undefined,
    });
    try {
      expect(loadCustomPresets()).toEqual([]);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('returns [] when the stored value is empty string', () => {
    writeRaw('');
    expect(loadCustomPresets()).toEqual([]);
  });

  it('returns [] on non-JSON garbage instead of throwing', () => {
    writeRaw('{not json at all');
    expect(loadCustomPresets()).toEqual([]);
  });

  it('returns [] when the JSON root is not an array', () => {
    writeRaw(JSON.stringify({ id: 'x', label: 'X', nodes: [] }));
    expect(loadCustomPresets()).toEqual([]);
  });

  it('returns [] when the JSON root is a primitive', () => {
    writeRaw(JSON.stringify('a string'));
    expect(loadCustomPresets()).toEqual([]);
    writeRaw(JSON.stringify(42));
    expect(loadCustomPresets()).toEqual([]);
    writeRaw(JSON.stringify(null));
    expect(loadCustomPresets()).toEqual([]);
  });

  it('drops junk array entries (non-objects, wrong-typed id/label/nodes)', () => {
    writeRaw(
      JSON.stringify([
        null,
        42,
        'nope',
        { id: 5, label: 'bad-id', nodes: [] },
        { id: 'ok', label: 7, nodes: [] },
        { id: 'ok', label: 'ok', nodes: 'not-an-array' },
        { label: 'missing-id', nodes: [] },
      ]),
    );
    expect(loadCustomPresets()).toEqual([]);
  });

  it('keeps a valid preset while dropping unsupported node types within it', () => {
    writeRaw(
      JSON.stringify([
        {
          id: 'mine',
          label: 'Mine',
          nodes: [
            { type: 'vibrance', params: { vibrance: 0.3 } },
            { type: 'totally-made-up-op', params: { foo: 1 } },
            { type: 'brightness-contrast', params: { contrast: 0.1 } },
            null,
            { params: { x: 1 } },
          ],
        },
      ]),
    );

    const loaded = loadCustomPresets();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('mine');
    expect(loaded[0].label).toBe('Mine');
    expect(loaded[0].nodes).toEqual([
      { type: 'vibrance', params: { vibrance: 0.3 } },
      { type: 'brightness-contrast', params: { contrast: 0.1 } },
    ]);
  });

  it('keeps a preset even when all its nodes are unsupported (empty node list)', () => {
    writeRaw(
      JSON.stringify([{ id: 'empty', label: 'Empty', nodes: [{ type: 'bogus-op' }] }]),
    );
    const loaded = loadCustomPresets();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].nodes).toEqual([]);
  });
});

describe('persist -> load round-trip', () => {
  it('materializes a raw legacy Gradient Map preset as an exact ramp with retained fade', () => {
    writeRaw(JSON.stringify([{ id: 'legacy-map', label: 'Legacy Map', nodes: [{ type: 'gradient-map', opacity: 0.5, params: { shadow: '#102030', highlight: '#e0d0c0', mix: 0.4 } }] }]));
    const loaded = loadCustomPresets();
    const [node] = instantiateOpPresetNodes(loaded[0]!, 'legacy-instance');
    expect(node).toMatchObject({ opacity: 0.2, params: { gradient: { stops: [{ offset: 0, color: '#102030' }, { offset: 1, color: '#e0d0c0' }] } } });
    expect(node?.params).not.toHaveProperty('mix');
    expect(node?.params).not.toHaveProperty('shadow');
    expect(node?.params).not.toHaveProperty('highlight');
  });

  it('round-trips supported presets to structural equality', () => {
    const presets: OpPreset[] = [
      {
        id: 'custom-a',
        label: 'Custom A',
        nodes: [
          { type: 'vibrance', params: { vibrance: 0.4, saturation: -0.1 }, opacity: 0.8, enabled: true },
          { type: 'vignette', params: { amount: -0.3 }, enabled: false },
        ],
      },
      {
        id: 'custom-b',
        label: 'Custom B',
        nodes: [{ type: 'brightness-contrast', params: { contrast: 0.2 } }],
      },
    ];

    persistCustomPresets(presets);
    expect(loadCustomPresets()).toEqual(presets);
  });

  it('persists an empty list as a valid round-trip', () => {
    persistCustomPresets([]);
    expect(localStorage.getItem(CUSTOM_PRESETS_KEY)).toBe('[]');
    expect(loadCustomPresets()).toEqual([]);
  });

  it('ignores localStorage write failures', () => {
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    try {
      expect(() => persistCustomPresets([])).not.toThrow();
      expect(setItem).toHaveBeenCalledExactlyOnceWith(CUSTOM_PRESETS_KEY, '[]');
    } finally {
      setItem.mockRestore();
    }
  });

  it('strips unsupported nodes on the load half of the round-trip', () => {
    // persist writes verbatim; load is the sanitizing boundary.
    const dirty = [
      {
        id: 'dirty',
        label: 'Dirty',
        nodes: [
          { type: 'vibrance', params: { vibrance: 0.2 } },
          { type: 'made-up', params: {} },
        ],
      },
    ] as unknown as OpPreset[];
    persistCustomPresets(dirty);
    const loaded = loadCustomPresets();
    expect(loaded[0].nodes).toEqual([{ type: 'vibrance', params: { vibrance: 0.2 } }]);
  });
});

describe('isSupportedOpPresetNode', () => {
  it('accepts a node whose type is a registered op', () => {
    expect(isSupportedOpPresetNode({ type: 'vibrance' })).toBe(true);
  });

  it('rejects non-objects, missing type, and unregistered types', () => {
    expect(isSupportedOpPresetNode(null)).toBe(false);
    expect(isSupportedOpPresetNode(undefined)).toBe(false);
    expect(isSupportedOpPresetNode('vibrance')).toBe(false);
    expect(isSupportedOpPresetNode(42)).toBe(false);
    expect(isSupportedOpPresetNode({})).toBe(false);
    expect(isSupportedOpPresetNode({ type: 123 })).toBe(false);
    expect(isSupportedOpPresetNode({ type: 'no-such-op' })).toBe(false);
  });
});

describe('instantiateOpPresetNodes', () => {
  const instanceKey = opPresetInstanceKey('doc-1', 3, 'layer-1', 'preset-x');

  it('drops unsupported nodes and materializes only supported ones', () => {
    const preset: OpPreset = {
      id: 'p',
      label: 'P',
      nodes: [
        { type: 'vibrance', params: { vibrance: 0.5 } },
        { type: 'not-real' as OpPresetNode['type'] },
        { type: 'brightness-contrast', params: { contrast: 0.3 } },
      ],
    };
    const nodes = instantiateOpPresetNodes(preset, instanceKey);
    expect(nodes.map((n) => n.type)).toEqual(['vibrance', 'brightness-contrast']);
    expect(nodes[0].params.vibrance).toBe(0.5);
    expect(nodes[1].params.contrast).toBe(0.3);
  });

  it('produces deterministic ids and params for the same instance key', () => {
    const preset: OpPreset = { id: 'p', label: 'P', nodes: [{ type: 'vibrance', params: { vibrance: 0.2 } }] };
    const a = instantiateOpPresetNodes(preset, instanceKey);
    const b = instantiateOpPresetNodes(preset, instanceKey);
    expect(a).toEqual(b);
    expect(a[0].id).toBe(b[0].id);
  });

  it('yields different node ids for different instance keys', () => {
    const preset: OpPreset = { id: 'p', label: 'P', nodes: [{ type: 'vibrance' }] };
    const a = instantiateOpPresetNodes(preset, instanceKey);
    const b = instantiateOpPresetNodes(preset, opPresetInstanceKey('doc-1', 4, 'layer-1', 'preset-x'));
    expect(a[0].id).not.toBe(b[0].id);
  });

  it('preserves an explicit seed supplied by the preset node', () => {
    const preset: OpPreset = {
      id: 'grain',
      label: 'Grain',
      nodes: [{ type: 'film-grain', params: { intensity: 0.1, seed: 4242 } }],
    };
    const nodes = instantiateOpPresetNodes(preset, instanceKey);
    expect(nodes[0].params.seed).toBe(4242);
  });

  it('injects a deterministic seed when the preset node omits one', () => {
    const preset: OpPreset = {
      id: 'grain',
      label: 'Grain',
      nodes: [{ type: 'film-grain', params: { intensity: 0.1 } }],
    };
    const first = instantiateOpPresetNodes(preset, instanceKey);
    const second = instantiateOpPresetNodes(preset, instanceKey);
    const seed = first[0].params.seed;
    // Deterministic: repeated instantiation with the same key reproduces the seed...
    expect(second[0].params.seed).toBe(seed);
    // ...and it lands in the injected range, distinct from createAdjustmentNode's Math.random.
    expect(typeof seed).toBe('number');
    expect(seed as number).toBeGreaterThanOrEqual(0);
    expect(seed as number).toBeLessThan(10000);
    // A different instance key produces a different deterministic seed.
    const other = instantiateOpPresetNodes(preset, opPresetInstanceKey('doc-2', 3, 'layer-1', 'preset-x'));
    expect(other[0].params.seed).not.toBe(seed);
  });

  it('injects a deterministic seed when a seeded node has no params object', () => {
    const preset: OpPreset = {
      id: 'grain-with-defaults',
      label: 'Grain With Defaults',
      nodes: [{ type: 'film-grain' }],
    };
    const nodes = instantiateOpPresetNodes(preset, instanceKey);
    expect(typeof nodes[0].params.seed).toBe('number');
  });

  it('clamps opacity into [0,1] and defaults to node opacity for invalid values', () => {
    const preset: OpPreset = {
      id: 'op',
      label: 'Op',
      nodes: [
        { type: 'vibrance', opacity: 2.5 },
        { type: 'vibrance', opacity: -1 },
        { type: 'vibrance', opacity: 0.4 },
        { type: 'vibrance', opacity: Number.NaN },
        { type: 'vibrance', opacity: Number.POSITIVE_INFINITY },
        { type: 'vibrance' },
      ],
    };
    const nodes = instantiateOpPresetNodes(preset, instanceKey);
    expect(nodes[0].opacity).toBe(1);
    expect(nodes[1].opacity).toBe(0);
    expect(nodes[2].opacity).toBe(0.4);
    // NaN / Infinity are not finite -> fall back to the created node's default opacity (1).
    expect(nodes[3].opacity).toBe(1);
    expect(nodes[4].opacity).toBe(1);
    expect(nodes[5].opacity).toBe(1);
  });

  it('applies an explicit enabled:false override and defaults to enabled otherwise', () => {
    const preset: OpPreset = {
      id: 'en',
      label: 'En',
      nodes: [
        { type: 'vibrance', enabled: false },
        { type: 'vibrance', enabled: true },
        { type: 'vibrance' },
      ],
    };
    const nodes = instantiateOpPresetNodes(preset, instanceKey);
    expect(nodes[0].enabled).toBe(false);
    expect(nodes[1].enabled).toBe(true);
    expect(nodes[2].enabled).toBe(true);
  });

  it('deep-clones array params so instances do not share references', () => {
    const shared = [-0.15, 0, 0.12];
    const preset: OpPreset = {
      id: 'cb',
      label: 'CB',
      nodes: [{ type: 'color-balance', params: { cyanRed: shared } }],
    };
    const nodes = instantiateOpPresetNodes(preset, instanceKey);
    expect(nodes[0].params.cyanRed).toEqual(shared);
    expect(nodes[0].params.cyanRed).not.toBe(shared);
  });
});

describe('validOpPresetNodeCount', () => {
  it('counts only supported nodes', () => {
    expect(
      validOpPresetNodeCount({
        nodes: [
          { type: 'vibrance' },
          { type: 'nope' as OpPresetNode['type'] },
          { type: 'vignette' },
        ],
      }),
    ).toBe(2);
  });
});

describe('opPresetButtonMeta', () => {
  const preset = { label: 'Vivid', nodes: [{ type: 'vibrance' }, { type: 'brightness-contrast' }] as OpPresetNode[] };

  it('canApplyToLayer=false branch prompts to select a layer', () => {
    const meta = opPresetButtonMeta(preset, false);
    expect(meta.ariaLabel).toContain('Select a raster or adjustment layer');
    expect(meta.ariaLabel).toContain('Vivid');
    expect(meta.tooltip).toContain('editable layer effects');
  });

  it('zero-valid-nodes branch reports the preset is unusable', () => {
    const meta = opPresetButtonMeta({ label: 'Bogus', nodes: [{ type: 'x' as OpPresetNode['type'] }] }, true);
    expect(meta.ariaLabel).toContain('has no effects this version can use');
    expect(meta.tooltip).toContain('cannot be previewed or applied');
  });

  it('applicable branch reports the editable node count with correct pluralization', () => {
    const many = opPresetButtonMeta(preset, true);
    expect(many.ariaLabel).toContain('Apply Vivid');
    expect(many.ariaLabel).toContain('2 effects');

    const single = opPresetButtonMeta({ label: 'One', nodes: [{ type: 'vibrance' }] }, true);
    expect(single.ariaLabel).toContain('1 effect');
    expect(single.ariaLabel).not.toContain('effects');
  });
});

it('keeps Portra shadows above the source black point and moderates noisy film looks', () => {
  const portra = OP_PRESETS.find(preset => preset.id === 'portra-soft')!;
  expect(instantiateOpPresetNodes(portra, 'portra').find(node => node.type === 'exposure')?.params.blackLevel).toBe(0);
  for (const id of ['vintage', 'bw-film']) {
    const nodes = instantiateOpPresetNodes(OP_PRESETS.find(preset => preset.id === id)!, id);
    expect(nodes.find(node => node.type === 'noise-rgb')).toMatchObject({ opacity: .25, params: { red: .012, green: .012, blue: .012 } });
  }
});

it('keeps pre-retune Look settings in saved projects and earlier recorded steps', async () => {
  const preRetuneWarmSunset = resolveRecordedLookPreset('warm-sunset');
  expect(preRetuneWarmSunset?.nodes.map((node) => node.type)).toEqual(['color-temperature', 'vibrance', 'vignette']);
  expect(resolveRecordedLookPreset('warm-sunset', BUILTIN_LOOK_REVISION)).toEqual(getPreset('warm-sunset'));
  expect(getPreset('warm-sunset')?.nodes.map((node) => node.type)).toEqual(['color-balance', 'curves', 'vibrance', 'vignette']);

  const savedNodes = instantiateOpPresetNodes(preRetuneWarmSunset!, opPresetInstanceKey('doc-old', 1, 'layer-1', 'warm-sunset'));
  const layer = { ...createRasterLayer({ id: 'layer-1', name: 'Photo', width: 2, height: 2 }), effects: savedNodes };
  const doc = createDocument({ id: 'doc-old', name: 'Old Look', width: 2, height: 2, layers: [layer] });
  const archive = await createGimpshopArchive({
    document: doc,
    encodeLayerPng: async () => new Uint8Array([137, 80, 78, 71]),
    encodeMaskPng: async () => new Uint8Array([137, 80, 78, 71]),
  });
  const manifest = readGimpshopManifest(unzipSync(archive)['manifest.json']);
  const reloaded = parseEffects(manifest.layers[0]?.effects);
  expect(reloaded.map((node) => ({ type: node.type, params: node.params, opacity: node.opacity }))).toEqual(
    savedNodes.map((node) => ({ type: node.type, params: node.params, opacity: node.opacity })),
  );
});

describe('registry.admission', () => {
  const invalidNumbers: unknown[] = [null, undefined, '0', true, NaN, Infinity, -Infinity];

  describe('untrusted adjustment parameter guards', () => {
    it('accepts every registered default and hidden procedural seed', () => {
      for (const definition of OP_DEFINITIONS) {
        const node = createAdjustmentNode(definition.type);
        for (const [key, value] of Object.entries(node.params)) {
          expect(isOpParamValue(value, definition.params.find((spec) => spec.name === key))).toBe(true);
        }
      }
    });

    it('requires non-null channel records for levels', () => {
      expect(isLevelsMap(defaultLevelsMap())).toBe(true);
      for (const channel of LEVELS_CHANNELS) {
        for (const value of [null, [], {}, 0, 'channel', false]) {
          expect(isLevelsMap({ ...defaultLevelsMap(), [channel]: value })).toBe(false);
        }
      }
    });

    it.each(['lowInput', 'highInput', 'gamma', 'lowOutput', 'highOutput'] as const)(
      'requires finite numeric levels field %s in every channel', (field) => {
        for (const channel of LEVELS_CHANNELS) {
          for (const value of invalidNumbers) {
            const levels = defaultLevelsMap();
            expect(isLevelsMap({ ...levels, [channel]: { ...levels[channel], [field]: value } })).toBe(false);
          }
        }
      },
    );

    it.each(['clampInput', 'clampOutput'] as const)('requires boolean levels field %s', (field) => {
      for (const channel of LEVELS_CHANNELS) {
        for (const value of [null, undefined, 0, 1, 'false', {}]) {
          const levels = defaultLevelsMap();
          expect(isLevelsMap({ ...levels, [channel]: { ...levels[channel], [field]: value } })).toBe(false);
        }
        const levels = defaultLevelsMap();
        expect(isLevelsMap({ ...levels, [channel]: { ...levels[channel], [field]: false } })).toBe(true);
      }
    });

    it('requires curve point records with finite coordinates', () => {
      expect(isCurveMap(defaultCurveMap())).toBe(true);
      for (const channel of CURVE_CHANNELS) {
        for (const point of [null, Object.assign([], { x: 0, y: 0 }), { x: '0', y: 0 }, { x: 0, y: Infinity }]) {
          expect(isCurveMap({ ...defaultCurveMap(), [channel]: [point, { x: 1, y: 1 }] })).toBe(false);
        }
      }
    });

    it('requires gradient stop records, string colors and finite coordinates', () => {
      const ramp = defaultGradientRamp();
      expect(isGradientRamp(ramp)).toBe(true);
      for (const stop of [null, Object.assign([], ramp.stops[0]), { ...ramp.stops[0], color: ['#112233'] },
        { ...ramp.stops[0], offset: Infinity }, { ...ramp.stops[0], opacity: '1' }]) {
        expect(isGradientRamp({ stops: [stop, ramp.stops[1]] })).toBe(false);
      }
    });

    it('rejects arbitrary records, non-finite values and mixed arrays in legacy fields', () => {
      for (const value of [null, undefined, NaN, Infinity, {}, { unexpected: true }, [0, '1'], [0, Infinity]]) {
        expect(isAdjustmentParamValue(value)).toBe(false);
        expect(isOpParamValue(value)).toBe(false);
      }
      for (const value of [1, false, 'legacy', [1, 2], defaultLevelsMap(), defaultCurveMap(), defaultGradientRamp()]) {
        expect(isAdjustmentParamValue(value)).toBe(true);
      }
    });

    it('enforces the registered parameter shape rather than just the generic union', () => {
      const cases: Array<[string, unknown]> = [
        ['brightness-contrast', false], ['hue-saturation', 0], ['color-balance', [0, 0]],
        ['levels', 1], ['curves', defaultLevelsMap()], ['gradient-map', defaultCurveMap()],
      ];
      for (const [type, value] of cases) {
        const definition = OP_DEFINITIONS.find((op) => op.type === type)!;
        expect(isOpParamValue(value, definition.params[0])).toBe(false);
      }
      for (const definition of OP_DEFINITIONS) {
        for (const spec of definition.params) {
          if (spec.kind === 'checkbox') expect(isOpParamValue(1, spec)).toBe(false);
          if (spec.kind === 'choice' || spec.kind === 'color') expect(isOpParamValue(false, spec)).toBe(false);
        }
      }
      expect(isOpParamValue('lut-local-identity', getOpDefinition('3d-lut').params[0])).toBe(true);
    });
  });
});
