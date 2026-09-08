import { describe, expect, it } from 'vitest';

import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION } from './gl/rawTextureSnapshot';
import { createAgentDocumentGeometryResourceCodec } from './agentDocumentGeometryResourceCodec';

describe('private Agent document geometry resource codec', () => {
  it('mints fresh capabilities that normalize every raw plan and bundle', () => {
    const first = createAgentDocumentGeometryResourceCodec();
    const second = createAgentDocumentGeometryResourceCodec();
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);

    const plan = [{ layerId: 'layer', source: true, mask: false, width: 1, height: 1 }] as const;
    const data = new Uint8Array([1, 2, 3, 4]);
    const bundle = {
      entries: [{
        layerId: 'layer',
        source: {
          version: RAW_TEXTURE_SNAPSHOT_VERSION,
          role: 'resource-color' as const,
          width: 1,
          height: 1,
          origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
          storage: 'rgba8' as const,
          data,
        },
        mask: null,
      }],
      byteLength: 4,
    };

    expect(first.normalizeBundle(plan, bundle, 4).byteLength).toBe(4);
    expect(() => first.normalizeBundle(plan, { ...bundle, byteLength: 3 }, 4)).toThrow(/byte accounting/);
    expect(() => second.normalizePlan([{ ...plan[0], layerId: '' }])).toThrow(/unique non-empty strings/);

    first.disposeBundle(bundle);
    expect(data).toEqual(new Uint8Array(4));
  });
});
