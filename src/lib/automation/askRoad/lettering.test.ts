import { expect, it } from 'vitest';

import { hardKind } from '@/lib/automation/askDesk/whoGoes';

import { withoutLettering } from './lettering';

const kindOf = (wish: string): string | null => hardKind(withoutLettering(wish));

it('colors in lettering that is to read otherwise are no colors, and everywhere else they are', () => {
  for (const wish of ['Change 925 Sterling Silver to 14K Gold Plated.', 'change “Silver Ring” to “Gold Ring”', 'Replace Rose Gold 585 with White Gold 750.']) expect(kindOf(wish), wish).toBe(null);
  for (const wish of ['Change the Silver Ring to Gold.', 'Change Silver to Gold.', 'Change the mug to navy.', 'Change 925 Sterling Silver to 14K Gold Plated, and make the box navy blue.', 'The white candle in dark red, #7C1F2B.']) expect(kindOf(wish), wish).toBe('part');
});
