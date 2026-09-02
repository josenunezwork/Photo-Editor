/** Strict, local-only parser for user-selected Iridas .cube 3D LUT text. */
/** Must stay aligned with the document/GPU 3D texture admission ceiling. */
export const CUBE_LUT_MAX_SIZE = 32;
export const CUBE_LUT_MAX_BYTES = 2 * 1024 * 1024;

export interface CubeLut3D {
  readonly title: string | null;
  readonly size: number;
  readonly domainMin: readonly [number, number, number];
  readonly domainMax: readonly [number, number, number];
  /** RGB triples in canonical .cube order: red changes fastest, then green, then blue. */
  readonly data: Float32Array;
}

export function parseCubeLut3D(text: string): CubeLut3D {
  if (typeof text !== 'string' || text.length === 0 || new TextEncoder().encode(text).byteLength > CUBE_LUT_MAX_BYTES) throw new Error('LUT text is empty or exceeds the 2 MiB limit.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error('LUT text contains disallowed control characters.');
  let title: string | null = null;
  let sawTitle = false;
  let size: number | null = null;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  let sawDomainMin = false;
  let sawDomainMax = false;
  let sawSample = false;
  const samples: number[] = [];
  for (const original of text.split(/\r?\n/)) {
    const line = original.trim();
    if (!line || line.startsWith('#')) continue;
    const titleMatch = /^TITLE\s+"([^"\r\n]{0,256})"$/.exec(line);
    if (titleMatch) {
      if (sawSample || sawTitle) throw new Error('TITLE must appear at most once before LUT samples.');
      sawTitle = true;
      title = titleMatch[1] || null;
      continue;
    }
    const tokens = line.split(/\s+/);
    const keyword = tokens[0];
    if (keyword === 'LUT_1D_SIZE') throw new Error('1D LUTs are not supported.');
    if (keyword === 'LUT_3D_SIZE') {
      if (sawSample || size !== null || tokens.length !== 2 || !/^\d+$/.test(tokens[1] ?? '')) throw new Error('Invalid LUT_3D_SIZE declaration.');
      const parsed = Number(tokens[1]);
      if (!Number.isSafeInteger(parsed) || parsed < 2 || parsed > CUBE_LUT_MAX_SIZE) throw new Error(`LUT_3D_SIZE must be between 2 and ${CUBE_LUT_MAX_SIZE}.`);
      size = parsed;
      continue;
    }
    if (keyword === 'DOMAIN_MIN' || keyword === 'DOMAIN_MAX') {
      if (sawSample || tokens.length !== 4) throw new Error(`Invalid ${keyword} declaration.`);
      const values = parseTriple(tokens.slice(1), keyword);
      if (keyword === 'DOMAIN_MIN') {
        if (sawDomainMin) throw new Error('LUT declares DOMAIN_MIN more than once.');
        domainMin = values;
        sawDomainMin = true;
      } else {
        if (sawDomainMax) throw new Error('LUT declares DOMAIN_MAX more than once.');
        domainMax = values;
        sawDomainMax = true;
      }
      continue;
    }
    if (keyword?.startsWith('LUT_') || /^[A-Z_]+$/.test(keyword ?? '')) throw new Error(`Unsupported LUT directive “${keyword}”.`);
    if (size === null) throw new Error('LUT_3D_SIZE must precede LUT samples.');
    if (tokens.length !== 3) throw new Error('LUT sample rows must contain exactly three values.');
    samples.push(...parseTriple(tokens, 'sample'));
    sawSample = true;
  }
  if (size === null) throw new Error('LUT is missing LUT_3D_SIZE.');
  if (domainMin.some((value, index) => value >= domainMax[index]!)) throw new Error('DOMAIN_MIN must be lower than DOMAIN_MAX in every channel.');
  const expected = size * size * size * 3;
  if (samples.length !== expected) throw new Error(`LUT declares ${size ** 3} samples but contains ${samples.length / 3}.`);
  return Object.freeze({ title, size, domainMin: Object.freeze(domainMin), domainMax: Object.freeze(domainMax), data: new Float32Array(samples) });
}

function parseTriple(tokens: string[], label: string): [number, number, number] {
  // Number() accepts hex, Infinity spellings, and whitespace oddities which
  // are not part of the portable .cube decimal grammar.
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  if (!tokens.every((token) => decimal.test(token))) throw new Error(`${label} values must be decimal numbers.`);
  const values = tokens.map((token) => Number(token));
  if (values.length !== 3 || values.some((value) => !Number.isFinite(value) || value < -16 || value > 16)) throw new Error(`${label} values must be finite and within -16..16.`);
  return [values[0]!, values[1]!, values[2]!];
}
