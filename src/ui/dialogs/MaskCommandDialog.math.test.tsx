// @vitest-environment jsdom
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { MaskCommandDialog } from './MaskCommandDialog';
import { MASK_COMMAND_COPY as COPY } from './maskCommandCopy';
import { closeMaskCommand, openMaskCommand, useMaskCommandStore } from './maskCommandStore';

beforeEach(() => {
  useEditorStore.getState().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'a',
    layers: [createRasterLayer({ id: 'a', name: 'Mask', width: 2, height: 1, hasMask: true })] }));
});
afterEach(() => { cleanup(); closeMaskCommand(); });

function open(kind: 'feather' | 'density') {
  openMaskCommand(kind, 'a');
  render(<TooltipProvider><MaskCommandDialog request={useMaskCommandStore.getState().request!} /></TooltipProvider>);
}

it('feather accepts "3+5", commits 8, and prints px as a suffix', () => {
  open('feather');
  const field = screen.getByRole('spinbutton', { name: COPY.featherLabel }) as HTMLInputElement;
  field.focus();
  fireEvent.change(field, { target: { value: '3+5' } });
  fireEvent.blur(field);
  expect(field.value).toBe('8');
  const unit = screen.getByRole('dialog').querySelectorAll('[data-number-unit]');
  expect(unit).toHaveLength(1);
  expect(unit[0]!.textContent).toBe('px');
  fireEvent.click(screen.getByRole('button', { name: COPY.setFeather }));
  expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.feather).toBe(8);
});

it('density accepts "50+7" and prints % outside the value', () => {
  open('density');
  const field = screen.getByRole('spinbutton', { name: COPY.densityLabel }) as HTMLInputElement;
  field.focus();
  fireEvent.change(field, { target: { value: '50+7' } });
  fireEvent.blur(field);
  expect(field.value).toBe('57');
  expect(screen.getByRole('dialog').querySelector('[data-number-unit]')!.textContent).toBe('%');
});
