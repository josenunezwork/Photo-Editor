import { describe, expect, it } from 'vitest';

import {
  agentLayerResourceSnapshotsEqual,
  transformAgentLayerResourceSnapshot,
  type AgentLayerResourceSnapshot,
} from '@/engine/agentResourceSnapshot';
import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION } from '@/engine/gl/rawTextureSnapshot';

function snapshot(): AgentLayerResourceSnapshot {
  return {
    id: 'local-only-layer-id',
    source: {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 2,
      height: 1,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba16f-float32',
      data: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]),
    },
    mask: {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-mask',
      width: 2,
      height: 1,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba8',
      data: new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16]),
    },
  };
}

describe('Agent raster resource transforms', () => {
  it('transforms the source and mask together', () => {
    const before = snapshot();
    const expected = transformAgentLayerResourceSnapshot(before, 'flip-horizontal', 1024);
    const actual = snapshot();
    actual.source.data.set([5, 6, 7, 8, 1, 2, 3, 4]);
    actual.mask!.data.set([13, 14, 15, 16, 9, 10, 11, 12]);
    expect(agentLayerResourceSnapshotsEqual(expected, actual, 1024)).toBe(true);
  });
});
