/**
 * `extractPngProfile` inflates an iCCP chunk into a caller-supplied
 * `MAX_EMBEDDED_ICC_PROFILE_BYTES + 1` sentinel buffer — fflate needs a bounded
 * output to distinguish an accepted 16 MiB profile from a decompression bomb —
 * and fflate returns a *short view* over that buffer. Handing the view back
 * uncopied means a 128-byte profile pins 16 MiB for as long as anyone holds it,
 * which is both a real leak and a number no byte gate can be honest about.
 */
import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  MAX_EMBEDDED_ICC_PROFILE_BYTES,
  embeddedColorProfileRetainedBytes,
  extractColorProfileFromBytes,
} from './colorProfile';

function text(value: string): number[] {
  return Array.from(value, (character) => character.charCodeAt(0));
}

function iccProfile(): Uint8Array {
  const bytes = new Uint8Array(128);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, bytes.length, false);
  bytes[8] = 4;
  bytes[9] = 0x30;
  bytes.set(text('RGB '), 16);
  bytes.set(text('XYZ '), 20);
  bytes.set(text('acsp'), 36);
  return bytes;
}

function pngWithCompressedIcc(profile: Uint8Array, name = 'Studio RGB'): Uint8Array {
  const compressed = zlibSync(profile);
  const nameBytes = new Uint8Array(text(name));
  const payload = new Uint8Array(nameBytes.byteLength + 2 + compressed.byteLength);
  payload.set(nameBytes, 0);
  payload[nameBytes.byteLength] = 0;
  payload[nameBytes.byteLength + 1] = 0;
  payload.set(compressed, nameBytes.byteLength + 2);
  const bytes = new Uint8Array(8 + 12 + payload.byteLength + 12);
  const view = new DataView(bytes.buffer);
  bytes.set([0x89, ...text('PNG\r\n\x1a\n')], 0);
  view.setUint32(8, payload.byteLength, false);
  bytes.set(text('iCCP'), 12);
  bytes.set(payload, 16);
  const iendOffset = 20 + payload.byteLength;
  view.setUint32(iendOffset, 0, false);
  bytes.set(text('IEND'), iendOffset + 4);
  return bytes;
}

describe('extracted PNG profile retention', () => {
  it('hands back a profile that owns its own allocation, not the inflate sentinel buffer', () => {
    const profile = iccProfile();
    const extracted = extractColorProfileFromBytes(pngWithCompressedIcc(profile));

    expect(extracted.data).toEqual(profile);
    expect(extracted.data!.byteLength).toBe(128);
    expect(embeddedColorProfileRetainedBytes(extracted.data)).toBe(128);
    expect(embeddedColorProfileRetainedBytes(extracted.data)).toBeLessThan(MAX_EMBEDDED_ICC_PROFILE_BYTES);
  });
});
