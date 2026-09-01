import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer, createTextContent } from '@/model/Layer';
import { installPrototypePoison } from '@/test/prototypePoison';

import {
  buildAgentDocumentGraphV1,
  buildAgentSetLayerPropertiesMutationPlanV1,
  parseAgentDocumentGraphV1,
  parseAgentSetLayerPropertiesV1,
  resolveAgentLayerHandleV1,
} from './agentDocumentGraph';

function documentFixture(revision = 9) {
  const group = createGroupLayer({ id: 'group-private-id', name: 'Top Secret Group', width: 100, height: 80 });
  const raster = createRasterLayer({
    id: 'raster-private-id', name: 'Confidential Red Logo', width: 90, height: 70, parentId: group.id,
    opacity: .75, offset: { x: 2.5, y: -4 }, rotation: 1.25, hasMask: true, maskEnabled: false,
  });
  raster.effects = [{ id: 'effect-private-id', type: 'gaussian-blur', enabled: true, params: { radius: 4 } }];
  raster.styles = [createLayerStyle('drop-shadow')];
  const adjustment = createAdjustmentLayer({ id: 'adjustment-private-id', name: 'Private Grade', width: 100, height: 80, effects: [{ id: 'adjustment-effect-private-id', type: 'vibrance', enabled: true, params: { amount: 1 } }], parentId: group.id });
  const document = createDocument({ id: 'document-private-id', name: 'Sensitive client project', width: 100, height: 80, layers: [group, raster, adjustment], activeLayerId: raster.id });
  document.revision = revision;
  return document;
}

