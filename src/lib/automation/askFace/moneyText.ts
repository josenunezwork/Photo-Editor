/** “12 cents”, “$1.80”, “$18”. Rounded up: a price is never less than what is paid. */
export function moneyText(usd: number): string {
  const cents = Math.ceil(usd * 100 - 1e-6);
  if (cents <= 0) return 'nothing';
  if (cents < 100) return cents === 1 ? '1 cent' : `${String(cents)} cents`;
  return cents % 100 === 0 ? `$${String(cents / 100)}` : `$${(cents / 100).toFixed(2)}`;
}
