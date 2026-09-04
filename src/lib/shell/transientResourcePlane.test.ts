import { describe, expect, it } from 'vitest';

import {
  planTransientResources,
  transientLayerIdIsUncommitted,
  transientResourcePlaneMatchesLease,
  type TransientLayerResourceRequestV1,
  type TransientResourcePlaneRequestV1,
} from '@/lib/shell/transientResourcePlane';
import { makeRasterLayer, makeSingleLayerDocument } from '@/test/factories';
import type { Document } from '@/model/Document';

/**
 * The committed document CR1's lease is bound to: one 10 × 10 raster.
 *
 * Every fixture below derives its preview from this object so the pair is
 * exactly what the Canvas action receives — CR1 has already proved they are
 * the same id, revision and dimensions before the plane is ever consulted.
 */
function committed(): Document {
  return makeSingleLayerDocument({ id: 'original', name: 'Original' });
}

/** The speculative document: the original plus the duplicate CR7 would create. */
function withDuplicate(
  source: Document,
  overrides: Parameters<typeof makeRasterLayer>[0] = {},
): Document {
  const duplicate = makeRasterLayer({
    id: 'duplicate',
    name: 'Original copy',
    ...overrides,
  });
  return { ...source, layers: [...source.layers, duplicate], activeLayerId: duplicate.id };
}

function maskBytes(width: number, height: number): Float32Array {
  const data = new Float32Array(width * height);
  for (let index = 0; index < data.length; index += 1) data[index] = index % 2 === 0 ? 1 : 0;
  return data;
}

function request(
  resources: readonly TransientLayerResourceRequestV1[],
): TransientResourcePlaneRequestV1 {
  return Object.freeze({
    ownerToken: 'cr7-owner',
    leaseToken: 'lease-1',
    resources: Object.freeze([...resources]),
  });
}

const DUPLICATE: TransientLayerResourceRequestV1 = Object.freeze({
  kind: 'duplicate-raster' as const,
  layerId: 'duplicate',
  sourceLayerId: 'original',
});

function maskResource(
  overrides: Partial<Extract<TransientLayerResourceRequestV1, { kind: 'mask' }>> = {},
): TransientLayerResourceRequestV1 {
  return Object.freeze({
    kind: 'mask' as const,
    layerId: 'duplicate',
    width: 10,
    height: 10,
    data: maskBytes(10, 10),
    ...overrides,
  });
}

