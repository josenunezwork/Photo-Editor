/**
 * Whether what a program made goes back to its writer for a second look, which costs more than the program did.
 *
 * Counted on 29 December 2026 over 355 looks of Haiku at its own results: 7 made right, 5 made wrong, 24 wrong ones kept. Not one
 * of the 136 looks at an answer, a list or new names made anything right, and in Photoshop files our own code finds what is odd
 * for nothing (kit/signs.ts). What is left are pictures, which only eyes can judge, and a refusal that the program came to by a
 * test of its own ("I found 5 things and not 6"), which is mostly the test's fault.
 */
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

export function isLookWorth(program: string, { answer, results }: Pick<ProgramBoxOutcome, 'answer' | 'results'>): boolean {
  if (!answer) return false;
  if (answer.did !== 'done') return (program.match(/\banswer\(/gu)?.length ?? 0) > 1;
  return results.some(({ kind }) => kind === 'picture' || kind === 'layer');
}
