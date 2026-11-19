const WHOLE_CENTS_FORMAT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const THREE_DECIMAL_FORMAT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 3, maximumFractionDigits: 3 });

/**
 * Single money formatter across all spend, receipt, hold, and allowance copy.
 * Exact to the cent when the displayed amount is whole cents, otherwise three decimals ($0.047).
 * Remaining amounts ('left') never round above what is actually available.
 */
export function formatGeneralImageMoney(micros: number, kind: 'cost' | 'left' = 'cost'): string {
  const clamped = Math.max(0, Math.round(micros));
  if (clamped === 0) return WHOLE_CENTS_FORMAT.format(0);
  const mills = kind === 'left'
    ? Math.floor(clamped / 1_000)
    : Math.max(1, Math.round(clamped / 1_000));
  const dollars = mills / 1_000;
  return mills % 10 === 0 ? WHOLE_CENTS_FORMAT.format(dollars) : THREE_DECIMAL_FORMAT.format(dollars);
}
