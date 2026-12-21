// @vitest-environment jsdom
// The check strip's tick is the app's one bare tick (no ring round it), not a private drawing.
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ASK_BARE_TICK_PATH } from '@/ui/primitives/askSpark';

import { CheckGlyph } from './CatalogueCheckStrip';

afterEach(cleanup);

it('draws the original-photo check with the shared bare tick path', () => {
  const { container } = render(<CheckGlyph />);
  expect(container.querySelector('[data-catalogue-check-glyph="original"] path')!.getAttribute('d')).toBe(ASK_BARE_TICK_PATH);
});
