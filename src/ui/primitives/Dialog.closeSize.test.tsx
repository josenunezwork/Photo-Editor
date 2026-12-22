// @vitest-environment jsdom
//
// The header close is the quiet 28 px button the dialog language asks for on a fine pointer, so a
// rich header is the same height as a ConfirmDialog's; a coarse pointer keeps the 44 px hand target.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

it('shrinks the header close to 28 px on desktop and keeps 44 px for a coarse pointer', () => {
  render(
    <TooltipProvider>
      <Dialog onOpenChange={() => undefined} open title="About"><p>Text</p></Dialog>
    </TooltipProvider>,
  );
  const close = screen.getByRole('button', { name: /^Close About/ });
  expect(close.className).toContain('md:h-7');
  expect(close.className).toContain('md:w-7');
  expect(close.className).toContain('[@media(pointer:coarse)]:h-11');
  expect(close.className).toContain('[@media(pointer:coarse)]:w-11');
});
