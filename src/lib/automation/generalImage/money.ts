export const MAX_SANE_IMAGE_CHARGE_MICROS = 100_000_000;

const WHOLE_CENTS_FORMAT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const THREE_DECIMAL_FORMAT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 3, maximumFractionDigits: 3 });

/**
 * Single money formatter across all spend, receipt, hold, and allowance copy.
 * Exact whole cents show two decimals ($1.50). Any non-whole-cent amount always shows three
 * decimals: costs round up ($2.100001 -> $2.101), and remaining amounts ('left') never round
 * above what is actually available.
 */
export function formatGeneralImageMoney(micros: number, kind: 'cost' | 'left' = 'cost'): string {
  if (!Number.isFinite(micros)) return WHOLE_CENTS_FORMAT.format(0);
  const clamped = Math.max(0, Math.round(micros));
  if (clamped % 10_000 === 0) return WHOLE_CENTS_FORMAT.format(clamped / 1_000_000);
  const mills = kind === 'left'
    ? Math.floor(clamped / 1_000)
    : Math.ceil(clamped / 1_000);
  return THREE_DECIMAL_FORMAT.format(mills / 1_000);
}

/** A small price the way a person says it: "5.5 cents", "56 cents"; from a dollar on, as money. `about` rounds to whole cents. */
export function priceInCents(micros: number, as: 'exact' | 'about' = 'exact'): string {
  if (micros >= 1_000_000) return formatGeneralImageMoney(micros);
  const cents = as === 'about' ? Math.ceil(micros / 10_000) : Math.ceil(micros / 1_000) / 10;
  return cents === 1 ? '1 cent' : `${cents} cents`;
}
