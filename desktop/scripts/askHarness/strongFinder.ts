/** The strong finder of the app (segmentation/strongCutterModel.ts) for the harness: on the processor instead of the graphics card, so slower and with the same outline. */
import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import { preprocessForSalientObject } from '@/lib/segmentation/salientObjectModel';
import { preparedForStrong, strongProbability } from '@/lib/segmentation/strongCutterModel';

const SIZE = 1024, THREADS = 3;
interface Said { readonly id: number; readonly data?: Float32Array; readonly wrong?: string }
export function strongFinder(folder: string): (photo: Pixels) => Promise<Uint8Array> {
  const waiting = new Map<number, (said: Said) => void>();
  let opened: ChildProcess | null = null, count = 0;
  /** Opened with the first photo; it holds up nobody who wants to end. */
  const finder = (): ChildProcess => {
    if (opened) return opened;
    const one = opened = fork(join(import.meta.dirname, 'strongFinderProcess.mjs'), [JSON.stringify({ folder, home: process.cwd(), size: SIZE, threads: THREADS })], { serialization: 'advanced', execArgv: [] });
    one.on('message', (said: Said) => { waiting.get(said.id)?.(said); waiting.delete(said.id); if (!waiting.size) { one.unref(); one.channel?.unref(); } });
    one.on('exit', () => { opened = null; for (const [id, tell] of waiting) tell({ id, wrong: 'The finder ended.' }); waiting.clear(); });
    return one;
  };
  const run = (input: Float32Array): Promise<Float32Array> => new Promise((done, fail) => { const id = count += 1; waiting.set(id, ({ data, wrong }) => { if (data) done(data); else fail(new Error(wrong)); }); const one = finder(); one.ref(); one.channel?.ref(); one.send({ id, input }); });
  return async ({ data, height, width }) => {
    const small = strongProbability(await run(preparedForStrong(preprocessForSalientObject(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height)))).alpha, out = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const u = Math.min(SIZE - 1.001, Math.max(0, (x + 0.5) * SIZE / width - 0.5)), v = Math.min(SIZE - 1.001, Math.max(0, (y + 0.5) * SIZE / height - 0.5)), l = Math.floor(u), t = Math.floor(v), p = t * SIZE + l;
      out[y * width + x] = Math.round((small[p]! * (1 - u + l) + small[p + 1]! * (u - l)) * (1 - v + t) + (small[p + SIZE]! * (1 - u + l) + small[p + SIZE + 1]! * (u - l)) * (v - t));
    }
    return out;
  };
}
