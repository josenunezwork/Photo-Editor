import { photoMendParams } from '@/lib/photoBlurShape';
import type { FoundBlur } from '@/lib/shell/recoverDetailState';

export const RECOVER_DETAIL_MIN_STRENGTH = 0;
export const RECOVER_DETAIL_MAX_STRENGTH = 130;
export const RECOVER_DETAIL_DEFAULT_STRENGTH = 100;

/** What the worker is asked for. At 100 percent it is Ask's own step, grain and all; below, less grain goes as well, so that the photo comes near by degrees. */
export function recoverDetailParams({ blur, amount, grain }: FoundBlur, strength: number): Readonly<Record<string, number>> {
  const share = Math.max(RECOVER_DETAIL_MIN_STRENGTH, Math.min(RECOVER_DETAIL_MAX_STRENGTH, strength)) / 100;
  return photoMendParams(grain ? Math.min(1, share) : 0, { blur, amount: amount * share });
}
