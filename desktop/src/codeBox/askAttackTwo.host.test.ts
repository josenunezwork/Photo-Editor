/** Second attacks on Ask (29 December 2026): the clock of the box. A red one is a hole. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { packBoxFrame } from '../../../src/lib/automation/programBox/programBox';
import { runProgramInBox } from '../../../src/lib/automation/programBox/programBoxRun';
import { ProgramBox, type BoxPageMessage } from './host';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

// 14: “as long again after each new file it reads” (happenedIn) is 60 seconds. A tenth of a second for each photo, and then nothing.
it('14 ends a program that hangs at the last of 400 files within five minutes', async () => {
  const files = Array.from({ length: 400 }, (_, index) => `${String(index)}.jpg`), replies = files.map(file => packBoxFrame({ say: 'want', file }));
  let at = 0;
  const box = new ProgramBox({
    workerSource: () => 'worker',
    openPage: (hear: (message: BoxPageMessage) => void) => {
      const beat = setInterval(() => hear({ holds: 1000 }), 500);
      return Promise.resolve({
        post: (message) => { if ('mount' in message) queueMicrotask(() => hear({ mounted: true })); else { const reply = replies[at++]; if (reply) setTimeout(() => hear({ reply }), 100); } },
        resident: () => 1000, kill: () => clearInterval(beat),
      });
    },
  });
  let ended = '';
  void runProgramInBox(box, { folder: { files, open: null }, program: '', readFile: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }).then(() => { ended = 'done'; }, (error: { code: string }) => { ended = error.code; });
  await vi.advanceTimersByTimeAsync(45_000);
  expect(at).toBe(401);
  await vi.advanceTimersByTimeAsync(300_000);
  const afterFive = ended;
  box.end();
  expect(afterFive).toBe('time');
});
