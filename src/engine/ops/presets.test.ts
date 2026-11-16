import { describe, expect, it, vi } from 'vitest';
import {
  OP_PRESETS,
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
    expect(meta.ariaLabel).toContain('no supported adjustment nodes');
    expect(meta.tooltip).toContain('cannot be previewed or applied');
  });

  it('applicable branch reports the editable node count with correct pluralization', () => {
    const many = opPresetButtonMeta(preset, true);
    expect(many.ariaLabel).toContain('Apply Vivid');
    expect(many.ariaLabel).toContain('2 editable adjustment nodes');

    const single = opPresetButtonMeta({ label: 'One', nodes: [{ type: 'vibrance' }] }, true);
    expect(single.ariaLabel).toContain('1 editable adjustment node');
    expect(single.ariaLabel).not.toContain('nodes');
  });
});

it('adapts built-in look placement and contrast to the sampled photograph without changing custom looks', () => {
  const width = 100, height = 80, data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 20; y < 60; y++) for (let x = 10; x < 30; x++) data.set([45, 70, 90, 255], (y * width + x) * 4);
  const preset = OP_PRESETS.find(entry => entry.id === 'dramatic')!;
  const adapted = instantiateOpPresetNodes(preset, 'photo', { width, height, data });
  expect(adapted.find(node => node.type === 'vignette')?.params).toMatchObject({ centerX: .2, centerY: .5, radiusX: .3, radiusY: .75 });
  expect(adapted[0]?.type).toBe('curves');
  expect(instantiateOpPresetNodes({ ...preset, id: 'custom' }, 'custom', { width, height, data })[0]?.type).toBe('brightness-contrast');
  const custom = { id: 'custom-clarity', label: 'Custom clarity', nodes: [{ type: 'clarity' as const, params: { amount: .6 }, opacity: .8 }] };
  expect(instantiateOpPresetNodes(custom, 'custom', { width, height, data })[0]?.opacity).toBe(.8);
  expect(instantiateOpPresetNodes(custom, 'custom')[0]?.opacity).toBe(.8);
});


it('keeps Portra shadows above the source black point and moderates noisy film looks', () => {
  const portra = OP_PRESETS.find(preset => preset.id === 'portra-soft')!;
  expect(instantiateOpPresetNodes(portra, 'portra').find(node => node.type === 'exposure')?.params.blackLevel).toBe(0);
  for (const id of ['vintage', 'bw-film']) {
    const nodes = instantiateOpPresetNodes(OP_PRESETS.find(preset => preset.id === id)!, id);
    expect(nodes.find(node => node.type === 'noise-rgb')).toMatchObject({ opacity: .25, params: { red: .012, green: .012, blue: .012 } });
  }
});
