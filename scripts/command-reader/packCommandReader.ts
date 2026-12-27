import { COMMAND_READER_FORMAT, type CommandReader } from '@/lib/command/learned/commandReader';

const largest = (table: Float32Array): number => table.reduce((max, value) => Math.max(max, Math.abs(value)), 1e-6);
const step = (value: number, scale: number, most: number): number => Math.max(-most, Math.min(most, Math.round(value / scale)));

/** Writes the file `openCommandReader` reads; the form is told there. */
export function packCommandReader({ ids, parts }: CommandReader): Uint8Array {
  const { places, width } = parts[0]!;
  const scales = parts.map(({ pull, bias, answers, vectors }) => {
    // A few far values would leave the many near ones no steps: the vectors are cut at three times their usual size.
    const usual = Math.sqrt(vectors.reduce((sum, value) => sum + value * value, 0) / vectors.length);
    return [largest(pull) / 127, largest(bias) / 127, largest(answers) / 127, usual * 3 / 7].map(value => Number(value.toPrecision(6)));
  });
  const head = new TextEncoder().encode(JSON.stringify({ format: COMMAND_READER_FORMAT, places, width, scales, ids }));
  const file = new Uint8Array(4 + head.length + parts.length * (places + ids.length + ids.length * width + places * width / 2));
  new DataView(file.buffer).setUint32(0, head.length, true);
  file.set(head, 4);
  let at = 4 + head.length;
  parts.forEach(({ pull, bias, answers, vectors }, part) => {
    const [forPull, forBias, forAnswers, forVectors] = scales[part] as [number, number, number, number];
    for (const [table, scale] of [[pull, forPull], [bias, forBias], [answers, forAnswers]] as const) for (const value of table) file[at++] = step(value, scale, 127) & 255;
    for (let i = 0; i < vectors.length; i += 2) file[at++] = (step(vectors[i]!, forVectors, 7) & 15) | (step(vectors[i + 1]!, forVectors, 7) & 15) << 4;
  });
  return file;
}
