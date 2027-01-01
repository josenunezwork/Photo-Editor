/**
 * The app's closed program box for the tools of the desk host, which set words and change layered files in it. Electron opens such a box, and the host is no Electron
 * and starts nothing of the kind: so main holds the boxes (desktop/src/deskWords.ts), and only the frames go over the wire (hostWire.ts). What runs in them are
 * the tools' own programs, as at the command line (desktop/scripts/askHarness/boxPort.ts).
 */
import type { Answer, ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';

import type { FromHost, ToHost } from './hostWire';

/** On a full Mac its page may not open at the first try, or at the second. */
const MORE_STARTS = 4;
const CANCELLED: Answer = { frame: null, failed: 'cancelled' };

export interface BoxesOverWire { readonly open: () => Promise<{ readonly port: ProgramBoxPort; close(): void }>; readonly boxed: (message: Extract<ToHost, { is: 'boxed' }>) => void }
export function boxesOverWire(post: (message: FromHost) => void): BoxesOverWire {
  const waiting = new Map<number, { readonly box: number; readonly done: (answer: Answer) => void }>();
  let last = 0, boxes = 0;
  const settle = (n: number, answer: Answer): void => { const one = waiting.get(n); waiting.delete(n); one?.done(answer); };
  return {
    // It takes its room only once a program starts in it.
    open: () => {
      const box = boxes += 1, call = (does: 'start' | 'step', frame: Uint8Array): Promise<Answer> => new Promise((done) => { const n = last += 1; waiting.set(n, { box, done }); post({ is: 'box', n, box, does, frame }); });
      const leave = (isOver: boolean): void => { post({ is: 'box over', box, isOver }); for (const [n, one] of waiting) if (one.box === box) settle(n, CANCELLED); };
      return Promise.resolve({
        port: {
          start: async (frame) => { let answer = await call('start', frame); for (let more = MORE_STARTS; more > 0 && answer.failed === 'unavailable'; more -= 1) answer = await call('start', frame); return answer; },
          step: (frame) => call('step', frame),
          end: () => { leave(false); },
        },
        close: () => { leave(true); },
      });
    },
    boxed: ({ answer, n }) => { settle(n, answer); },
  };
}
