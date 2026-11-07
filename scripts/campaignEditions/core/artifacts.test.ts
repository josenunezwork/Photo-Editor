import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { openArtifactCapsule } from './artifacts';
import { sha256, SIZES } from './contract';
import type { ReleaseFile } from '../types';

describe('adjacent validated channel capsule', () => {
  it('binds bytes, channel and session and releases the only retained image', () => {
    const image = new PNG(SIZES.square); image.data.fill(255);
    const bytes = PNG.sync.write(image), file: ReleaseFile = { kind: 'channel', channel: 'square', path: 'square/x.png', bytes: bytes.length, sha256: sha256(bytes), rowId: 'x' };
    const first = openArtifactCapsule(), foreign = openArtifactCapsule();
    first.admit(bytes, file);
    expect(first.copyWell(bytes, file, { x: 0, y: 0, width: 1, height: 1 })).toEqual(Buffer.from([255, 255, 255, 255]));
    expect(() => foreign.verify(bytes, file)).toThrow('capsule');
    expect(() => first.verify(Buffer.concat([bytes, Buffer.from([0])]), file)).toThrow();
    const changed = Buffer.from(bytes); changed[50] ^= 1;
    expect(() => first.verify(changed, file)).toThrow();
    expect(() => first.verify(bytes, { ...file, channel: 'story' })).toThrow();
    expect(() => first.verify(bytes, { ...file, rowId: 'other' })).toThrow();
    expect(() => first.verify(bytes, { ...file, path: 'square/other.png' })).toThrow();
    expect(() => first.copyWell(bytes, file, { x: -1, y: 0, width: 1, height: 1 })).toThrow();
    first.close(); expect(() => first.verify(bytes, file)).toThrow('capsule');
    expect(() => first.admit(bytes, file)).toThrow('closed');
    expect(Object.isFrozen(first)).toBe(true);
  });
});
