import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');

it('puts notices in front of the hub, which covers the page from a later place in it', () => {
  const css = readFileSync(resolve(root, 'src/index.css'), 'utf8');
  const seat = css.slice(css.indexOf(".app-chrome[data-hub-open='true'] > .editor-notice-seat {"));
  const seatZ = Number(/z-index: (\d+);/u.exec(seat.slice(0, seat.indexOf('}')))![1]);
  const hub = readFileSync(resolve(root, 'src/ui/hub/ProjectHub.tsx'), 'utf8');
  const hubZ = Number(/className="cq-inline absolute inset-0 z-(\d+) /u.exec(hub)![1]);
  expect(seatZ).toBeGreaterThan(hubZ);
});
