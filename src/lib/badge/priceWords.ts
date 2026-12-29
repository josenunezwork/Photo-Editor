const EURO = 'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK';
/** What a shop in each region prices in; the browser knows how to write money, not which. */
export const CURRENCIES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(EURO.split(' ').map((region) => [region, 'EUR'])),
  AE: 'AED', AR: 'ARS', AU: 'AUD', BR: 'BRL', CA: 'CAD', CH: 'CHF', CL: 'CLP', CN: 'CNY', CO: 'COP', CZ: 'CZK', DK: 'DKK', EG: 'EGP',
  GB: 'GBP', HK: 'HKD', HU: 'HUF', ID: 'IDR', IL: 'ILS', IN: 'INR', IS: 'ISK', JP: 'JPY', KR: 'KRW', LI: 'CHF', MA: 'MAD', MX: 'MXN', MY: 'MYR',
  NG: 'NGN', NO: 'NOK', NZ: 'NZD', PE: 'PEN', PH: 'PHP', PK: 'PKR', PL: 'PLN', RO: 'RON', RS: 'RSD', SA: 'SAR', SE: 'SEK', SG: 'SGD', TH: 'THB',
  TR: 'TRY', TW: 'TWD', UA: 'UAH', US: 'USD', VN: 'VND', ZA: 'ZAR',
};

let moneyNames: ReadonlySet<string> | null = null;

/** "$", "€", "CHF", "kr", "zł", "Euro": the ways to write each currency above, in English and in the person's languages. */
function isMoneyName(words: string): boolean {
  if (/^\p{L}{0,3}\p{Sc}$/u.test(words)) return true;
  // A code counts in capitals alone: "2 pen" is no price in Peru.
  moneyNames ??= new Set([...new Set(Object.values(CURRENCIES))].flatMap((currency) => [currency, ...(['narrowSymbol', 'name'] as const).flatMap((currencyDisplay) =>
    ['en', ...globalThis.navigator.languages].flatMap((locale) => {
      try {
        const written = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay, maximumFractionDigits: 0 });
        return [1, 2].flatMap((amount) => written.formatToParts(amount)).flatMap(({ type, value }) => (type === 'currency' && value !== currency ? value.toLowerCase() : []));
      } catch { return []; }
    }))]));
  return moneyNames.has(words) || moneyNames.has(words.toLowerCase());
}

/** Whether words are a price and nothing else: one number with a currency before it, after it or both. "$5 off" and "250 g" are none. */
export function readsAsPrice(words: string): boolean {
  const [, before = '', after = ''] = /^(\D*?)\s*\d[\d\s.,'’]*[-–—]*\s*(\D*)$/u.exec(words.trim()) ?? [];
  const names = [before, after].filter(Boolean);
  return names.length > 0 && names.every(isMoneyName);
}
