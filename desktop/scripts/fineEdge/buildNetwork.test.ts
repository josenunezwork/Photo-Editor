/** The makers' numbers in the place and the form in which Core ML wants them. The answers written down here are PyTorch's own, from the same small lists. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';

import { followed, tensorsOf, toHalf, writeWeights } from './buildNetwork';
import { EDGE_NETWORK_NAMES, EDGE_NETWORKS, EDGE_SOURCES } from './edgeNetworks';

/** In every engine that runs these tests; the list of types is older. */
declare const Float16Array: new (from: Iterable<number> | ArrayBufferLike, at?: number, length?: number) => Float32Array<ArrayBuffer>;

type List = readonly [shape: readonly number[], numbers: readonly number[]];
/** As the makers write it: the length of a list, the list, and then the numbers in 32 bits. */
function makers(lists: Readonly<Record<string, List>>): Uint8Array {
  let at = 0;
  const told = Object.fromEntries(Object.entries(lists).map(([name, [shape, numbers]]) => [name, { dtype: 'F32', shape, data_offsets: [at, at += numbers.length * 4] }])), text = Buffer.from(JSON.stringify(told)), size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(text.length));
  return Buffer.concat([size, text, ...Object.values(lists).map(([, numbers]) => Buffer.from(Float32Array.from(numbers).buffer))]);
}
/** 0, 1.75, .75, 2.5, 1.5, .5, 2.25, 1.25, .25, 2, 1 and over again. */
const some = (...shape: number[]): List => [shape, Array.from({ length: shape.reduce((a, b) => a * b) }, (_, n) => n * 7 % 11 / 4)];
const floats = (halves: Uint16Array): number[] => [...new Float16Array(halves.buffer, halves.byteOffset, halves.length)];

it('rounds to 16 bits as the system itself does, straight from a double', () => {
  // Over 32 bits the first would be a tie and come out one step too high.
  for (const value of [1 + 2 ** -11 + 2 ** -30, 1 + 2 ** -11, 1 + 3 * 2 ** -11, 0, -2, 1 / 3, 65_504, 65_520, 1e9, 2 ** -24, 2 ** -25, 1.5 * 2 ** -25, 6.1e-5, -7.7e-6, Infinity]) expect([value, toHalf(value)]).toEqual([value, new Uint16Array(new Float16Array([value]).buffer)[0]]);
});

it('works out each list as PyTorch does', () => {
  const tensor = tensorsOf(makers({
    plain: some(3), grid: some(1, 10, 2), apart: some(5, 2), rows: some(1, 2, 3, 3), 'c.0.weight': some(3, 2, 2, 2), 'c.0.bias': some(3), 'c.1.weight': [[3], [1, 2, 0.5]], 'c.1.bias': [[3], [0.25, -1, 3]], 'c.1.running_mean': [[3], [0.5, 1, -2]], 'c.1.running_var': [[3], [4, 0.25, 1]],
    table: [[23 * 23, 1], Array.from({ length: 23 * 23 }, (_, n) => n)],
  })), made = (step: string): number[] => floats(followed(step, tensor)), near = (values: readonly number[]) => values.map((value) => expect.closeTo(value, 3) as number);
  expect(made('copy plain')).toEqual([0, 1.75, 0.75]);
  expect(made('fill 1 3')).toEqual([1, 1, 1]);
  expect([...followed('turn 5 3', tensor)]).toEqual([3, 4, 0, 1, 2]);
  expect(made('places 5 grid').slice(0, 10)).toEqual(near([0.7261, 1.0352, 1.5479, 2.0605, 2.3691, 0.303, 0.708, 1.3418, 1.8691, 2.1641]));
  expect(made('apart 3 apart')).toEqual([1.5, 0.75, 0, 0.5, 2.5, 1.75, 2.25, 1.5, 0.75, 1.25, 0.5, 2.5, 0.25, 2.25, 1.5, 2, 1.25, 0.5]);
  expect(made('apart 4 apart').slice(0, 8)).toEqual(near([1.5, 0.9644, 0.4285, 0, 0.5, 1.9287, 2.1777, 1.75]));
  expect(made('fused c.0.weight c.1')).toEqual(near([0, 0.875, 0.375, 1.25, 0.75, 0.25, 1.125, 0.625, 1, 8, 4, 0, 7, 3, 10, 6, 0.25, 1.125, 0.625, 0.125, 1, 0.5, 0, 0.875]));
  expect(made('fusedbias c.0.weight c.1')).toEqual(near([0, 2, 4.375]));
  // Row 1 of a kernel of three by three, its two channels beside one another.
  const [, rows] = some(1, 2, 3, 3);
  expect(made('row 1 rows')).toEqual([3, 12, 4, 13, 5, 14].map((n) => rows[n]));
  // Place 0 and place 143 are as far apart as a window of twelve by twelve lets them be.
  const bias = made('bias table');
  expect([bias[0], bias[143], bias[143 * 144], bias[1]]).toEqual([11 * 23 + 11, 0, 528, 11 * 23 + 10]);
  // Of a picture of 24 places the last window holds what was shifted in from the other side.
  const shift = made('shift 24'), window = 3 * 144 * 144;
  expect([shift[0], shift[window], shift[window + 5], shift[window + 6], shift[window + 6 * 12], shift.length]).toEqual([0, 0, 0, -100, -100, 4 * 144 * 144]);
  expect([made('across 3 2'), made('down 3 2 2')]).toEqual([[-3, -1, -3, -1, -1, 1, -1, 1, 1, 3, 1, 3], Array.from({ length: 12 }, (_, n) => (Math.floor(n / 2) % 2 ? 3 : 1))]);
  expect(() => made('copy nothing')).toThrow('has no nothing');
  expect(() => made('bake plain')).toThrow('bake');
});

it('lays the lists down as Core ML reads them, each from a multiple of 64 on', () => {
  const pieces: Uint8Array[] = [];
  writeWeights(makers({ plain: some(3) }), 'copy plain\nturn 4 1\n', (piece) => pieces.push(piece));
  const file = Buffer.concat(pieces), head = (at: number): unknown[] => [file.readUInt32LE(at), file.readUInt32LE(at + 4), Number(file.readBigUInt64LE(at + 8)), Number(file.readBigUInt64LE(at + 16))];
  expect([file.readUInt32LE(0), file.readUInt32LE(4), file.length]).toEqual([2, 2, 320 + 8]);
  expect([head(64), head(192)]).toEqual([[0xdeadbeef, 1, 6, 128], [0xdeadbeef, 7, 8, 256]]);
  expect([file.readUInt16LE(130), file.readUInt16LE(256), file.readUInt16LE(262)]).toEqual([toHalf(1.75), 1, 0]);
});

it('ships the programs that its sums were taken with', () => {
  for (const name of EDGE_NETWORK_NAMES) {
    const program = gunzipSync(readFileSync(join(EDGE_SOURCES, `${name}.mlmodel.gz`)));
    expect({ byteLength: program.length, sha256: createHash('sha256').update(program).digest('hex') }).toEqual(EDGE_NETWORKS[name].program);
  }
});
