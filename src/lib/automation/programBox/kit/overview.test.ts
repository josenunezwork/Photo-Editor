import { expect, it } from 'vitest';

import { overview } from './overview';
import { fill } from './pictures';

it('holds hundreds of products in two sizes on one sheet that can be made', () => {
  const sizes = [['1080x1080', fill(24, 24, '#336699')], ['1080x1350', fill(24, 30, '#336699')]] as const, all = (count: number) => Array.from({ length: count }, (_, n) => sizes.map(([size, picture]) => ({ name: `mug-${n.toString()}-${size}`, size, picture }))).flat();
  for (const count of [3, 58, 200]) {
    const made = overview((_text, { size }) => fill(60, size, '#1c1b1a'), all(count));
    expect(made.height).toBeLessThanOrEqual(12_200);
    expect(made.width).toBeLessThanOrEqual(4000);
  }
});
