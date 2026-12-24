import { CLEAN_PLATE, QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { QUALITY_REFUSED } from '@/lib/run/quality/words';
import type { ChoosePorts, RunQuality } from '../quality/choose';
import type { openRunCropDoor } from '../quality/cropDoor';

/** Run cap (USD) a class cascade uses without --spend-cap: the clean-plate ledger's own $3 maximum. */
export const CLASS_CASCADE_DEFAULT_SPEND_CAP_USD = '3';

/**
 * The clean-plate run cap for `catalogue:fix --class-cascade`, or undefined when the run stays local. Owner 2026-12-05:
 * generation is on by default; `--no-paid` opts out and `--spend-cap` lowers the cap. `--paid` is accepted and redundant.
 * The per-call quote, reservation ledger and receipts are unchanged: `cleanPlateSpendCap` still validates the cap.
 */
export function classCascadeSpendCap(flags: Readonly<{ classCascade: boolean; paid: boolean; noPaid: boolean; spendCap: string | undefined }>): string | undefined {
  if ((flags.paid || flags.noPaid || flags.spendCap !== undefined) && !flags.classCascade) {
    throw new Error('Paid catalogue removal options (--paid, --no-paid, --spend-cap) require --class-cascade');
  }
  if (flags.noPaid && (flags.paid || flags.spendCap !== undefined)) throw new Error('--no-paid cannot be combined with --paid or --spend-cap');
  if (!flags.classCascade || flags.noPaid) return undefined;
  return flags.spendCap ?? CLASS_CASCADE_DEFAULT_SPEND_CAP_USD;
}

/** What a class cascade may send. Without `door` it works as it did before the quality choice. */
export interface ClassCascadeSending { readonly spendCap?: string; readonly quality?: RunQuality['record']; readonly door?: (folder: string) => ReturnType<typeof openRunCropDoor> }
const usd = (micros: number) => (micros / 1_000_000).toFixed(6);

/**
 * With the quality choice on, this command asks the same rule as `catalogue:release`, for its own kind of thing sent: a crop
 * and a mask. A yes for that kind lets it send, `--paid` and `--spend-cap` count only where nobody has chosen or to lower
 * the limit, and otherwise it stays on this computer.
 */
export async function classCascadeSending(input: string, flags: Parameters<typeof classCascadeSpendCap>[0] & { readonly paidBatch: boolean; readonly quality?: 'ask' | 'mac' },
  on = QUALITY_CHOICE_ON, world?: ChoosePorts): Promise<ClassCascadeSending> {
  const spendCap = classCascadeSpendCap({ ...flags, paid: flags.paid || flags.paidBatch });
  if (!on) return spendCap === undefined ? {} : { spendCap };
  if (flags.noPaid) return {};
  if (flags.paidBatch) throw new Error(QUALITY_REFUSED.batch);
  const [{ chooseQuality }, { openRunCropDoor }, { cleanPlateSpendCap }] = await Promise.all([import('../quality/choose'), import('../quality/cropDoor'), import('./generatedCleanPlateSpend')]);
  const mostMicros = cleanPlateSpendCap(CLASS_CASCADE_DEFAULT_SPEND_CAP_USD);
  const typed = flags.spendCap !== undefined ? { flag: '--spend-cap', limitMicros: cleanPlateSpendCap(flags.spendCap) } : flags.paid ? { flag: '--paid', otherwiseMicros: mostMicros } : undefined;
  const { record, sending } = await chooseQuality({ input, use: CLEAN_PLATE, mostMicros, ...(flags.quality ? { qualityFlag: flags.quality } : {}), ...(typed ? { typed } : {}) }, world);
  return sending ? { quality: record, spendCap: usd(sending.capMicros), door: folder => openRunCropDoor(sending, folder) } : { quality: record };
}
