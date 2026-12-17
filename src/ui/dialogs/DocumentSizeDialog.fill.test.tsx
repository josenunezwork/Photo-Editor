// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { DocumentSizeDialog } from './DocumentSizeDialog';

afterEach(cleanup);

function renderNewDocument(onFillChange = vi.fn()) {
  render(<TooltipProvider><DocumentSizeDialog actionLabel="Create" dpi={72} fill="white" height={768} includeDpi
    onFillChange={onFillChange} onHeightChange={vi.fn()} onOpenChange={vi.fn()} onSubmit={vi.fn()} onWidthChange={vi.fn()}
    open setDpi={vi.fn()} title="New Document" width={1024} /></TooltipProvider>);
}

it('offers the document fill as the same segmented control as New Layer, not a dropdown', () => {
  const onFillChange = vi.fn();
  renderNewDocument(onFillChange);
  const group = screen.getByRole('radiogroup', { name: 'Document fill' });
  expect(group.closest('[data-document-size-row="fill"]')).toBeTruthy();
  const radios = screen.getAllByRole('radio').map((radio) => [radio.textContent, radio.getAttribute('aria-checked')]);
  expect(radios).toEqual([['Transparent', 'false'], ['White', 'true'], ['Foreground', 'false'], ['Background', 'false']]);
  expect(screen.queryByRole('combobox')).toBeNull();
  // Four segments with swatches need about 357 px; the 420 px default leaves 306 beside the label column.
  expect(screen.getByRole('dialog').className).toContain('w-[min(480px,calc(100vw-24px))]');
  fireEvent.click(screen.getByRole('radio', { name: 'Background' }));
  expect(onFillChange).toHaveBeenCalledWith('background');
});

it('names the live foreground and background colours in the fill tooltips', async () => {
  useEditorStore.setState({ foregroundColor: '#1a2b3c', backgroundColor: '#d4e5f6' });
  const user = userEvent.setup({ delay: null });
  renderNewDocument();
  await user.hover(screen.getByRole('radio', { name: 'Foreground' }));
  expect((await screen.findByRole('tooltip')).textContent).toContain('Foreground color #1A2B3C');

  cleanup();
  renderNewDocument();
  await user.hover(screen.getByRole('radio', { name: 'Background' }));
  expect((await screen.findByRole('tooltip')).textContent).toContain('Background color #D4E5F6');
});
