/** Which of what was made is handed out when a later program makes nothing of it, and that no way out of the road ends in an empty picture. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Looked } from '@/lib/automation/askLook/look';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { isEmptied } from './emptied';
import { withoutHeld } from './neverOut';
import { newMemory } from './passes';

/**
 * Its writer saw a flaw in one place, could not cure it, and ends with a no or a question. The result before it is not lost with that: it goes
 * out, with the flaw told. Only where the whole of it is not what was asked for is the no the better answer.
 */
export const isBetterThanNo = (looks: readonly Looked[]): boolean => !looks.some(({ doubts }) => doubts?.some(({ isMissed, place }) => isMissed && !place));

const pixelsIn = ({ results }: ProgramBoxOutcome): (readonly [string, Pixels])[] => results.flatMap((one) => (one.kind === 'picture' && !one.packed ? [[one.name, { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength) }] as const] : []));
/** The last of these that has a picture with something on it, without its empty ones; when none has, the last in words. The best is given last. */
export async function withoutEmpty(wish: string, outcomes: readonly ProgramBoxOutcome[], files: readonly string[], photo: (name: string) => Promise<Pixels | null>): Promise<ProgramBoxOutcome> {
  let words: ProgramBoxOutcome | null = null;
  for (const outcome of [...outcomes].reverse()) {
    const pictures = pixelsIn(outcome), given = pictures.length ? (await Promise.all(files.map((name) => photo(name).catch(() => null)))).filter((one) => one !== null) : [], emptied = new Set(pictures.filter(([, one]) => isEmptied(wish, one, given)).map(([name]) => name));
    if (!emptied.size) return outcome;
    const { outcome: left } = withoutHeld({ outcome, looks: [] }, { wish, program: '', used: [], memory: newMemory(), looks: [], emptied, untouched: new Set(), canPaint: false });
    if (left.answer?.did === 'done') return left;
    words ??= left;
  }
  return words ?? outcomes.at(-1)!;
}
