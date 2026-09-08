import { describe, expect, it } from 'vitest';

import {
  agentLayerResourceSnapshotByteLength,
  agentLayerResourceSnapshotsEqual,
  assertValidAgentLayerResourceSnapshot,
  flipRawTextureSnapshotHorizontally,
  flipRawTextureSnapshotVertically,
  rotateRawTextureSnapshot90Clockwise,
  rotateRawTextureSnapshot90Counterclockwise,
  rawTextureSnapshotsEqual,
  transformRawTextureSnapshot,
  transformAgentLayerResourceSnapshot,
  type AgentLayerResourceSnapshot,
} from './agentResourceSnapshot';
import {
  RAW_TEXTURE_SNAPSHOT_ORIGIN,
  RAW_TEXTURE_SNAPSHOT_VERSION,
  type RawByteTextureSnapshot,
  type RawFloatTextureSnapshot,
  type RawHalfTextureSnapshot,
} from './gl/rawTextureSnapshot';

function pixels(width: number, height: number, start: number): Float32Array {
  const values = new Float32Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const offset = pixel * 4;
    values[offset] = start + pixel;
    values[offset + 1] = start + pixel + 0.1;
    values[offset + 2] = start + pixel + 0.2;
    values[offset + 3] = start + pixel + 0.3;
  }
  return values;
}

function fixture(): AgentLayerResourceSnapshot {
  const source: RawFloatTextureSnapshot = {
    version: RAW_TEXTURE_SNAPSHOT_VERSION,
    role: 'resource-color',
    width: 2,
    height: 3,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
    storage: 'rgba16f-float32',
    data: pixels(2, 3, 10),
  };
  const mask: RawByteTextureSnapshot = {
    version: RAW_TEXTURE_SNAPSHOT_VERSION,
    role: 'resource-mask',
    width: 2,
    height: 3,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
    storage: 'rgba8',
    data: new Uint8Array([
      1, 2, 3, 4, 11, 12, 13, 14,
      21, 22, 23, 24, 31, 32, 33, 34,
      41, 42, 43, 44, 51, 52, 53, 54,
    ]),
  };
  return { id: 'layer', source, mask };
}

function firstChannels(snapshot: RawFloatTextureSnapshot | RawHalfTextureSnapshot | RawByteTextureSnapshot): number[] {
  return Array.from(snapshot.data).filter((_, index) => index % 4 === 0);
}