describe('agent document graph', () => {
  it('discloses only opaque handles and safe structural properties', async () => {
    const graph = await buildAgentDocumentGraphV1(documentFixture());
    expect(graph).not.toBeNull();
    const json = JSON.stringify(graph);
    for (const secret of ['document-private-id', 'raster-private-id', 'effect-private-id', 'Confidential Red Logo', 'Sensitive client project']) {
      expect(json).not.toContain(secret);
    }
    expect(graph).toMatchObject({ activeHandle: 'layer-2', document: { width: 100, height: 80, revision: 9 } });
    expect(graph!.layers[1]).toMatchObject({ handle: 'layer-2', parentHandle: 'layer-1', opacityBps: 7500, effectTypes: ['gaussian-blur'], styleTypes: ['drop-shadow'] });
    expect(Object.getPrototypeOf(graph)).toBeNull();
    expect(Object.isFrozen(graph)).toBe(true);
  });

  it('emits only the closed content kind while binding live sidecars into the graph digest', async () => {
    const pixels = documentFixture();
    const pixelsGraph = await buildAgentDocumentGraphV1(pixels);

    const text = documentFixture();
    text.layers[1]!.text = createTextContent(90, 70);
    text.layers[1]!.text!.content = 'Private headline copy';
    const textGraph = await buildAgentDocumentGraphV1(text);

    const vector = documentFixture();
    vector.layers[1]!.vector = { shapes: [] };
    const vectorGraph = await buildAgentDocumentGraphV1(vector);

    expect(Array.from(pixelsGraph?.layers ?? [], (layer) => layer.contentKind)).toEqual(['pixels', 'pixels', 'pixels']);
    expect(textGraph?.layers[1]?.contentKind).toBe('text');
    expect(vectorGraph?.layers[1]?.contentKind).toBe('vector');
    expect([...new Set([pixelsGraph?.graphDigest, textGraph?.graphDigest, vectorGraph?.graphDigest])]).toHaveLength(3);
    expect(JSON.stringify(textGraph)).not.toContain('Private headline copy');
    expect(parseAgentDocumentGraphV1(JSON.parse(JSON.stringify(textGraph)))).toEqual(textGraph);

    const invalidWire = JSON.parse(JSON.stringify(textGraph)) as { layers: Array<{ contentKind: string }> };
    invalidWire.layers[1]!.contentKind = 'smart-object';
    expect(parseAgentDocumentGraphV1(invalidWire) === null).toBe(true);

    for (const [index, contentKind] of [[0, 'text'], [2, 'vector']] as const) {
      const impossibleWire = JSON.parse(JSON.stringify(pixelsGraph)) as { layers: Array<{ contentKind: string }> };
      impossibleWire.layers[index]!.contentKind = contentKind;
      expect(parseAgentDocumentGraphV1(impossibleWire) === null).toBe(true);
    }

    const legacyWire = JSON.parse(JSON.stringify(textGraph)) as { layers: Array<Record<string, unknown>> };
    for (const layer of legacyWire.layers) delete layer.contentKind;
    const parsedLegacy = parseAgentDocumentGraphV1(legacyWire);
    expect(parsedLegacy).not.toBeNull();
    expect(Array.from(parsedLegacy?.layers ?? [], (layer) => !Object.prototype.hasOwnProperty.call(layer, 'contentKind'))).not.toContain(false);

    const ambiguous = documentFixture();
    ambiguous.layers[1]!.text = createTextContent(90, 70);
    ambiguous.layers[1]!.vector = { shapes: [] };
    expect(await buildAgentDocumentGraphV1(ambiguous) === null).toBe(true);
  });

  it('binds digest to graph order and revision', async () => {
    const first = await buildAgentDocumentGraphV1(documentFixture());
    const same = await buildAgentDocumentGraphV1(documentFixture());
    const nextRevision = await buildAgentDocumentGraphV1(documentFixture(10));
    const reordered = documentFixture();
    reordered.layers = [reordered.layers[1], reordered.layers[0], reordered.layers[2]];
    const changedOrder = await buildAgentDocumentGraphV1(reordered);
    expect(first!.graphDigest).toBe(same!.graphDigest);
    expect(first!.graphDigest).not.toBe(nextRevision!.graphDigest);
    expect(first!.graphDigest).not.toBe(changedOrder!.graphDigest);
  });

  it('serializes local radian rotation as provider milli-degrees and preserves the wire round trip', async () => {
    const positive = documentFixture();
    positive.layers[1] = { ...positive.layers[1]!, rotation: Math.PI / 2 };
    const positiveGraph = await buildAgentDocumentGraphV1(positive);
    expect(positiveGraph?.layers[1]?.transform.rotationMilliDegrees).toBe(90_000);
    expect(parseAgentDocumentGraphV1(JSON.parse(JSON.stringify(positiveGraph)))).toEqual(positiveGraph);

    const negative = documentFixture();
    negative.layers[1] = { ...negative.layers[1]!, rotation: -Math.PI / 4 };
    expect((await buildAgentDocumentGraphV1(negative))?.layers[1]?.transform.rotationMilliDegrees).toBe(-45_000);

    const boundary = documentFixture();
    boundary.layers[1] = { ...boundary.layers[1]!, rotation: 360_000 * Math.PI / 180 };
    expect((await buildAgentDocumentGraphV1(boundary))?.layers[1]?.transform.rotationMilliDegrees).toBe(360_000_000);
    boundary.layers[1] = { ...boundary.layers[1]!, rotation: (360_000 + 1) * Math.PI / 180 };
    expect(await buildAgentDocumentGraphV1(boundary)).toBeNull();
  });

  it('strictly copies a wire graph and rejects forged handle structure', async () => {
    const graph = await buildAgentDocumentGraphV1(documentFixture());
    const parsed = parseAgentDocumentGraphV1(JSON.parse(JSON.stringify(graph)));
    expect(parsed).toEqual(graph);
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(Object.getPrototypeOf(parsed!.layers)).toBeNull();

    const wrongPosition = JSON.parse(JSON.stringify(graph)) as { layers: Array<{ handle: string }> };
    wrongPosition.layers[1]!.handle = 'layer-3';
    expect(parseAgentDocumentGraphV1(wrongPosition)).toBeNull();

    const nonGroupParent = JSON.parse(JSON.stringify(graph)) as { layers: Array<{ parentHandle: string | null }> };
    nonGroupParent.layers[2]!.parentHandle = 'layer-2';
    expect(parseAgentDocumentGraphV1(nonGroupParent)).toBeNull();

    const parentCycle = JSON.parse(JSON.stringify(graph)) as { layers: Array<{ parentHandle: string | null; type: string }> };
    parentCycle.layers[0]!.parentHandle = 'layer-2';
    parentCycle.layers[1]!.type = 'group';
    parentCycle.layers[1]!.parentHandle = 'layer-1';
    expect(parseAgentDocumentGraphV1(parentCycle)).toBeNull();

    const extra = { ...JSON.parse(JSON.stringify(graph)), documentId: 'private' };
    expect(parseAgentDocumentGraphV1(extra)).toBeNull();
  });

  it('returns a capability gap for oversized or malformed graph inputs', async () => {
    const maximum = documentFixture();
    maximum.layers = Array.from({ length: 256 }, (_, index) => createRasterLayer({ id: `valid-layer-${index}`, name: 'Private', width: 1, height: 1 }));
    maximum.activeLayerId = maximum.layers[0]!.id;
    expect((await buildAgentDocumentGraphV1(maximum))?.layers).toHaveLength(256);
    const oversized = documentFixture();
    oversized.layers = Array.from({ length: 257 }, (_, index) => createRasterLayer({ id: `layer-${index}`, name: 'Private', width: 1, height: 1 }));
    expect(await buildAgentDocumentGraphV1(oversized)).toBeNull();
    const malformed = documentFixture() as unknown as { layers: unknown };
    malformed.layers = [{ id: 'x', parentId: null, type: 'raster', visible: true, locked: false, opacity: NaN }];
    expect(await buildAgentDocumentGraphV1(malformed)).toBeNull();
    const unknownEffect = documentFixture();
    (unknownEffect.layers[1]!.effects[0] as unknown as { type: string }).type = 'client-secret-instruction';
    expect(await buildAgentDocumentGraphV1(unknownEffect)).toBeNull();
    const unknownStyle = documentFixture();
    (unknownStyle.layers[1]!.styles[0] as unknown as { type: string }).type = 'client-secret-style';
    expect(await buildAgentDocumentGraphV1(unknownStyle)).toBeNull();
  });

  it('fails closed when a local layer ID collides with a generated provider handle', async () => {
    const firstHandleCollision = documentFixture();
    firstHandleCollision.layers[0]!.id = 'layer-1';
    firstHandleCollision.layers[1]!.parentId = 'layer-1';
    firstHandleCollision.layers[2]!.parentId = 'layer-1';
    firstHandleCollision.activeLayerId = 'layer-1';
    const firstGraph = await buildAgentDocumentGraphV1(firstHandleCollision);
    expect(firstGraph).toBeNull();
    expect(JSON.stringify(firstGraph)).not.toContain('layer-1');

    const laterHandleCollision = documentFixture();
    laterHandleCollision.layers[2]!.id = 'layer-3';
    const laterGraph = await buildAgentDocumentGraphV1(laterHandleCollision);
    expect(laterGraph).toBeNull();
    expect(JSON.stringify(laterGraph)).not.toContain('layer-3');
  });

  it('does not invoke hostile inherited properties or produce thenable provider data', async () => {
    const poison = installPrototypePoison();
    try {
      const hostile = Object.create({ width: 100, height: 80, revision: 1, layers: [] });
      expect(await buildAgentDocumentGraphV1(hostile)).toBeNull();
      const graph = await buildAgentDocumentGraphV1(documentFixture());
      expect('then' in graph!).toBe(false);
      expect(poison.productThenReads()).toHaveLength(0);
    } finally {
      poison.restore();
    }
  });

  it('contains proxy traps and accessor-backed bindings as closed failures', async () => {
    const hostile = new Proxy({}, { getPrototypeOf: () => { throw new Error('trap'); } });
    await expect(buildAgentDocumentGraphV1(hostile)).resolves.toBeNull();
    expect(parseAgentDocumentGraphV1(hostile)).toBeNull();
    expect(parseAgentSetLayerPropertiesV1(hostile)).toBeNull();

    const document = documentFixture();
    const binding = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(binding, 'documentId', { enumerable: true, get: () => { throw new Error('getter'); } });
    binding.revision = document.revision;
    expect(buildAgentSetLayerPropertiesMutationPlanV1(document, binding, { layer: 'layer-2', visible: false })).toMatchObject({ ok: false });
  });

  it('resolves positional handles only for the exact local document revision', () => {
    const document = documentFixture();
    const binding = { documentId: document.id, revision: document.revision, handle: 'layer-2' };
    expect(resolveAgentLayerHandleV1(document, binding)).toEqual({ ok: true, layerId: 'raster-private-id' });
    expect(resolveAgentLayerHandleV1(document, { ...binding, documentId: 'other' })).toEqual({ ok: false, reason: 'document-changed' });
    expect(resolveAgentLayerHandleV1(document, { ...binding, revision: 10 })).toEqual({ ok: false, reason: 'revision-changed' });
    expect(resolveAgentLayerHandleV1(document, { ...binding, handle: 'layer-99' })).toEqual({ ok: false, reason: 'handle-invalid' });
  });

  it('strictly parses safe property DTOs and maps opacity locally', () => {
    const parsed = parseAgentSetLayerPropertiesV1({ layer: 'layer-2', visible: false, opacityBps: 1250, blendMode: 'screen' });
    expect(parsed).toEqual({ layer: 'layer-2', visible: false, opacityBps: 1250, blendMode: 'screen' });
    expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2' })).toBeNull();
    expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2', opacityBps: 10001 })).toBeNull();
    expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2', blendMode: 'invented' })).toBeNull();
    expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2', visible: undefined })).toBeNull();
    expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2', locked: false })).toBeNull();
    expect(parseAgentSetLayerPropertiesV1({ layer: 'layer-2', visible: true, layerId: 'secret' })).toBeNull();
    const document = documentFixture();
    expect(buildAgentSetLayerPropertiesMutationPlanV1(document, { documentId: document.id, revision: document.revision, handle: 'ignored' }, parsed)).toEqual({ layerId: 'raster-private-id', visible: false, opacity: .125, blendMode: 'screen' });
  });
});
