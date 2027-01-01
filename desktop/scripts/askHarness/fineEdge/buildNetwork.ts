/**
 * Puts a network together for Core ML, on the Mac and without PyTorch. Its makers give the numbers (`model.safetensors`); the app has its program, and a recipe that says for each
 * number where it goes (desktop/native/edgeNetworks/NOTICE.txt says how both were made). Most go as they are; some are turned, folded into another or worked out from their place.
 */

/** From a double straight to 16 bits, rounded to the nearest and a tie to the even one. Over 32 bits it would be rounded twice. */
const parts = new DataView(new ArrayBuffer(8));
export function toHalf(value: number): number {
  parts.setFloat64(0, value);
  const high = parts.getUint32(0), low = parts.getUint32(4), sign = high >>> 16 & 0x8000, power = (high >>> 20 & 0x7ff) - 1023;
  if (power === 1024) return sign | (high & 0xfffff || low ? 0x7e00 : 0x7c00);
  if (power > 15) return sign | 0x7c00;
  if (power < -25) return sign;
  // The ten digits that stay, with the leading one where the number is too small for it to go without saying, and what is cut off behind them.
  const cut = power < -14 ? 10 - 14 - power : 10, digits = (high & 0xfffff) | 0x100000, kept = digits >>> cut, rest = digits & (1 << cut) - 1, half = 1 << cut - 1;
  const up = rest > half || (rest === half && (low !== 0 || (kept & 1) === 1));
  return sign | (power < -14 ? 0 : power + 14 << 10) + kept + Number(up);
}
function fromHalf(bits: number): number {
  const power = bits >>> 10 & 31, digits = bits & 1023, size = power === 0 ? digits * 2 ** -24 : power === 31 ? (digits ? NaN : Infinity) : (1024 + digits) * 2 ** (power - 25);
  return bits & 0x8000 ? -size : size;
}

interface Tensor { readonly shape: readonly number[]; readonly count: number; readonly at: (place: number) => number; /** Where it is kept in 16 bits already. */ readonly halves: Uint16Array | null }
/** A safetensors file: the length of a list, the list, and after it the numbers it names. */
export function tensorsOf(file: Uint8Array): (name: string) => Tensor {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), size = Number(view.getBigUint64(0, true)), list = JSON.parse(new TextDecoder().decode(file.subarray(8, 8 + size))) as Record<string, { readonly dtype: string; readonly shape: readonly number[]; readonly data_offsets: readonly [number, number] } | undefined>;
  return (name) => {
    const one = list[name];
    if (!one || (one.dtype !== 'F16' && one.dtype !== 'F32')) throw new Error(`The makers’ file has no ${name}.`);
    // A copy of its own: in the file it need not start where a list of numbers may, and a Buffer's own `slice` would hand out the whole file.
    const own = new Uint8Array(file.subarray(8 + size + one.data_offsets[0], 8 + size + one.data_offsets[1])).buffer, halves = one.dtype === 'F16' ? new Uint16Array(own) : null, floats = halves ? null : new Float32Array(own);
    return { shape: one.shape, count: (halves ?? floats!).length, at: (place) => (halves ? fromHalf(halves[place]!) : floats![place]!), halves };
  };
}

/** The windows of the first network, and by how much every second layer shifts them. */
const WINDOW = 12, SHIFT = 6, HIDDEN = -100;
const made = (count: number, value: (place: number) => number): Uint16Array => { const out = new Uint16Array(count); for (let p = 0; p < count; p += 1) out[p] = toHalf(value(p)); return out; };
const places = (count: number): readonly number[] => Array.from({ length: count }, (_, n) => n);

/** One table of a square network, read at a finer step: for each new place the old ones it lies between and how much of each. */
type Steps = readonly (readonly (readonly [from: number, share: number])[])[];
const line = (old: number, now: number): Steps => places(now).map((n) => { const at = Math.max(0, (n + 0.5) * old / now - 0.5), low = Math.min(Math.floor(at), old - 1); return [[low, 1 - (at - low)], [Math.min(low + 1, old - 1), at - low]]; });
const curve = (old: number, now: number): Steps => places(now).map((n) => {
  const at = (n + 0.5) * old / now - 0.5, low = Math.floor(at), t = at - low, a = -0.75, near = (x: number): number => ((a + 2) * x - (a + 3)) * x * x + 1, far = (x: number): number => ((a * x - 5 * a) * x + 8 * a) * x - 4 * a;
  return [far(t + 1), near(t), near(1 - t), far(2 - t)].map((share, k) => [Math.min(old - 1, Math.max(0, low - 1 + k)), share] as const);
});

/** What a norm after a convolution does to it: `by` for each channel, and what is added. */
function folded(tensor: (name: string) => Tensor, norm: string): { readonly by: (channel: number) => number; readonly add: (channel: number, own: number) => number } {
  const [gain, more, mean, spread] = ['weight', 'bias', 'running_mean', 'running_var'].map((name) => tensor(`${norm}.${name}`)) as [Tensor, Tensor, Tensor, Tensor], by = (channel: number): number => gain.at(channel) / Math.sqrt(spread.at(channel) + 1e-5);
  return { by, add: (channel, own) => (own - mean.at(channel)) * by(channel) + more.at(channel) };
}

