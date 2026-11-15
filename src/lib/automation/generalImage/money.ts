/** Amounts are integer microdollars; a displayed allowance never promises a fractional cent. */
export function formatGeneralImageMoney(micros: number, kind: 'cost' | 'left' = 'cost'): string {
  const cents = Math.max(0, micros) / 10_000;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format((kind === 'left' ? Math.floor(cents) : Math.ceil(cents)) / 100);
}
