/**
 * ADR 0031: per-layer `effectParams` — the closed bounded scalar record per
 * effect that lets a provider author a `manage_effect` update matching the
 * observed stack. Builder emits registry-validated scalars only; the wire
 * parser admits the key optionally and fails closed on anything outside the
 * effect's own registry spec.
 */
import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { buildAgentDocumentGraphV1, parseAgentDocumentGraphV1 } from './agentDocumentGraph';

function documentWithEffects(effects: object[]) {
  const raster = createRasterLayer({ id: 'raster-private-id', name: 'Layer', width: 100, height: 80 });
  raster.effects = effects as typeof raster.effects;
  const document = createDocument({ id: 'document-private-id', name: 'Doc', width: 100, height: 80, layers: [raster], activeLayerId: raster.id });
  document.revision = 5;
  return document;
}

describe('agent document graph effectParams (ADR 0031)', () => {
  it('emits registry-validated scalar params aligned with effectTypes', async () => {
    const graph = await buildAgentDocumentGraphV1(documentWithEffects([
      { id: 'effect-1', type: 'gaussian-blur', enabled: true, params: { stdDevX: 4, stdDevY: 2 } },
      { id: 'effect-2', type: 'brightness-contrast', enabled: true, params: { brightness: 0.25, contrast: -0.1 } },
    ]));
    expect(graph).not.toBeNull();
    const layer = graph!.layers[0]!;
    expect(layer.effectTypes).toEqual(['gaussian-blur', 'brightness-contrast']);
    expect(layer.effectParams).toHaveLength(2);
    expect(layer.effectParams![0]).toMatchObject({ stdDevX: 4, stdDevY: 2 });
    expect(layer.effectParams![1]).toMatchObject({ brightness: 0.25, contrast: -0.1 });
    // No local identity rides along with the params.
    expect(JSON.stringify(graph)).not.toContain('effect-1');
  });

  it('omits out-of-spec and non-scalar values instead of clamping or guessing', async () => {
    const graph = await buildAgentDocumentGraphV1(documentWithEffects([
      { id: 'effect-1', type: 'gaussian-blur', enabled: true, params: { stdDevX: 1e9, stdDevY: 2 } },
    ]));
    expect(graph).not.toBeNull();
    const params = graph!.layers[0]!.effectParams![0]!;
    expect(Object.prototype.hasOwnProperty.call(params, 'stdDevX')).toBe(false);
    expect(params).toMatchObject({ stdDevY: 2 });
  });

  it('round-trips through the strict wire parser', async () => {
    const graph = await buildAgentDocumentGraphV1(documentWithEffects([
      { id: 'effect-1', type: 'gaussian-blur', enabled: true, params: { stdDevX: 4 } },
    ]));
    expect(parseAgentDocumentGraphV1(JSON.parse(JSON.stringify(graph)))).toEqual(graph);
  });

  it('admits a params-free wire graph (optional additive key)', async () => {
    const graph = await buildAgentDocumentGraphV1(documentWithEffects([
      { id: 'effect-1', type: 'gaussian-blur', enabled: true, params: { stdDevX: 4 } },
    ]));
    const wire = JSON.parse(JSON.stringify(graph)) as { layers: Record<string, unknown>[] };
    delete wire.layers[0]!.effectParams;
    const parsed = parseAgentDocumentGraphV1(wire);
    expect(parsed).not.toBeNull();
    expect(Object.prototype.hasOwnProperty.call(parsed!.layers[0]!, 'effectParams')).toBe(false);
  });

  it('fails closed on misaligned, unknown-keyed, or out-of-bounds wire params', async () => {
    const graph = await buildAgentDocumentGraphV1(documentWithEffects([
      { id: 'effect-1', type: 'gaussian-blur', enabled: true, params: { stdDevX: 4 } },
    ]));
    const mutate = (change: (layer: Record<string, unknown>) => void) => {
      const wire = JSON.parse(JSON.stringify(graph)) as { layers: Record<string, unknown>[] };
      change(wire.layers[0]!);
      return parseAgentDocumentGraphV1(wire);
    };
    // Length must match effectTypes exactly.
    expect(mutate((layer) => { layer.effectParams = []; })).toBeNull();
    expect(mutate((layer) => { layer.effectParams = [{}, {}]; })).toBeNull();
    // Keys must belong to the effect's own registry spec.
    expect(mutate((layer) => { layer.effectParams = [{ invented: 1 }]; })).toBeNull();
    // Values must respect the spec bounds — refuse, never clamp.
    expect(mutate((layer) => { layer.effectParams = [{ stdDevX: 1e9 }]; })).toBeNull();
    expect(mutate((layer) => { layer.effectParams = [{ stdDevX: 'four' }]; })).toBeNull();
    // Non-record entries refuse.
    expect(mutate((layer) => { layer.effectParams = [[4]]; })).toBeNull();
  });
});
