import { describe, expect, it } from 'vitest';

import { OP_PRESETS, type OpPreset } from '@/engine/ops/presets';

import { captureLookPresetSnapshotV1 } from './captureLookPresetSnapshot';
import {
  LOOK_PRESET_OP_ENGINE_VERSION,
  assertLookPresetSnapshotCoverage,
  firstReferencedLookPresetIds,
  lookPresetSnapshotsCorrelationFingerprint,
  materializeLookPresetSnapshotV1,
  serializeLookPresetSnapshotsCanonical,
  validateLookPresetSnapshotV1,
} from './lookPresetSnapshots';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';

const recipe = (steps: AutomationRecipe['steps']): Pick<AutomationRecipe, 'steps'> => ({ steps });
const sparsePreset: OpPreset = { id: 'custom-film', label: 'Custom Film', nodes: [{ type: 'color-balance', params: { cyanRed: [0.1, 0, -0.1] } }, { type: 'film-grain' }] };

function snapshot() { return captureLookPresetSnapshotV1(sparsePreset); }

describe('versioned look preset snapshots', () => {
  it('captures complete defaults, explicit state, and detached effective params', () => {
    const captured = snapshot();
    expect(captured).toMatchObject({ schemaVersion: 2, opEngineVersion: LOOK_PRESET_OP_ENGINE_VERSION, id: 'custom-film' });
    expect(captured.nodes[0]).toMatchObject({ opacity: 1, enabled: true, params: { cyanRed: [0.1, 0, -0.1], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true } });
    expect(captured.nodes[1]!.params).toHaveProperty('seed');
    (captured.nodes[0]!.params.cyanRed as number[])[0] = 0.9;
    expect((sparsePreset.nodes[0]!.params!.cyanRed as number[])[0]).toBe(0.1);
  });

  it('captures every built-in look into the authoritative dense contract', () => {
    expect(OP_PRESETS.map(captureLookPresetSnapshotV1)).toHaveLength(OP_PRESETS.length);
  });

  it('upgrades legacy Gradient Map mix and id-less curve points at the durable boundary', () => {
    const legacy = {
      schemaVersion: 1,
      opEngineVersion: 'op-registry-v1',
      id: 'legacy', label: 'Legacy',
      nodes: [{ type: 'gradient-map', opacity: 0.5, enabled: true, params: { shadow: '#102030', highlight: '#e0d0c0', mix: 0.4 } }],
    };
    const result = validateLookPresetSnapshotV1(legacy);
    expect(result.errors).toEqual([]);
    const upgraded = result.snapshot;
    expect(upgraded?.nodes[0]).toMatchObject({ opacity: 0.2, params: { gradient: { stops: [{ offset: 0, color: '#102030' }, { offset: 1, color: '#e0d0c0' }] } } });
  });

  it('does not migrate retired fields or id-less points in a V2 snapshot', () => {
    const current = captureLookPresetSnapshotV1({ id: 'current-map', label: 'Current Map', nodes: [{ type: 'gradient-map' }] });
    const retired = { ...current, nodes: [{ ...current.nodes[0]!, params: { shadow: '#102030', highlight: '#e0d0c0', mix: 0.4 } }] };
    expect(validateLookPresetSnapshotV1(retired).snapshot).toBeNull();
  });

  it('rejects whitespace and unsafe controls in capture ids and labels', () => {
    const unsafeValues = [' leading', 'trailing ', 'line\nbreak', 'c1\u0085control', 'bidi\u202Eoverride'];
    unsafeValues.forEach((unsafe) => {
      expect(() => captureLookPresetSnapshotV1({ ...sparsePreset, id: unsafe })).toThrow(/id and label/i);
      expect(() => captureLookPresetSnapshotV1({ ...sparsePreset, label: unsafe })).toThrow(/id and label/i);
    });
  });

  it('uses deterministic seeds independent of document or revision identity', () => {
    const first = snapshot();
    const second = captureLookPresetSnapshotV1(JSON.parse(JSON.stringify(sparsePreset)) as OpPreset);
    expect(first.nodes[1]!.params.seed).toBe(second.nodes[1]!.params.seed);
    expect(first.nodes[1]!.params.seed).toBeGreaterThanOrEqual(0);
  });

  it('rejects unknown fields, engine mismatches, sparse arrays, and malformed effective params', () => {
    const captured = snapshot();
    const sparseNodes = [captured.nodes[0]]; delete sparseNodes[0];
    const malformed = [
      { ...captured, extra: true },
      { ...captured, opEngineVersion: 'op-registry-v0' },
      { ...captured, nodes: sparseNodes },
      { ...captured, nodes: [{ ...captured.nodes[0], params: { ...captured.nodes[0]!.params, unknown: 1 } }, captured.nodes[1]] },
      { ...captured, nodes: [{ ...captured.nodes[0], params: { ...captured.nodes[0]!.params, cyanRed: 0.1 } }, captured.nodes[1]] },
      { ...captured, nodes: [{ ...captured.nodes[0], params: { ...captured.nodes[0]!.params, cyanRed: [0.1, 0] } }, captured.nodes[1]] },
    ];
    malformed.forEach((value) => expect(validateLookPresetSnapshotV1(value).snapshot).toBeNull());
  });

  it('rejects whitespace and unsafe controls in untrusted snapshot ids and labels', () => {
    const captured = snapshot();
    const unsafeValues = [' leading', 'trailing ', 'line\nbreak', 'c1\u0085control', 'bidi\u202Eoverride'];
    unsafeValues.forEach((unsafe) => {
      expect(validateLookPresetSnapshotV1({ ...captured, id: unsafe }).snapshot).toBeNull();
      expect(validateLookPresetSnapshotV1({ ...captured, label: unsafe }).snapshot).toBeNull();
    });
  });

  it('rejects unsafe curve and levels data, including holes and invalid domains', () => {
    const curvePreset: OpPreset = { id: 'curve', label: 'Curve', nodes: [{ type: 'curves' }] };
    const captured = captureLookPresetSnapshotV1(curvePreset);
    const curves = captured.nodes[0]!.params.curves as Record<string, unknown[]>;
    delete curves.value[0];
    expect(validateLookPresetSnapshotV1(captured).snapshot).toBeNull();
    const levels = captureLookPresetSnapshotV1({ id: 'levels', label: 'Levels', nodes: [{ type: 'levels' }] });
    ((levels.nodes[0]!.params.levels as { value: { lowInput: number; highInput: number } }).value).lowInput = 1;
    expect(validateLookPresetSnapshotV1(levels).snapshot).toBeNull();
  });

  it('keeps generated Curve point ids bounded and collision-safe for a maximal preset id', () => {
    const longId = 'c-'.repeat(64);
    const captured = captureLookPresetSnapshotV1({ id: longId, label: 'Long Curve Identity', nodes: [{ type: 'curves' }, { type: 'curves' }] });
    expect(validateLookPresetSnapshotV1(captured).snapshot).toEqual(captured);
    expect(materializeLookPresetSnapshotV1(captured)).toEqual(captured);
    const allIds = new Set<string>();
    for (const node of captured.nodes) {
      const curves = node.params.curves as Record<string, Array<{ id: string }>>;
      for (const channel of ['value', 'red', 'green', 'blue', 'alpha']) {
        const ids = curves[channel]!.map((point) => point.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) {
          expect(id).toMatch(/^curve-v2-[0-9a-f]{8}-\d+-(?:value|red|green|blue|alpha)-\d+(?:-\d+)?$/);
          expect(id.length).toBeLessThanOrEqual(128);
          expect(allIds.has(id)).toBe(false);
          allIds.add(id);
        }
      }
    }
  });

  it('is idempotent and has canonical stable correlation input', () => {
    const captured = snapshot();
    const rematerialized = materializeLookPresetSnapshotV1(captured);
    expect(rematerialized).toEqual(captured);
    expect(serializeLookPresetSnapshotsCanonical([captured])).toBe(serializeLookPresetSnapshotsCanonical([rematerialized]));
    expect(lookPresetSnapshotsCorrelationFingerprint([captured])).toBe(lookPresetSnapshotsCorrelationFingerprint([rematerialized]));
    rematerialized.nodes[0]!.opacity = 0.5;
    expect(lookPresetSnapshotsCorrelationFingerprint([captured])).not.toBe(lookPresetSnapshotsCorrelationFingerprint([rematerialized]));
  });

  it('rejects accessors, serialization hooks, inherited fields, and descriptor traps without invoking them', () => {
    const captured = snapshot();
    let accessorReads = 0;
    const accessor = { ...captured };
    Object.defineProperty(accessor, 'nodes', { enumerable: true, get() { accessorReads += 1; return captured.nodes; } });
    expect(validateLookPresetSnapshotV1(accessor).snapshot).toBeNull();
    expect(accessorReads).toBe(0);

    let toJsonCalls = 0;
    const withHook = { ...captured, nodes: captured.nodes.map((node) => ({ ...node, params: { ...node.params, toJSON() { toJsonCalls += 1; return {}; } } })) };
    expect(validateLookPresetSnapshotV1(withHook).snapshot).toBeNull();
    expect(toJsonCalls).toBe(0);

    const inherited = Object.create({ nodes: captured.nodes });
    Object.assign(inherited, { schemaVersion: captured.schemaVersion, opEngineVersion: captured.opEngineVersion, id: captured.id, label: captured.label });
    expect(validateLookPresetSnapshotV1(inherited).snapshot).toBeNull();

    let trapCalls = 0;
    const trapped = new Proxy(captured, { getOwnPropertyDescriptor() { trapCalls += 1; throw new Error('no descriptor access'); } });
    expect(validateLookPresetSnapshotV1(trapped).snapshot).toBeNull();
    expect(trapCalls).toBeGreaterThan(0);
  });

  it('requires exact, first-reference-ordered versioned coverage', () => {
    const one = snapshot();
    const two = { ...snapshot(), id: 'other' };
    const applies = recipe([{ type: 'apply-look-preset', presetId: 'custom-film' }, { type: 'apply-look-preset', presetId: 'other' }, { type: 'apply-look-preset', presetId: 'custom-film' }]);
    expect(firstReferencedLookPresetIds(applies)).toEqual(['custom-film', 'other']);
    expect(assertLookPresetSnapshotCoverage(applies, [one, two]).map((entry) => entry.id)).toEqual(['custom-film', 'other']);
    expect(() => assertLookPresetSnapshotCoverage(applies, [two, one])).toThrow(/first-reference order/i);
    expect(() => assertLookPresetSnapshotCoverage(recipe([]), [one])).toThrow(/exactly once/i);
  });
});

it('migrates a frame-centred vignette snapshot without changing its rendered placement', () => {
  const old = { schemaVersion: 2, opEngineVersion: 'op-registry-v2', id: 'old-vignette', label: 'Old vignette',
    nodes: [{ type: 'vignette', params: { amount: -.3, midpoint: .5, roundness: .5, feather: .4 }, opacity: 1, enabled: true }] };
  const result = validateLookPresetSnapshotV1(old);
  expect(result.errors).toEqual([]);
  expect(result.snapshot?.nodes[0]?.params).toEqual({ ...old.nodes[0]!.params, centerX: .5, centerY: .5, radiusX: 1, radiusY: 1 });
  expect(result.snapshot?.opEngineVersion).toBe(LOOK_PRESET_OP_ENGINE_VERSION);
  expect(old.nodes[0]!.params).not.toHaveProperty('centerX');
  expect(validateLookPresetSnapshotV1({ ...old, opEngineVersion: LOOK_PRESET_OP_ENGINE_VERSION }).snapshot).toBeNull();
});