describe('agent resource snapshots', () => {
  it('compares and transforms exact single-channel selection carriers', () => {
    const selection: RawHalfTextureSnapshot = {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'selection-mask',
      width: 2,
      height: 2,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'r16f-half',
      data: new Uint16Array([0x0000, 0x3000, 0x3800, 0x3c00]),
    };
    expect(rawTextureSnapshotsEqual(selection, { ...selection, data: selection.data.slice() })).toBe(true);
    expect(rawTextureSnapshotsEqual(selection, { ...selection, data: new Uint16Array([0, 0x3000, 0x3800, 0x3555]) })).toBe(false);
    const flipped = transformRawTextureSnapshot(selection, 'flip-horizontal', 1024);
    expect(flipped.storage).toBe('r16f-half');
    expect(Array.from(flipped.data)).toEqual([0x3000, 0x0000, 0x3c00, 0x3800]);
    const rotated = transformRawTextureSnapshot(selection, 'rotate-90-clockwise', 1024);
    expect(Array.from(rotated.data)).toEqual([0x3000, 0x3c00, 0x0000, 0x3800]);
  });

  it('accounts for a distinct 2x3 source and mask before transformations', () => {
    const snapshot = fixture();

    expect(agentLayerResourceSnapshotByteLength(snapshot, 120)).toBe(120);
    expect(() => agentLayerResourceSnapshotByteLength(snapshot, 119)).toThrow(/byte limit/);
  });

  it('flips raw source and mask channels without color conversion', () => {
    const snapshot = fixture();
    const horizontal = transformAgentLayerResourceSnapshot(snapshot, 'flip-horizontal', 120);
    const vertical = transformAgentLayerResourceSnapshot(snapshot, 'flip-vertical', 120);

    expect(firstChannels(horizontal.source)).toEqual([11, 10, 13, 12, 15, 14]);
    expect(firstChannels(horizontal.mask!)).toEqual([11, 1, 31, 21, 51, 41]);
    expect(firstChannels(vertical.source)).toEqual([14, 15, 12, 13, 10, 11]);
    expect(firstChannels(vertical.mask!)).toEqual([41, 51, 21, 31, 1, 11]);
    expect(horizontal.source.storage).toBe('rgba16f-float32');
    expect(horizontal.mask?.storage).toBe('rgba8');
    expect(horizontal.source.data).not.toBe(snapshot.source.data);
    expect(flipRawTextureSnapshotHorizontally(snapshot.source, 120)).toEqual(horizontal.source);
    expect(flipRawTextureSnapshotVertically(snapshot.source, 120)).toEqual(vertical.source);
  });

  it('rotates 2x3 typed channel buffers in both 90 degree directions', () => {
    const snapshot = fixture();
    const clockwise = transformAgentLayerResourceSnapshot(snapshot, 'rotate-90-clockwise', 120);
    const counterclockwise = transformAgentLayerResourceSnapshot(snapshot, 'rotate-90-counterclockwise', 120);

    expect([clockwise.source.width, clockwise.source.height]).toEqual([3, 2]);
    expect(firstChannels(clockwise.source)).toEqual([11, 13, 15, 10, 12, 14]);
    expect(firstChannels(clockwise.mask!)).toEqual([11, 31, 51, 1, 21, 41]);
    expect(firstChannels(counterclockwise.source)).toEqual([14, 12, 10, 15, 13, 11]);
    expect(firstChannels(counterclockwise.mask!)).toEqual([41, 21, 1, 51, 31, 11]);
    expect(rotateRawTextureSnapshot90Clockwise(snapshot.source, 120)).toEqual(clockwise.source);
    expect(rotateRawTextureSnapshot90Counterclockwise(snapshot.source, 120)).toEqual(counterclockwise.source);
  });

  it('compares exact source and mask bytes, not only dimensions', () => {
    const left = fixture();
    const right = fixture();
    (right.mask!.data)[4] = 99;

    expect(agentLayerResourceSnapshotsEqual(left, fixture(), 120)).toBe(true);
    expect(agentLayerResourceSnapshotsEqual(left, right, 120)).toBe(false);

    const negativeZero = fixture();
    negativeZero.source.data[0] = -0;
    expect(agentLayerResourceSnapshotsEqual(negativeZero, fixture(), 120)).toBe(false);
  });

  it('rejects accessors, SharedArrayBuffer backing, and invalid source/mask shapes', () => {
    const accessed = fixture();
    let getterRead = false;
    Object.defineProperty(accessed.source, 'data', {
      configurable: true,
      get: () => {
        getterRead = true;
        return new Float32Array(24);
      },
    });
    expect(() => assertValidAgentLayerResourceSnapshot(accessed, 120)).toThrow(/accessors/);
    expect(getterRead).toBe(false);

    if (typeof SharedArrayBuffer !== 'undefined') {
      const shared = fixture();
      shared.source.data = new Float32Array(new SharedArrayBuffer(96));
      expect(() => assertValidAgentLayerResourceSnapshot(shared, 120)).toThrow(/SharedArrayBuffer/);
    }

    const mismatched = fixture();
    const validMask = mismatched.mask;
    if (!validMask || validMask.storage !== 'rgba8') throw new Error('Fixture must include an RGBA8 mask.');
    mismatched.mask = { ...validMask, width: 1, data: new Uint8Array(12) };
    expect(() => assertValidAgentLayerResourceSnapshot(mismatched, 120)).toThrow(/matching dimensions/);
  });

  it('accepts only exact ordinary record shapes and safely rejects hostile records', () => {
    const exotic = fixture();
    Object.setPrototypeOf(exotic, { inherited: true });
    expect(() => assertValidAgentLayerResourceSnapshot(exotic, 120)).toThrow(/ordinary or null prototype/);

    const hidden = fixture();
    Object.defineProperty(hidden, 'debug', { value: true, enumerable: false });
    expect(() => assertValidAgentLayerResourceSnapshot(hidden, 120)).toThrow(/exactly/);

    const symbolic = fixture();
    Object.defineProperty(symbolic.source, Symbol('hidden'), { value: true, enumerable: true });
    expect(() => assertValidAgentLayerResourceSnapshot(symbolic, 120)).toThrow(/exactly/);

    const proxied = new Proxy(fixture(), {
      getPrototypeOf: () => {
        throw new Error('trap');
      },
      get: () => {
        throw new Error('getter trap must not run');
      },
    });
    expect(() => assertValidAgentLayerResourceSnapshot(proxied, 120)).toThrow(/cannot be inspected safely/);
  });
});
