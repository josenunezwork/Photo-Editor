/**
 * The weights of the large fill model (Big LaMa), from its public file into the order the graphics card reads them in
 * (bigLamaNet.ts): 16 bits each, the normalization folded in, and four inputs by four outputs side by side.
 */

/** One convolution: `outputs` numbers to add, with 32 bits because their error would shift a whole channel, then for every four outputs, four inputs and place of the kernel sixteen weights. */
export interface LamaLayer { readonly offset: number; readonly inputs: number; readonly outputs: number; readonly kernel: number }

/** Where a layer's weights come from: tensors side by side along the inputs, and the normalization that follows them. */
interface Source { readonly name: string; readonly inputs: number; readonly outputs: number; readonly kernel: number; readonly parts: readonly Part[] }
interface Part {
  readonly weight: string;
  /** The first input and the first output this tensor stands at. */
  readonly input?: number;
  readonly output?: number;
  readonly norm?: string;
  /** This part brings the numbers to add: those of its normalization, and its own. */
  readonly adds?: true;
  readonly bias?: string;
  /** Its first side is the inputs. */
  readonly turned?: true;
}

/** Side of the square picture it takes and gives. */
export const LAMA_SIZE = 512;
export const LOCAL = 128;
export const GLOBAL = 384;
export const CHANNELS = LOCAL + GLOBAL;
export const BLOCKS = 18;
/** Offsets that a buffer may be bound at. */
const ALIGN = 256;

const conv = (name: string, inputs: number, outputs: number, kernel: number, ...parts: Part[]): Source => ({ name, inputs, outputs, kernel, parts });

function sources(): Source[] {
  const list = [
    conv('in', 4, 64, 7, { weight: '1.ffc.convl2l', norm: '1.bn_l', adds: true }),
    conv('down1', 64, 128, 3, { weight: '2.ffc.convl2l', norm: '2.bn_l', adds: true }),
    conv('down2', 128, 256, 3, { weight: '3.ffc.convl2l', norm: '3.bn_l', adds: true }),
    conv('down3', 256, CHANNELS, 3, { weight: '4.ffc.convl2l', norm: '4.bn_l', adds: true }, { weight: '4.ffc.convl2g', norm: '4.bn_g', output: LOCAL, adds: true }),
  ];
  for (let block = 0; block < BLOCKS; block += 1) for (const half of [1, 2]) {
    const at = `${String(block + 5)}.conv${String(half)}`, ffc = `${at}.ffc`, g2g = `${ffc}.convg2g`, name = `${String(block)}.${String(half)}`;
    list.push(
      conv(`${name}.before`, GLOBAL, GLOBAL / 2, 1, { weight: `${g2g}.conv1.0`, norm: `${g2g}.conv1.1`, adds: true }),
      conv(`${name}.waves`, GLOBAL, GLOBAL, 1, { weight: `${g2g}.fu.conv_layer`, norm: `${g2g}.fu.bn`, adds: true }),
      conv(`${name}.after`, GLOBAL / 2, GLOBAL, 1, { weight: `${g2g}.conv2`, norm: `${at}.bn_g` }),
      conv(`${name}.local`, CHANNELS, LOCAL, 3, { weight: `${ffc}.convl2l`, norm: `${at}.bn_l`, adds: true }, { weight: `${ffc}.convg2l`, norm: `${at}.bn_l`, input: LOCAL }),
      conv(`${name}.global`, LOCAL, GLOBAL, 3, { weight: `${ffc}.convl2g`, norm: `${at}.bn_g`, adds: true }),
    );
  }
  for (const [name, layer, inputs] of [['up1', 24, 512], ['up2', 27, 256], ['up3', 30, 128]] as const) {
    list.push(conv(name, inputs, inputs / 2, 3, { weight: String(layer), norm: String(layer + 1), adds: true, bias: `${String(layer)}.bias`, turned: true }));
  }
  list.push(conv('out', 64, 4, 7, { weight: '34', adds: true, bias: '34.bias' }));
  return list;
}

