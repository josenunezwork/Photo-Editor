// A Deflate TIFF with no StripByteCounts: each strip must read only up to the next strip's start, so nested
// zlib streams a few bytes apart cannot each inflate one shared bomb (review compat-r1 round 2).
import { deflateRawSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { decodeTiff, TiffDecodeError } from './tiffDecoder';

type Field = [tag: number, type: 3 | 4 | 7, values: number[] | Uint8Array];
function tiff(fields: Field[], blob: Uint8Array): Uint8Array {
  const size = (type: number) => (type === 3 ? 2 : type === 4 ? 4 : 1);
  let extra = 8 + blob.length; const extraAt: number[] = [];
  for (const [, type, values] of fields) { const total = size(type) * values.length; extraAt.push(total > 4 ? extra : -1); if (total > 4) extra += total + (total & 1); }
  const ifd = extra; const bytes = new Uint8Array(ifd + 2 + fields.length * 12 + 4); const view = new DataView(bytes.buffer);
  bytes[0] = 0x49; bytes[1] = 0x49; view.setUint16(2, 42, true); view.setUint32(4, ifd, true); bytes.set(blob, 8);
  view.setUint16(ifd, fields.length, true);
  fields.forEach(([tag, type, values], index) => {
    const entry = ifd + 2 + index * 12; view.setUint16(entry, tag, true); view.setUint16(entry + 2, type, true); view.setUint32(entry + 4, values.length, true);
    const where = extraAt[index]! >= 0 ? extraAt[index]! : entry + 8;
    if (extraAt[index]! >= 0) view.setUint32(entry + 8, where, true);
    for (let i = 0; i < values.length; i += 1) {
      if (type === 3) view.setUint16(where + i * 2, values[i]!, true); else if (type === 4) view.setUint32(where + i * 4, values[i]!, true); else bytes[where + i] = values[i]!;
    }
  });
  return bytes;
}
const run = (bytes: Uint8Array) => {
  const started = performance.now(); let outcome: string;
  try { const got = decodeTiff(bytes); outcome = `decoded ${got.width}x${got.height}`; }
  catch (error) { outcome = error instanceof TiffDecodeError ? error.code : String(error); }
  return { outcome, ms: performance.now() - started };
};
const bombRaw = new Uint8Array(deflateRawSync(new Uint8Array(100 * 1024 * 1024), { level: 9 })); // ~100 KB, final block
const stored = (length: number) => [0x00, length & 255, length >> 8, ~length & 255, (~length >> 8) & 255];

/**
 * No StripByteCounts tag, so each Deflate strip "runs to the end of the file" and the overlap check only
 * compares the strips' first bytes. Strip i starts 7 bytes after strip i-1, INSIDE its first stored block:
 * a zlib header plus a stored-block header whose length ends at the same byte. All N streams are valid and
 * share one tail: ~128 KiB of stored bytes (just under one 131072-byte row), then the bomb, which lands
 * whole in a 64 KiB input slice and inflates ~66 MiB per strip before the size check is consulted.
 */
function nested(strips: number): Uint8Array {
  const first = 60_000; const second = 65_535; const third = 131_000 - first - second;
  const blob = new Uint8Array(7 + first + 5 + second + 5 + third + bombRaw.length);
  blob.set([0x78, 0x01, ...stored(first)], 0);
  for (let i = 1; i < strips; i += 1) blob.set([0x78, 0x01, ...stored(first - 7 * i)], 7 * i);
  blob.set(stored(second), 7 + first);
  blob.set(stored(third), 7 + first + 5 + second);
  blob.set(bombRaw, 7 + first + 5 + second + 5 + third);
  return tiff([[256, 4, [16384]], [257, 4, [strips]], [258, 3, [16, 16, 16, 16]], [259, 3, [8]], [262, 3, [2]],
    [273, 4, Array.from({ length: strips }, (_, i) => 8 + 7 * i)], [277, 3, [4]], [278, 4, [1]]], blob);
}

it('Deflate strips without byte counts, nested in one stream, do not each inflate the shared bomb', () => {
  const result = run(nested(40));
  expect(result.ms).toBeLessThan(1000);
}, 600_000);
