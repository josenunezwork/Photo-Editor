import { reasonCodeOf, RUN_REASONS, RUN_REMEDIES } from '@/lib/run/contract';
import type { ReviewPhoto } from './runs';

export interface WithoutPicture { readonly why: string; readonly next: string; readonly photos: readonly string[] }

/** Stuck photos nothing was made for, by reason, the largest group first. In the words and with the next step that every other command gives. */
export function whyWithoutPicture(photos: readonly Pick<ReviewPhoto, 'source' | 'why'>[]): WithoutPicture[] {
  const groups = new Map<string, string[]>();
  for (const { source, why } of photos) {
    const code = why.map(reasonCodeOf).find(found => found !== null) ?? 'needs-a-look';
    groups.set(code, [...groups.get(code) ?? [], source]);
  }
  return [...groups].sort(([, a], [, b]) => b.length - a.length).map(([code, sources]) => {
    const known = code as keyof typeof RUN_REASONS;
    return { why: RUN_REASONS[known].sentence, next: RUN_REMEDIES[known].sentence, photos: sources };
  });
}