describe('planTransientResources', () => {
  it('admits the duplicate-and-mask pair a reviewed-region preview needs', () => {
    const source = committed();
    const preview = withDuplicate(source, { hasMask: true, maskEnabled: true });

    const planned = planTransientResources(preview, source, request([DUPLICATE, maskResource()]));

    expect(planned).not.toBeNull();
    // Order is preserved: the raster must exist before a mask is hung on it.
    expect(planned!.map((entry) => entry.kind)).toEqual(['duplicate-raster', 'mask']);
    expect(Object.isFrozen(planned)).toBe(true);
  });

  it('refuses an empty resource list', () => {
    const source = committed();
    expect(planTransientResources(withDuplicate(source), source, request([]))).toBeNull();
  });

  it('refuses a request with no owner or no lease token', () => {
    const source = committed();
    const preview = withDuplicate(source);
    expect(planTransientResources(preview, source, { ...request([DUPLICATE]), ownerToken: '' })).toBeNull();
    expect(planTransientResources(preview, source, { ...request([DUPLICATE]), leaseToken: '' })).toBeNull();
  });

  /**
   * Mutation arm C (spec §11).
   *
   * The positive and negative cases differ in exactly one fact: whether the
   * duplicate's id already names a layer in the committed document. Everything
   * else — the preview layer, the raster source, the ordering — is identical,
   * so neutralising `transientLayerIdIsUncommitted` is the only way to make
   * this pair agree.
   */
  it('refuses a duplicate-raster id that already exists in the committed document', () => {
    const source = committed();
    const collidingSource = {
      ...source,
      layers: [...source.layers, makeRasterLayer({ id: 'duplicate', name: 'Already committed' })],
    };
    const preview = withDuplicate(source, { hasMask: true, maskEnabled: true });

    // Positive: the id is uncommitted.
    expect(planTransientResources(preview, source, request([DUPLICATE]))).not.toBeNull();
    // Negative: the same request, against a document that already owns the id.
    expect(planTransientResources(preview, collidingSource, request([DUPLICATE]))).toBeNull();
  });

  it('refuses a mask whose layer id is already committed', () => {
    const source = committed();
    const preview = {
      ...source,
      layers: source.layers.map((layer) => ({ ...layer, hasMask: true, maskEnabled: true })),
    };
    // The mask would land on the real layer's real mask entry.
    expect(
      planTransientResources(preview, source, request([maskResource({ layerId: 'original' })])),
    ).toBeNull();
  });

  it('refuses a mask id that is absent from the preview document', () => {
    const source = committed();
    const preview = withDuplicate(source, { hasMask: true, maskEnabled: true });
    expect(
      planTransientResources(preview, source, request([maskResource({ layerId: 'ghost' })])),
    ).toBeNull();
  });

  it('refuses a duplicate id that is absent from the preview document', () => {
    const source = committed();
    expect(planTransientResources(source, source, request([DUPLICATE]))).toBeNull();
  });

  it('refuses a mask on a preview layer that lacks hasMask or maskEnabled', () => {
    const source = committed();
    expect(
      planTransientResources(withDuplicate(source, { hasMask: false }), source, request([maskResource()])),
    ).toBeNull();
    expect(
      planTransientResources(
        withDuplicate(source, { hasMask: true, maskEnabled: false }),
        source,
        request([maskResource()]),
      ),
    ).toBeNull();
  });

  it('refuses mask dimensions that are not the layer source grid', () => {
    const source = committed();
    const preview = withDuplicate(source, { hasMask: true, maskEnabled: true });
    expect(
      planTransientResources(preview, source, request([maskResource({ width: 8, height: 10, data: maskBytes(8, 10) })])),
    ).toBeNull();
    expect(
      planTransientResources(preview, source, request([maskResource({ width: 10, height: 8, data: maskBytes(10, 8) })])),
    ).toBeNull();
  });

  it('refuses a byte count that disagrees with the declared grid', () => {
    const source = committed();
    const preview = withDuplicate(source, { hasMask: true, maskEnabled: true });
    expect(
      planTransientResources(preview, source, request([maskResource({ data: maskBytes(10, 9) })])),
    ).toBeNull();
    // A uniform mask is not expressible: bytes are required, not a fill value.
    expect(
      planTransientResources(
        preview,
        source,
        request([maskResource({ data: [] as unknown as Float32Array })]),
      ),
    ).toBeNull();
  });

  it('refuses the same layer id twice within one kind', () => {
    const source = committed();
    const preview = withDuplicate(source, { hasMask: true, maskEnabled: true });
    expect(
      planTransientResources(preview, source, request([DUPLICATE, DUPLICATE])),
    ).toBeNull();
    expect(
      planTransientResources(preview, source, request([maskResource(), maskResource()])),
    ).toBeNull();
  });

  it('refuses a duplicate whose committed source layer is missing or not a raster', () => {
    const source = committed();
    const preview = withDuplicate(source);
    expect(
      planTransientResources(preview, source, request([{ ...DUPLICATE, sourceLayerId: 'absent' }])),
    ).toBeNull();

    const groupSource = makeSingleLayerDocument();
    const grouped = {
      ...groupSource,
      layers: [{ ...groupSource.layers[0]!, id: 'original', type: 'group' as const }],
    };
    expect(
      planTransientResources(withDuplicate(grouped), grouped, request([DUPLICATE])),
    ).toBeNull();
  });

  it('refuses a duplicate whose preview layer is not a raster', () => {
    const source = committed();
    const preview = withDuplicate(source);
    const nonRaster = {
      ...preview,
      layers: preview.layers.map((layer) => (layer.id === 'duplicate' ? { ...layer, type: 'group' as const } : layer)),
    };
    expect(planTransientResources(nonRaster, source, request([DUPLICATE]))).toBeNull();
  });

  it('never throws on a malformed resource entry', () => {
    const source = committed();
    const preview = withDuplicate(source);
    expect(
      planTransientResources(
        preview,
        source,
        request([null as unknown as TransientLayerResourceRequestV1]),
      ),
    ).toBeNull();
    expect(
      planTransientResources(
        preview,
        source,
        { ...request([]), resources: null as unknown as readonly TransientLayerResourceRequestV1[] },
      ),
    ).toBeNull();
  });
});

describe('transientLayerIdIsUncommitted', () => {
  it('is true only for an id the committed document does not name', () => {
    const source = committed();
    expect(transientLayerIdIsUncommitted(source, 'duplicate')).toBe(true);
    expect(transientLayerIdIsUncommitted(source, 'original')).toBe(false);
  });
});

describe('transientResourcePlaneMatchesLease', () => {
  const installed = Object.freeze({ ownerToken: 'cr7-owner', leaseToken: 'lease-1' });

  it('requires both tokens, so a superseded lease can never release a newer plane', () => {
    expect(transientResourcePlaneMatchesLease(installed, 'cr7-owner', 'lease-1')).toBe(true);
    expect(transientResourcePlaneMatchesLease(installed, 'cr7-owner', 'lease-0')).toBe(false);
    expect(transientResourcePlaneMatchesLease(installed, 'someone-else', 'lease-1')).toBe(false);
    expect(transientResourcePlaneMatchesLease(null, 'cr7-owner', 'lease-1')).toBe(false);
  });
});
