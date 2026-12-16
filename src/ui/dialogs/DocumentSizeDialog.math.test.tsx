// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { DocumentSizeDialog } from './DocumentSizeDialog';

afterEach(cleanup);

it('DPI accepts arithmetic and commits the result', () => {
  const setDpi = vi.fn();
  render(<TooltipProvider><DocumentSizeDialog actionLabel="Create" dpi={72} fill="white" height={100} includeDpi
    onFillChange={vi.fn()} onHeightChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn()} onWidthChange={vi.fn()}
    open setDpi={setDpi} title="New Document" width={100} /></TooltipProvider>);
  const field = screen.getByRole('spinbutton', { name: 'DPI' }) as HTMLInputElement;
  field.focus();
  fireEvent.change(field, { target: { value: '72+24' } });
  fireEvent.blur(field);
  expect(setDpi).toHaveBeenCalledTimes(1);
  expect(setDpi).toHaveBeenCalledWith(96);
});
