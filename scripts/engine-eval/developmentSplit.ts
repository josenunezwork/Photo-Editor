import { createHash } from 'node:crypto';

export type DevelopmentSplit = 'tune' | 'check';

export function developmentSplit(sourcePhotoSha256: string): DevelopmentSplit {
  if (!/^[0-9a-f]{64}$/.test(sourcePhotoSha256)) throw new Error('A development split needs the source photo sha256.');
  const bucket = createHash('sha256').update(`development-split-v1\n${sourcePhotoSha256}`).digest().readUInt32BE(0) % 3;
  return bucket === 0 ? 'check' : 'tune';
}
