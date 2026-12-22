const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(i)] = i;
}

/** Decodes one base64-VLQ segment from a Source Map v3 `mappings` string. */
export function decodeVlqSegment(segment: string): number[] {
  const values: number[] = [];
  let index = 0;
  while (index < segment.length) {
    let result = 0;
    let shift = 0;
    let continuation = true;
    while (continuation && index < segment.length) {
      const code = segment.charCodeAt(index);
      index += 1;
      const digit = code < 128 ? (BASE64_LOOKUP[code] ?? -1) : -1;
      if (digit < 0) throw new Error(`Invalid VLQ character in segment "${segment}".`);
      continuation = (digit & 32) !== 0;
      result += (digit & 31) << shift;
      shift += 5;
    }
    const negative = (result & 1) === 1;
    const magnitude = result >>> 1;
    values.push(negative ? -magnitude : magnitude);
  }
  return values;
}
