/** Attacks of lane askattack (29 December 2026): the watch over the box, and honest work that it ends. Red until mended. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { packBoxFrame } from '../../../src/lib/automation/programBox/programBox';
import { runProgramInBox } from '../../../src/lib/automation/programBox/programBoxRun';
import { ProgramBox, type BoxPageMessage } from './host';

/** A page that is there all the time, and works `workMs` on each frame. */
function honest(replies: readonly Uint8Array[], workMs: number) {
  let at = 0;
  return new ProgramBox({
    workerSource: () => 'worker',
    openPage: (hear: (message: BoxPageMessage) => void) => {
      const beat = setInterval(() => hear({ holds: 1000 }), 500);
      return Promise.resolve({
        post: (message) => { if ('mount' in message) queueMicrotask(() => hear({ mounted: true })); else { const reply = replies[at++]!; setTimeout(() => hear({ reply }), workMs); } },
        resident: () => 1000, kill: () => clearInterval(beat),
      });
    },
  });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

// The main process stood still for seven seconds (a full Mac, a file on a slow disk). Nobody could hear the box in that time; it is there.
it('does not take its own pause of seven seconds for the end of the box', async () => {
  const run = runProgramInBox(honest([packBoxFrame({ say: 'done' })], 20_000), { folder: { files: [], open: null }, program: '', readFile: () => Promise.resolve(null) }).then(() => 'done', (error: { code: string }) => error.code);
  await vi.advanceTimersByTimeAsync(2_000);
  vi.setSystemTime(Date.now() + 7_000);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await run).toBe('done');
});

// “Do All 400” with two and a half seconds of work for each large photo: 1,000 seconds, and the box ends all of it after 900, with 359 photos done.
it('lets honest work on 400 large photos come to its end', async () => {
  const files = Array.from({ length: 400 }, (_, index) => `${String(index)}.jpg`);
  const box = honest([...files.map(file => packBoxFrame({ say: 'want', file })), packBoxFrame({ say: 'done' })], 2_500);
  const run = runProgramInBox(box, { folder: { files, open: null }, program: '', readFile: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }).then(() => 'done', (error: { code: string }) => error.code);
  await vi.advanceTimersByTimeAsync(1_100_000);
  expect(await run).toBe('done');
});
