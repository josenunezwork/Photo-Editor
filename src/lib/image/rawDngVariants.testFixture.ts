/**
 * Test-only DNG writer for the forms real cameras use and `rawDng.testFixture.ts` does not write: either byte order,
 * tiles, lossless JPEG with any predictor, packed samples, and any extra tag. The sensor values are given directly, so
 * two files that should decode alike can be compared pixel for pixel. Never imported by product code.
 */

type Kind = 'byte' | 'ascii' | 'short' | 'long' | 'rational' | 'undefined' | 'srational';
const KIND: Record<Kind, readonly [number, number]> = {
  byte: [1, 1], ascii: [2, 1], short: [3, 2], long: [4, 4], rational: [5, 8], undefined: [7, 1], srational: [10, 8],
};
export type DngTag = readonly [tag: number, kind: Kind, values: readonly number[]];

export interface DngVariant {
  readonly width: number;
  readonly height: number;
  /** Sensor value at a pixel (and plane), 0..65535. */
  readonly sensor: (x: number, y: number, plane: number) => number;
  readonly planes?: 1 | 3;
  readonly bigEndian?: boolean;
  readonly bits?: number;
  /** Tile size; strips of the full height without it. */
  readonly tile?: readonly [width: number, height: number];
  /** Lossless JPEG predictor (T.81 table H.1) and components per frame; uncompressed without it. */
  readonly ljpeg?: { readonly predictor: number; readonly components?: 1 | 2 };
  /** Added to, or replacing, the default tags. */
  readonly tags?: readonly DngTag[];
  /** Default tags to leave out. */
  readonly without?: readonly number[];
}

/** XYZ (D65) to linear sRGB, so the camera space is linear sRGB. */
const XYZ_TO_SRGB = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];

function values(kind: Kind, list: readonly number[], little: boolean): Uint8Array {
  const size = KIND[kind][1];
  const out = new Uint8Array(list.length * size);
  const view = new DataView(out.buffer);
  list.forEach((value, i) => {
    if (kind === 'short') view.setUint16(i * 2, value, little);
    else if (kind === 'long') view.setUint32(i * 4, value, little);
    else if (kind === 'rational' || kind === 'srational') {
      view.setInt32(i * 8, Math.round(value * 1e6), little);
      view.setInt32(i * 8 + 4, 1e6, little);
    } else out[i] = value;
  });
  return out;
}

function packed(samples: readonly number[], rowSamples: number, bits: number, little: boolean): Uint8Array {
  if (bits === 16) return values('short', samples, little);
  const rowBytes = Math.ceil((rowSamples * bits) / 8);
  const out = new Uint8Array(rowBytes * (samples.length / rowSamples));
  samples.forEach((value, i) => {
    const start = Math.floor(i / rowSamples) * rowBytes * 8 + (i % rowSamples) * bits;
    for (let bit = 0; bit < bits; bit += 1) {
      if ((value >> (bits - 1 - bit)) & 1) out[(start + bit) >> 3]! |= 0x80 >> ((start + bit) & 7);
    }
  });
  return out;
}

/** A 16-bit lossless JPEG (SOF3) whose one Huffman table gives each of the 17 difference classes a 5-bit code. */
export function encodeLosslessJpeg(samples: readonly number[], rowSamples: number, components: number, predictor: number): Uint8Array {
  const columns = rowSamples / components;
  const rows = samples.length / rowSamples;
  const table = [0xff, 0xc4, 0, 2 + 17 + 17, 0, 0, 0, 0, 0, 17, ...new Array<number>(11).fill(0), ...Array.from({ length: 17 }, (_, i) => i)];
  const head = [
    0xff, 0xd8, ...table,
    0xff, 0xc3, 0, 8 + components * 3, 16, rows >> 8, rows & 255, columns >> 8, columns & 255, components,
    ...Array.from({ length: components }, (_, i) => [i + 1, 0x11, 0]).flat(),
    0xff, 0xda, 0, 6 + components * 2, components, ...Array.from({ length: components }, (_, i) => [i + 1, 0]).flat(), predictor, 0, 0,
  ];
  const body: number[] = [];
  let hold = 0;
  let count = 0;
  const put = (value: number, bits: number) => {
    for (let bit = bits - 1; bit >= 0; bit -= 1) {
      hold = (hold << 1) | ((value >> bit) & 1);
      count += 1;
      if (count === 8) { body.push(hold); if (hold === 0xff) body.push(0); hold = 0; count = 0; }
    }
  };
  const at = (row: number, column: number, component: number) => samples[row * rowSamples + column * components + component]!;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      for (let c = 0; c < components; c += 1) {
        const left = () => at(row, column - 1, c);
        const up = () => at(row - 1, column, c);
        const corner = () => at(row - 1, column - 1, c);
        const predicted = row === 0 && column === 0 ? 32_768 : row === 0 ? left() : column === 0 ? up() : [
          left, up, corner, () => left() + up() - corner(), () => left() + ((up() - corner()) >> 1),
          () => up() + ((left() - corner()) >> 1), () => (left() + up()) >> 1,
        ][predictor - 1]!();
        let difference = (at(row, column, c) - predicted) & 0xffff;
        if (difference > 32_768) difference -= 65_536;
        const size = difference === 32_768 ? 16 : difference === 0 ? 0 : 32 - Math.clz32(Math.abs(difference));
        put(size, 5);
        if (size > 0 && size < 16) put(difference > 0 ? difference : difference + (1 << size) - 1, size);
      }
    }
  }
  while (count !== 0) put(1, 1);
  return Uint8Array.from([...head, ...body, 0xff, 0xd9]);
}

