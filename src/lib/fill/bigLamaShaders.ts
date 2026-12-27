/**
 * The compute shaders of the large fill model (bigLamaNet.ts), written out for the size of each step. A picture lies in
 * a buffer four channels at a time: all places of the first four, then of the next four.
 */

export interface ConvShape {
  /** Side of the square picture that goes in; 64 by 33 for half a spectrum. */
  readonly width: number;
  readonly height: number;
  readonly inputs: number;
  readonly outputs: number;
  readonly kernel: number;
  readonly stride?: 1 | 2;
  /** The first channel read, and the first one written. */
  readonly from?: number;
  readonly to?: number;
  /** A second picture is added before the relu. */
  readonly plus?: true;
  /** What stands in the output is added after the relu. */
  readonly onto?: true;
  /** No relu. */
  readonly bare?: true;
  /** `view`: RGBA bytes, clear in the hole, go in. `picture`: RGBA bytes come out, through a sigmoid. */
  readonly bytes?: 'view' | 'picture';
}

const count = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** `isHalf`: this card computes with 16 bits; the others open the weights up to 32. */
const head = (isHalf: boolean): string => isHalf
  ? 'enable f16; alias F = f16; alias V = vec4<f16>; alias M = mat4x4<f16>;'
  : 'alias F = f32; alias V = vec4<f32>; alias M = mat4x4<f32>;';
const weights = (isHalf: boolean): string => `@group(0) @binding(0) var<storage, read> weights: array<${isHalf ? 'V' : 'vec2<u32>'}>;`;
/** Four weights at a place of the buffer, and the four numbers to add for the outputs of this run, which have 32 bits. */
const weightsAt = (at: string, isHalf: boolean): string => (isHalf ? `weights[${at}]` : `vec4(unpack2x16float(weights[${at}].x), unpack2x16float(weights[${at}].y))`);
const ADDED = 'let add = vec4(bitcast<vec2<f32>>(weights[2u * id.z]), bitcast<vec2<f32>>(weights[2u * id.z + 1u]));';
/** Beyond a border the picture goes back the way it came. */
const mirrored = (at: string, n: number): string => `u32(${String(n - 1)} - abs(${String(n - 1)} - abs(${at})))`;

