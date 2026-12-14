// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { MaskProperties } from './MaskProperties';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';

const original = useEditorStore.getState().setLayerMaskProperties;
afterEach(() => { cleanup(); useEditorStore.setState({ setLayerMaskProperties: original }); });

function setup() {
  const document = createBlankDocument(2, 2, 'white');
  document.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(document);
  const set = vi.fn(); useEditorStore.setState({ setLayerMaskProperties: set });
  render(<MaskProperties layer={document.layers[0]!} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  const commit = (name: string, value: string) => {
    const field = screen.getByRole('spinbutton', { name });
    field.focus(); fireEvent.change(field, { target: { value } }); fireEvent.keyDown(field, { key: 'Enter' });
  };
  const notice = () => screen.queryAllByRole('status').map(node => node.textContent ?? '').find(text => text.includes(' set to the ')) ?? null;
  return { set, commit, notice, layerId: document.layers[0]!.id };
}

it('says why a typed density became 100', () => {
  const { set, commit, notice, layerId } = setup();
  expect(notice()).toBeNull();
  commit(COPY.density, '250');
  expect(set).toHaveBeenCalledWith(layerId, { density: 1 });
  const text = notice();
  expect(text).toContain('Mask density');
  expect(text).toContain('250');
  expect(text).toContain('100');
  expect(text).toBe('Mask density set to the 100 % maximum. You typed 250.');
});

it('names the minimum for a negative feather and clears on the next in-range edit', () => {
  const { set, commit, notice, layerId } = setup();
  commit(COPY.feather, '-5');
  expect(notice()).toBe('Mask feather set to the 0 px minimum. You typed -5.');
  commit(COPY.feather, '12');
  expect(set).toHaveBeenLastCalledWith(layerId, { feather: 12 });
  expect(notice()).toBeNull();
});
