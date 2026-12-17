// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { MaskProperties } from './MaskProperties';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';

afterEach(cleanup);

function open() {
  const document = createBlankDocument(2, 2, 'white');
  document.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(document);
  render(<MaskProperties layer={document.layers[0]!} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
}
const enter = (name: string, text: string) => {
  const field = screen.getByRole('spinbutton', { name });
  field.focus(); fireEvent.change(field, { target: { value: text } }); fireEvent.keyDown(field, { key: 'Enter' });
};

it('feather and density accept arithmetic and commit the result', () => {
  open();
  enter(COPY.feather, '100+20');
  expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.feather).toBe(120);
  enter(COPY.density, '*0.5');
  expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.density).toBe(0.5);
});

it('prints each unit inside its field, outside the value and the accessible name', () => {
  open();
  for (const [name, unit] of [[COPY.feather, 'px'], [COPY.density, '%']] as const) {
    const field = screen.getByRole('spinbutton', { name }) as HTMLInputElement;
    const badge = field.parentElement!.querySelector('[data-number-unit]');
    expect(badge?.textContent).toBe(unit);
    expect(field.value).not.toContain(unit);
  }
});