/** A convolution with a mirrored border. Each run makes a block of places for four channels, so that they share what they read. */
export function convShader({ width, height, inputs, outputs, kernel, stride = 1, from = 0, to = 0, plus, onto, bare, bytes }: ConvShape, isHalf: boolean): { readonly code: string; readonly runs: readonly [number, number, number] } {
  const [bw, bh] = kernel === 1 ? [4, 2] : [2, 2], pad = kernel >> 1, outWidth = width / stride, outHeight = height / stride;
  const columns = count((bw - 1) * stride + kernel), rows = count((bh - 1) * stride + kernel), block = count(bw * bh);
  const fours = inputs / 4, places = kernel * kernel;
  // Of a view the hole is a channel of its own, and the photo is nothing there.
  const givenAt = (name: string, at: string): string => (bytes === 'view'
    ? `let v${name} = unpack4x8unorm(given[${at}]); let g${name} = V(select(vec4(0f, 0f, 0f, 1f), vec4(v${name}.xyz, 0f), v${name}.w > .5));`
    : `let g${name} = given[${at}];`);
  const value = (k: number): string => {
    const sum = `s${String(k)} + add${plus ? ` + vec4<f32>(second[p${String(k)} - ${String((to / 4) * outWidth * outHeight)}u])` : ''}`, on = `V(${bare ? sum : `max(${sum}, vec4(0f))`})`;
    return bytes === 'picture' ? `pack4x8unorm(vec4(1 / (1 + exp(-clamp(s${String(k)}.xyz + add.xyz, vec3(-80f), vec3(80f)))), 1))` : onto ? `${on} + made[p${String(k)}]` : on;
  };
  const code = `${head(isHalf)}
${weights(isHalf)}
@group(0) @binding(1) var<storage, read> given: array<${bytes === 'view' ? 'u32' : 'V'}>;
@group(0) @binding(2) var<storage, read_write> made: array<${bytes === 'picture' ? 'u32' : 'V'}>;
${plus ? '@group(0) @binding(3) var<storage, read> second: array<V>;' : ''}
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let x = id.x * ${String(bw)}u; let y = id.y * ${String(bh)}u;
  if (x >= ${String(outWidth)}u || y >= ${String(outHeight)}u) { return; }
  ${columns.map((c) => `let x${String(c)} = ${mirrored(`i32(x) * ${String(stride)} + ${String(c - pad)}`, width)};`).join(' ')}
  ${rows.map((r) => `let y${String(r)} = ${mirrored(`i32(y) * ${String(stride)} + ${String(r - pad)}`, height)} * ${String(width)}u;`).join(' ')}
  ${block.map((k) => `var s${String(k)} = vec4(0f);`).join(' ')}
  var q = ${String(outputs / 2)}u + id.z * ${String(fours * places * 4)}u;
  var at = ${String((from / 4) * width * height)}u;
  for (var i = 0u; i < ${String(fours)}u; i++) {
    ${rows.flatMap((r) => columns.map((c) => givenAt(`${String(r)}_${String(c)}`, `at + y${String(r)} + x${String(c)}`))).join(' ')}
    ${count(places).map((t) => `{ let m = M(${count(4).map((n) => weightsAt(`q + ${String(t * 4 + n)}u`, isHalf)).join(', ')}); ${block.map((k) => `s${String(k)} += vec4<f32>(m * g${String(((k / bw) | 0) * stride + ((t / kernel) | 0))}_${String((k % bw) * stride + (t % kernel))});`).join(' ')} }`).join('\n    ')}
    q += ${String(places * 4)}u; at += ${String(width * height)}u;
  }
  ${ADDED}
  let first = (id.z + ${String(to / 4)}u) * ${String(outWidth * outHeight)}u + y * ${String(outWidth)}u + x;
  ${block.map((k) => {
    const dx = k % bw, dy = (k / bw) | 0, out = `let p${String(k)} = first + ${String(dy * outWidth + dx)}u; made[p${String(k)}] = ${value(k)};`;
    return outWidth % bw === 0 || dx === 0 ? out : `if (x + ${String(dx)}u < ${String(outWidth)}u) { ${out} }`;
  }).join('\n  ')}
}`;
  return { code, runs: [Math.ceil(outWidth / bw / 8), Math.ceil(outHeight / bh / 8), outputs / 4] };
}

/** Twice the size: each run makes two by two places out of the four that lie around them, with nothing beyond the border. */
export function upShader({ size, inputs, outputs }: { readonly size: number; readonly inputs: number; readonly outputs: number }, isHalf: boolean): { readonly code: string; readonly runs: readonly [number, number, number] } {
  // A place of the kernel, the one of the four it reads, and the one of the four it writes.
  const taps = count(9).map((t) => { const r = (t / 3) | 0, c = t % 3; return { t, to: (r === 1 ? 0 : 2) + (c === 1 ? 0 : 1), from: (r === 0 ? 2 : 0) + (c === 0 ? 1 : 0) }; });
  const code = `${head(isHalf)}
${weights(isHalf)}
@group(0) @binding(1) var<storage, read> given: array<V>;
@group(0) @binding(2) var<storage, read_write> made: array<V>;
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let right = id.x + 1 < ${String(size)}u; let below = id.y + 1 < ${String(size)}u;
  var s0 = vec4(0f); var s1 = s0; var s2 = s0; var s3 = s0;
  var q = ${String(outputs / 2)}u + id.z * ${String(inputs * 9)}u;
  var at = id.y * ${String(size)}u + id.x;
  for (var i = 0u; i < ${String(inputs / 4)}u; i++) {
    let g0 = given[at];
    let g1 = select(V(), given[at + select(0u, 1u, right)], right);
    let g2 = select(V(), given[at + select(0u, ${String(size)}u, below)], below);
    let g3 = select(V(), given[at + select(0u, ${String(size + 1)}u, right && below)], right && below);
    ${taps.map(({ t, to, from }) => `s${String(to)} += vec4<f32>(M(${count(4).map((n) => weightsAt(`q + ${String(t * 4 + n)}u`, isHalf)).join(', ')}) * g${String(from)});`).join('\n    ')}
    q += 36u; at += ${String(size * size)}u;
  }
  ${ADDED} let p = id.z * ${String(4 * size * size)}u + id.y * ${String(4 * size)}u + id.x * 2u;
  made[p] = V(max(s0 + add, vec4(0f))); made[p + 1u] = V(max(s1 + add, vec4(0f)));
  made[p + ${String(2 * size)}u] = V(max(s2 + add, vec4(0f))); made[p + ${String(2 * size + 1)}u] = V(max(s3 + add, vec4(0f)));
}`;
  return { code, runs: [size / 8, size / 8, outputs / 4] };
}

