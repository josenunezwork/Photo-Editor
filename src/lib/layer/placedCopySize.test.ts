import { expect, it } from 'vitest';

import { placedCopySize } from './placedCopySize';

it('keeps one size while a layer turns, even where its edge is half a pixel', () => {
  const sizes = new Set<string>();
  for (let step = 0; step < 360; step += 1) {
    const angle = step * Math.PI / 180;
    const corner = (x: number, y: number) => ({ x: 400 + x * Math.cos(angle) - y * Math.sin(angle), y: 300 + x * Math.sin(angle) + y * Math.cos(angle) });
    const corners = [corner(0, 0), corner(375.5, 0), corner(375.5, 250.5), corner(0, 250.5)] as const;
    const size = placedCopySize({ size: { w: 375.5, h: 250.5 }, quad: { corners } }, 3000, 2000);
    sizes.add(`${size?.width}x${size?.height}`);
  }
  expect([...sizes]).toEqual(['376x251']);
});