export const lamaLayerBytes = ({ inputs, outputs, kernel }: Omit<LamaLayer, 'offset'>): number => 2 * outputs * (2 + inputs * kernel * kernel);

/** Where each layer's weights lie, and how many bytes all of them take. */
export function lamaLayout(): { readonly layers: ReadonlyMap<string, LamaLayer>; readonly byteLength: number } {
  const layers = new Map<string, LamaLayer>();
  let offset = 0;
  for (const { name, inputs, outputs, kernel } of sources()) {
    const layer = { offset, inputs, outputs, kernel };
    layers.set(name, layer);
    offset = Math.ceil((offset + lamaLayerBytes(layer)) / ALIGN) * ALIGN;
  }
  return { layers, byteLength: offset };
}

const float = new Float32Array(1), bits = new Uint32Array(float.buffer);

/** The nearest number of 16 bits, to even in the middle, the same in every browser. */
export function toHalf(value: number): number {
  float[0] = value;
  const x = bits[0]!, sign = (x >>> 16) & 0x8000, size = x & 0x7fffffff;
  if (size >= 0x47800000) return sign | (size > 0x7f800000 ? 0x7e00 : 0x7c00);
  if (size < 0x33000000) return sign;
  const e = size >>> 23, shift = e < 113 ? 126 - e : 13;
  const whole = e < 113 ? (size & 0x7fffff) | 0x800000 : size - 0x38000000;
  const kept = whole >>> shift, rest = whole & ((1 << shift) - 1), half = 1 << (shift - 1);
  return sign | (kept + (rest > half || (rest === half && kept & 1) ? 1 : 0));
}

/** Reads the public file (safetensors, 32 bits) and lays it out by `lamaLayout`. Throws where a tensor is missing. */
export function packLamaWeights(file: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const start = 8 + Number(new DataView(file.buffer, file.byteOffset).getBigUint64(0, true));
  const header = JSON.parse(new TextDecoder().decode(file.subarray(8, start))) as Readonly<Record<string, { readonly data_offsets: readonly [number, number] }>>;
  const read = (name: string): Float32Array => {
    const found = header[`generator.model.${name}`];
    if (!found) throw new Error(`The fill model has no ${name}.`);
    const [from, to] = found.data_offsets;
    return new Float32Array(file.slice(start + from, start + to).buffer);
  };
  const { layers, byteLength } = lamaLayout(), out = new Uint16Array(byteLength / 2), added = new Float32Array(out.buffer);
  for (const { name, inputs, outputs, kernel, parts } of sources()) {
    const at = layers.get(name)!.offset / 2, places = kernel * kernel, fours = inputs / 4;
    for (const { weight, norm, bias, turned, adds, input = 0, output = 0 } of parts) {
      const values = read(`${weight}.weight`), own = bias ? read(bias) : null;
      const [gain, shift, mean, spread] = norm ? ['weight', 'bias', 'running_mean', 'running_var'].map((what) => read(`${norm}.${what}`)) as [Float32Array, Float32Array, Float32Array, Float32Array] : [];
      const theirs = gain?.length ?? own!.length, mine = values.length / theirs / places;
      for (let o = 0; o < theirs; o += 1) {
        const scale = gain ? gain[o]! / Math.sqrt(spread![o]! + 1e-5) : 1, to = o + output;
        if (adds) added[at / 2 + to] = (own?.[o] ?? 0) * scale + (gain ? shift![o]! - mean![o]! * scale : 0);
        for (let i = 0; i < mine; i += 1) {
          const from = i + input, side = turned ? i * theirs + o : o * mine + i;
          const first = at + 2 * outputs + (((to >> 2) * fours + (from >> 2)) * places * 4 + (from & 3)) * 4 + (to & 3);
          for (let k = 0; k < places; k += 1) out[first + k * 16] = toHalf(values[side * places + k]! * scale);
        }
      }
    }
  }
  return new Uint8Array(out.buffer);
}