export function writeDngVariant(spec: DngVariant): Uint8Array<ArrayBuffer> {
  const { width, height } = spec;
  const planes = spec.planes ?? 1;
  const bits = spec.bits ?? 16;
  const little = !spec.bigEndian;
  const [blockW, blockH] = spec.tile ?? [width, height];
  const blocks: Uint8Array[] = [];
  for (let y0 = 0; y0 < height; y0 += blockH) {
    for (let x0 = 0; x0 < width; x0 += blockW) {
      const samples: number[] = [];
      for (let y = 0; y < blockH; y += 1) {
        for (let x = 0; x < blockW; x += 1) {
          for (let plane = 0; plane < planes; plane += 1) samples.push(x0 + x < width && y0 + y < height ? spec.sensor(x0 + x, y0 + y, plane) : 0);
        }
      }
      blocks.push(spec.ljpeg
        ? encodeLosslessJpeg(samples, blockW * planes, spec.ljpeg.components ?? 1, spec.ljpeg.predictor)
        : packed(samples, blockW * planes, bits, little));
    }
  }
  const sizes = blocks.map(block => block.length);
  const text = (value: string) => Array.from(new TextEncoder().encode(`${value}\0`));
  const tags = new Map<number, DngTag>();
  for (const tag of [
    [254, 'long', [0]], [256, 'long', [width]], [257, 'long', [height]], [258, 'short', new Array<number>(planes).fill(bits)],
    [259, 'short', [spec.ljpeg ? 7 : 1]], [262, 'short', [planes === 1 ? 32_803 : 34_892]], [271, 'ascii', text('Synthetic')],
    [272, 'ascii', text('Variant')], [274, 'short', [1]], [277, 'short', [planes]],
    ...(spec.tile
      ? [[322, 'long', [blockW]], [323, 'long', [blockH]], [324, 'long', sizes], [325, 'long', sizes]] as DngTag[]
      : [[273, 'long', sizes], [278, 'long', [height]], [279, 'long', sizes]] as DngTag[]),
    ...(planes === 1 ? [[33_421, 'short', [2, 2]], [33_422, 'byte', [0, 1, 1, 2]]] as DngTag[] : []),
    [50_706, 'byte', [1, 4, 0, 0]], [50_721, 'srational', XYZ_TO_SRGB], [50_728, 'rational', [0.5, 1, 0.8]],
    ...(spec.tags ?? []),
  ] as DngTag[]) tags.set(tag[0], tag);
  for (const tag of spec.without ?? []) tags.delete(tag);

  const offsetsTag = spec.tile ? 324 : 273;
  const sorted = [...tags.values()].sort((a, b) => a[0] - b[0]);
  let extra = 8 + 2 + sorted.length * 12 + 4;
  const placed = sorted.map(tag => {
    const length = tag[2].length * KIND[tag[1]][1];
    const at = length <= 4 ? -1 : extra;
    if (at >= 0) extra += length + (length & 1);
    return { tag, at };
  });
  const starts = sizes.map((_, i) => extra + sizes.slice(0, i).reduce((sum, size) => sum + size, 0));
  const out = new Uint8Array(extra + sizes.reduce((sum, size) => sum + size, 0));
  const view = new DataView(out.buffer);
  out.set(little ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
  view.setUint32(4, 8, little);
  view.setUint16(8, sorted.length, little);
  placed.forEach(({ tag: [id, kind, list], at }, i) => {
    const entry = 10 + i * 12;
    view.setUint16(entry, id, little);
    view.setUint16(entry + 2, KIND[kind][0], little);
    view.setUint32(entry + 4, list.length, little);
    const bytes = values(kind, id === offsetsTag ? starts : list, little);
    if (at < 0) out.set(bytes, entry + 8);
    else { view.setUint32(entry + 8, at, little); out.set(bytes, at); }
  });
  blocks.forEach((block, i) => out.set(block, starts[i]!));
  return out;
}

/** An `OpcodeList2` holding one GainMap over the pixels at `top`, `left` and every second one after them. */
export function gainMapOpcode(area: readonly [number, number, number, number], points: readonly [number, number], gains: readonly number[]): number[] {
  const body = new DataView(new ArrayBuffer(76 + gains.length * 4));
  [...area, 0, 1, 2, 2, ...points].forEach((value, i) => body.setUint32(i * 4, value));
  body.setFloat64(40, 1 / Math.max(1, points[0] - 1));
  body.setFloat64(48, 1 / Math.max(1, points[1] - 1));
  body.setUint32(72, 1);
  gains.forEach((gain, i) => body.setFloat32(76 + i * 4, gain));
  const head = new DataView(new ArrayBuffer(20));
  [1, 9, 0x01030000, 0, body.byteLength].forEach((value, i) => head.setUint32(i * 4, value));
  return [...new Uint8Array(head.buffer), ...new Uint8Array(body.buffer)];
}
