/**
 * The one tune/check split of development photos. Every engine-eval tool that separates what a lane may tune on
 * from what it may only read totals for (the capture bank, the draft-choice meter) calls this function, so a
 * change to the rule moves every tool together.
 */
import { createHash } from 'node:crypto';

export type DevelopmentSplit = 'tune' | 'check';

/**
 * The side a source photo is on, from its sha256 alone: about two thirds tune (per-item results may be shown), one
 * third check (totals only). Every item made from one photo carries that photo's hash and so lands on one side.
 *
 * The function is only as consistent as the hash it is given. The capture bank holds the sha256 of a task's decoded
 * source pixels; the draft-choice dump holds the sha256 of the photo file the planted case was cut from. One photo
 * reaches both tools under two different hashes, so its side can differ between them until both record the same one.
 */
export function developmentSplit(sourcePhotoSha256: string): DevelopmentSplit {
  if (!/^[0-9a-f]{64}$/.test(sourcePhotoSha256)) throw new Error('A development split needs the source photo sha256.');
  const bucket = createHash('sha256').update(`development-split-v1\n${sourcePhotoSha256}`).digest().readUInt32BE(0) % 3;
  return bucket === 0 ? 'check' : 'tune';
}
