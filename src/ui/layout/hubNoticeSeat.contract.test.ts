import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');

const css = readFileSync(resolve(root, 'src/index.css'), 'utf8');
const from = css.slice(css.indexOf(".app-chrome[data-hub-open='true'] > .editor-notice-seat {"));
const seat = from.slice(0, from.indexOf('}'));

it('puts notices in front of the hub, which covers the page from a later place in it', () => {
  const seatZ = Number(/z-index: (\d+);/u.exec(seat)![1]);
  const hub = readFileSync(resolve(root, 'src/ui/hub/ProjectHub.tsx'), 'utf8');
  const hubZ = Number(/className="cq-inline absolute inset-0 z-(\d+) /u.exec(hub)![1]);
  expect(seatZ).toBeGreaterThan(hubZ);
});

it('keeps notices beside an open Ask column, whose title they would cover', () => {
  expect(seat).toContain('inset-inline: 0 var(--editor-right-gutter, 0px);');
  expect(seat).toContain('100% - var(--editor-right-gutter, 0px)');
});
