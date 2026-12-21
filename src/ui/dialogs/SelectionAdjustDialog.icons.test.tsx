// @vitest-environment jsdom
// Sparkles means Looks only: the Feather selection dialog wears the feather, like the mask dialog.
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { TooltipProvider } from '@/ui/primitives';

import { SelectionAdjustDialog } from './SelectionAdjustDialog';

afterEach(cleanup);

it('draws the feather icon, not Sparkles, in the Feather selection dialog', () => {
  render(
    <TooltipProvider>
      <SelectionAdjustDialog
        documentHeight={768}
        documentWidth={1024}
        kind="feather"
        onOpenChange={vi.fn()}
        onRadiusChange={vi.fn()}
        onSubmit={vi.fn()}
        open
        radius={4}
        selectionBounds={{ x: 10, y: 10, w: 100, h: 80 }}
      />
    </TooltipProvider>,
  );
  const tile = screen.getByRole('dialog').querySelector('[data-dialog-icon-tile] svg');
  expect(tile?.getAttribute('class')).toMatch(/lucide-feather/);
  expect(tile?.getAttribute('class')).not.toMatch(/lucide-sparkles/);
});