/** One line of a recipe, done. 16-bit floats, but for `turn`, which gives whole numbers. */
export function followed(step: string, tensor: (name: string) => Tensor): Uint16Array {
  const [what, ...words] = step.split(' '), [a, b, c] = words.map(Number) as [number, number, number];
  switch (what) {
    case 'copy': { const one = tensor(words[0]!); return one.halves ?? made(one.count, one.at); }
    case 'fill': return made(b, () => a);
    case 'turn': return Uint16Array.from({ length: a }, (_, n) => (n + b) % a);
    // One row of a square kernel, its places before its channels.
    case 'row': { const one = tensor(words[1]!), [out, deep, , wide] = one.shape as [number, number, number, number]; return made(out * deep * wide, (p) => { const channel = p % deep, place = Math.floor(p / deep) % wide; return one.at(((Math.floor(p / (deep * wide)) * deep + channel) * wide + a) * wide + place); }); }
    case 'fused': { const one = tensor(words[0]!), { by } = folded(tensor, words[1]!), each = one.count / one.shape[0]!, scales = places(one.shape[0]!).map(by); return made(one.count, (p) => one.at(p) * scales[Math.floor(p / each)]!); }
    case 'fusedbias': { const name = words[0]!, { add } = folded(tensor, words[1]!), count = tensor(name).shape[0]!; let own: Tensor | null = null; try { own = tensor(name.replace(/weight$/u, 'bias')); } catch { /* This convolution adds nothing of its own. */ } return made(count, (p) => add(p, own?.at(p) ?? 0)); }
    // For each pair of places in a window the number of their distance.
    case 'bias': {
      const one = tensor(words[0]!), heads = one.shape[1]!, all = WINDOW * WINDOW, wide = 2 * WINDOW - 1, apart = (i: number, j: number): number => (Math.floor(i / WINDOW) - Math.floor(j / WINDOW) + WINDOW - 1) * wide + i % WINDOW - j % WINDOW + WINDOW - 1;
      return made(heads * all * all, (p) => one.at(apart(Math.floor(p / all) % all, p % all) * heads + Math.floor(p / (all * all))));
    }
    // Which places of a shifted window do not see one another, for they lay at opposite ends of the picture.
    case 'shift': {
      const windows = Math.ceil(a / WINDOW), high = windows * WINDOW, all = WINDOW * WINDOW, end = (at: number): number => Number(at >= high - WINDOW) + Number(at >= high - SHIFT);
      const part = (window: number, place: number): number => end(Math.floor(window / windows) * WINDOW + Math.floor(place / WINDOW)) * 3 + end(window % windows * WINDOW + place % WINDOW);
      return made(windows * windows * all * all, (p) => { const window = Math.floor(p / (all * all)); return part(window, Math.floor(p / all) % all) === part(window, p % all) ? 0 : HIDDEN; });
    }
    // The places of a grid from -1 to 1, for each step of a kernel beside one another, or for one row of it.
    case 'across': return made(a * b * b, (p) => (p % b + Math.floor(p / (b * b)) - (a >> 1)) * 2 / (b - 1) - 1);
    case 'down': return made(a * b * b, (p) => (Math.floor(p / b) % b + c - (a >> 1)) * 2 / (b - 1) - 1);
    // For each pair of places on one side of a square the numbers of their distance, read at a finer step where the square is larger than the makers'.
    case 'apart': {
      const one = tensor(words[1]!), [rows, deep] = one.shape as [number, number], steps = rows === 2 * a - 1 ? null : line(rows, 2 * a - 1), read = (row: number, d: number): number => (steps ? steps[row]!.reduce((sum, [from, share]) => sum + one.at(from * deep + d) * share, 0) : one.at(row * deep + d));
      return made(a * deep * a, (p) => read(Math.floor(p / (deep * a)) - p % a + a - 1, Math.floor(p / a) % deep));
    }
    case 'places': {
      const one = tensor(words[1]!), deep = one.shape[2]!, old = Math.round(Math.sqrt(one.shape[1]! - 1)), steps = curve(old, a);
      return made(deep * a * a, (p) => { const d = Math.floor(p / (a * a)); return steps[Math.floor(p / a) % a]!.reduce((sum, [y, high]) => sum + high * steps[p % a]!.reduce((own, [x, wide]) => own + wide * one.at((1 + y * old + x) * deep + d), 0), 0); });
    }
    default: throw new Error(`No recipe says “${what ?? ''}”.`);
  }
}

/** A file of weights as Core ML reads it: how many lists, and then each behind 64 bytes that say what it is, every list from a multiple of 64 on. `write` gets it piece by piece. */
const HEAD = 64, MARK = 0xdeadbeef, FLOATS = 1, WHOLE = 7;
export function writeWeights(file: Uint8Array, recipe: string, write: (piece: Uint8Array) => void): void {
  const steps = recipe.trim().split('\n'), tensor = tensorsOf(file), head = new DataView(new ArrayBuffer(HEAD));
  head.setUint32(0, steps.length, true); head.setUint32(4, 2, true);
  write(new Uint8Array(head.buffer));
  let at = HEAD;
  for (const step of steps) {
    const list = followed(step, tensor), told = new DataView(new ArrayBuffer(HEAD)), empty = -at & HEAD - 1;
    told.setUint32(0, MARK, true); told.setUint32(4, step.startsWith('turn ') ? WHOLE : FLOATS, true); told.setBigUint64(8, BigInt(list.byteLength), true); told.setBigUint64(16, BigInt(at + empty + HEAD), true);
    for (const piece of [new Uint8Array(empty), new Uint8Array(told.buffer), new Uint8Array(list.buffer, list.byteOffset, list.byteLength)]) { write(piece); at += piece.length; }
  }
}
