// The program boxes that the tools of the Python desk set words and change layered files in. The desk host asks for them by number over its wire
// (scripts/deskHost/boxWords.ts); each is opened at its first program and closed when its job no longer needs it, or when the host is gone. The person's choice
// about programs that Ask wrote does not reach here: only the app's own programs run in these.

import type { BoxKeeper } from '../../scripts/deskHost/hostWire';
import type { ProgramBox } from './codeBox/host';

/** `most`: so many side by side. The host keeps to that by itself; here one that counts wrong gets none. */
export function deskBoxKeeper(open: () => Pick<ProgramBox, 'start' | 'step' | 'end'>, most: number): BoxKeeper {
  const boxes = new Map<number, ReturnType<typeof open>>();
  const over = (box: number, isOver: boolean): void => { boxes.get(box)?.end(); if (isOver) boxes.delete(box); };
  return {
    run: async (box, does, frame) => {
      const one = boxes.get(box) ?? (does === 'start' && boxes.size < most ? open() : null);
      if (!one) return { frame: null, failed: 'unavailable' };
      boxes.set(box, one);
      return does === 'start' ? one.start(frame) : one.step(frame);
    },
    over,
    allOver: () => { for (const box of [...boxes.keys()]) over(box, true); },
  };
}
