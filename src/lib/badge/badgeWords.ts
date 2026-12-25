import type { BadgeWords } from './badgeDesigns';

const EURO = 'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK';
/** What a shop in each region prices in; the browser knows how to write money, not which. */
const CURRENCIES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(EURO.split(' ').map((region) => [region, 'EUR'])),
  AE: 'AED', AR: 'ARS', AU: 'AUD', BR: 'BRL', CA: 'CAD', CH: 'CHF', CL: 'CLP', CN: 'CNY', CO: 'COP', CZ: 'CZK', DK: 'DKK', EG: 'EGP',
  GB: 'GBP', HK: 'HKD', HU: 'HUF', ID: 'IDR', IL: 'ILS', IN: 'INR', IS: 'ISK', JP: 'JPY', KR: 'KRW', LI: 'CHF', MA: 'MAD', MX: 'MXN', MY: 'MYR',
  NG: 'NGN', NO: 'NOK', NZ: 'NZD', PE: 'PEN', PH: 'PHP', PK: 'PKR', PL: 'PLN', RO: 'RON', RS: 'RSD', SA: 'SAR', SE: 'SEK', SG: 'SGD', TH: 'THB',
  TR: 'TRY', TW: 'TWD', UA: 'UAH', US: 'USD', VN: 'VND', ZA: 'ZAR',
};
/** Where a small price has no decimals, or none that anybody writes. */
const ROUND_PRICES: Readonly<Record<string, number>> = {
  CLP: 9990, COP: 49900, HUF: 4990, IDR: 99000, INR: 499, ISK: 2990, JPY: 2490, KRW: 24900, NGN: 9900, PKR: 1990, TWD: 499, VND: 249000,
};

function regionOf(tag: string): string | undefined {
  try {
    const locale = new Intl.Locale(tag);
    return locale.region ?? locale.maximize().region;
  } catch { return undefined; }
}

/** What each kind of badge says, in the way of the person's region: "-30%" or "−30 %", "$24.90" or "24,90 €". */
export function badgeWords(languages: readonly string[]): Readonly<Record<BadgeWords, string>> {
  // The first language that names a region says more than an earlier one that names none.
  const locale = languages.find((tag) => /[-_][A-Z]{2}\b/u.test(tag)) ?? languages[0] ?? 'en-US';
  const currency = CURRENCIES[regionOf(locale) ?? 'US'] ?? 'USD';
  const price = ROUND_PRICES[currency];
  const write = (value: number, options: Intl.NumberFormatOptions, fallback: string) => {
    try { return new Intl.NumberFormat(locale, options).format(value); } catch { return fallback; }
  };
  return {
    new: 'New',
    sale: 'Sale',
    percent: write(-0.3, { style: 'percent' }, '-30%'),
    price: write(price ?? 24.9, { style: 'currency', currency, currencyDisplay: 'narrowSymbol',
      ...(price === undefined ? { minimumFractionDigits: 2 } : { maximumFractionDigits: 0, minimumFractionDigits: 0 }) }, '$24.90'),
  };
}
