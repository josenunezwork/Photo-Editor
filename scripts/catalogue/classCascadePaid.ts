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
