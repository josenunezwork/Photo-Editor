/** Why a program in the program box (src/lib/automation/programBox/programBox.ts) gave no result. The bridge to the Mac app carries these words and no others. */
export const PROGRAM_BOX_FAILURES = [
  /** The program has a mistake: it does not parse, or it threw. */
  'program',
  /** It ran past its time, or past its memory. */
  'time', 'memory',
  /** The box's process ended by itself, or answered with something that is no answer. */
  'crashed', 'reply',
  /** A result is not what it says it is, or there are too many. */
  'result',
  /** What was handed in is over a limit. */
  'input',
  'cancelled', 'busy', 'unavailable',
] as const;
/** Boxes side by side at most, each a process of its own for one program; how many a Mac has: `boxesAtOnce` (programBox.ts). */
export const MOST_PROGRAM_BOXES = 4;
export type ProgramBoxFailureCode = (typeof PROGRAM_BOX_FAILURES)[number];
