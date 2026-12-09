// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { ColorRangeDialog } from './ColorRangeDialog';

afterEach(cleanup);

it('keeps its controls and drops the result-guide box that restated them', () => {
  render(<TooltipProvider><ColorRangeDialog documentHeight={600} documentWidth={800} onOpenChange={vi.fn()}
    onSettingsChange={vi.fn()} onSubmit={vi.fn()} open previewBounds={{ x: 0, y: 0, width: 40, height: 30 }}
    settings={{ antialias: true, color: '#ff0000', criterion: 'composite', feather: 0, mode: 'replace', threshold: 32 }} /></TooltipProvider>);
  expect(screen.getByRole('button', { name: 'Select Colors' })).toBeTruthy();
  expect(screen.getByLabelText('Color range reference color')).toBeTruthy();
  expect(screen.queryByText('Color range result guide')).toBeNull();
  expect(screen.getByRole('dialog').querySelector('[data-color-range-summary]')).toBeNull();
});
