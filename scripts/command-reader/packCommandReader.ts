import { COMMAND_READER_FORMAT, type CommandReader } from '@/lib/command/learned/commandReader';

/** Writes the file `openCommandReader` reads; the form is told there. */
export function packCommandReader(reader: CommandReader): Uint8Array {
  const { ids, places, width } = reader;
  const top = (table: Float32Array, most: number) => table.reduce((max, value) => Math.max(max, Math.abs(value)), 1e-6) / most;
  // A few far values would leave the many near ones no steps: the vectors are cut at three times their usual size.
  const usual = Math.sqrt(reader.vectors.reduce((sum, value) => sum + value * value, 0) / Math.max(1, reader.vectors.reduce((count, value) => count + (value === 0 ? 0 : 1), 0)));
  const scales = [top(reader.pull, 127), top(reader.bias, 127), top(reader.answers, 127), usual * 3 / 7].map(value => Number(value.toPrecision(6)));
  const head = new TextEncoder().encode(JSON.stringify({ format: COMMAND_READER_FORMAT, places, width, scales, ids }));
  const step = (value: number, scale: number, most: number) => Math.max(-most, Math.min(most, Math.round(value / scale)));
  const file = new Uint8Array(4 + head.length + places + ids.length + ids.length * width + places * width / 2);
  new DataView(file.buffer).setUint32(0, head.length, true);
  file.set(head, 4);
  let at = 4 + head.length;
  for (const [table, scale] of [[reader.pull, scales[0]!], [reader.bias, scales[1]!], [reader.answers, scales[2]!]] as const) for (const value of table) file[at++] = step(value, scale, 127) & 255;
  for (let i = 0; i < places * width; i += 2) file[at++] = (step(reader.vectors[i]!, scales[3]!, 7) & 15) | (step(reader.vectors[i + 1]!, scales[3]!, 7) & 15) << 4;
  return file;
}