/** Side of the picture the transform is taken of, and the columns of half its spectrum. */
export const WAVE = 64;
export const HALF_WAVE = WAVE / 2 + 1;

/**
 * The transform and its way back, along rows or columns, as sums with a fixed table of cosines and sines. A spectrum has
 * each channel's two parts side by side, as the model was taught them.
 */
export function waveShader(pass: 'rows' | 'columns' | 'columns back' | 'rows back', channels: number, isHalf: boolean): { readonly code: string; readonly runs: readonly [number, number, number] } {
  const fours = channels / 4, table = count(WAVE).map((k) => `vec2(${(Math.cos((2 * Math.PI * k) / WAVE) / 8).toFixed(9)}, ${(Math.sin((2 * Math.PI * k) / WAVE) / 8).toFixed(9)})`).join(', ');
  const start = `${head(isHalf)}
@group(0) @binding(1) var<storage, read> given: array<V>;
@group(0) @binding(2) var<storage, read_write> made: array<V>;
var<private> turn: array<vec2<f32>, ${String(WAVE)}> = array(${table});
const N = ${String(WAVE)}u; const H = ${String(HALF_WAVE)}u;
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3<u32>) {`;
  const groups = Math.ceil(HALF_WAVE / 8);
  if (pass === 'rows') return { runs: [groups, WAVE / 8, fours], code: `${start}
  if (id.x >= H) { return; }
  var re = vec4(0f); var im = vec4(0f); let at = (id.z * N + id.y) * N;
  for (var x = 0u; x < N; x++) { let v = vec4<f32>(given[at + x]); let t = turn[(x * id.x) % N]; re += t.x * v; im -= t.y * v; }
  let p = (id.z * 2u * N + id.y) * H + id.x;
  made[p] = V(vec4(re.x, im.x, re.y, im.y)); made[p + N * H] = V(vec4(re.z, im.z, re.w, im.w));
}` };
  if (pass === 'rows back') return { runs: [WAVE / 8, WAVE / 8, fours], code: `${start.replace('var<private>', '@group(0) @binding(3) var<storage, read> second: array<V>;\nvar<private>')}
  var sum = vec4(0f); let at = (id.z * 2u * N + id.y) * H;
  for (var u = 0u; u < H; u++) {
    let a = vec4<f32>(given[at + u]); let b = vec4<f32>(given[at + N * H + u]); let t = turn[(u * id.x) % N] * select(2f, 1f, u == 0u || u == H - 1u);
    sum += t.x * vec4(a.xz, b.xz) - t.y * vec4(a.yw, b.yw);
  }
  let p = (id.z * N + id.y) * N + id.x;
  made[p] = V(sum) + second[p];
}` };
  const sign = pass === 'columns' ? 'vec4(1f, -1f, 1f, -1f)' : 'vec4(-1f, 1f, -1f, 1f)';
  return { runs: [groups, WAVE / 8, 2 * fours], code: `${start}
  if (id.x >= H) { return; }
  var sum = vec4(0f); let at = id.z * N * H + id.x;
  for (var y = 0u; y < N; y++) { let v = vec4<f32>(given[at + y * H]); let t = turn[(y * id.y) % N]; sum += t.x * v + t.y * v.yxwz * ${sign}; }
  made[at + id.y * H] = V(sum);
}` };
}
