// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { MaskProperties } from './MaskProperties';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';

const original = useEditorStore.getState().copyLayerMask;
afterEach(() => { cleanup(); useEditorStore.setState({ copyLayerMask: original }); });

function setup(copy: (sourceId: string, targetId: string) => void) {
  const source = createRasterLayer({ id: 'source', name: 'Source', width: 2, height: 2 }); source.hasMask = true;
  const first = createRasterLayer({ id: 'first', name: 'Layer 2', width: 2, height: 2 });
  const second = createRasterLayer({ id: 'second', name: 'Layer 3', width: 2, height: 2 });
  const document = createDocument({ name: 'Copy', width: 2, height: 2, layers: [source, first, second], activeLayerId: source.id });
  useEditorStore.getState().setDocument(document);
  const stub = vi.fn(copy); useEditorStore.setState({ copyLayerMask: stub });
  render(<MaskProperties layer={source} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  fireEvent.click(screen.getByText(COPY.copyOpen));
  const click = () => fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
  const line = () => screen.queryAllByRole('status').find(node => node.dataset.maskCopyResult !== undefined)?.textContent ?? null;
  return { stub, click, line };
}

it('says the mask was copied when the document changed', () => {
  const { stub, click, line } = setup(() => {
    const current = useEditorStore.getState().document!;
    useEditorStore.setState({ document: { ...current } });
  });
  expect(line()).toBeNull();
  click();
  expect(stub).toHaveBeenCalledExactlyOnceWith('source', 'first');
  expect(line()).toBe(COPY.copied('Layer 2'));
  expect(line()).toBe('Mask copied to “Layer 2”. Undo restores it.');
});

it('says the mask was not copied when the store refuses silently', () => {
  const { click, line } = setup(() => undefined);
  click();
  expect(line()).toBe(COPY.notCopied);
});

it('shows copyFailed for a throwing copy and does not throw out of the click', () => {
  const { click, line } = setup(() => { throw new Error('upload failed'); });
  expect(click).not.toThrow();
  expect(line()).toBe(COPY.copyFailed);
});

it('clears the line when the destination changes', () => {
  const { click, line } = setup(() => undefined);
  click();
  expect(line()).toBe(COPY.notCopied);
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.copyTo }), /Layer 3/);
  expect(line()).toBeNull();
});

it('keeps the full layer name as each destination option’s tooltip', async () => {
  const { click } = setup(() => undefined);
  void click;
  const trigger = screen.getByRole('combobox', { name: COPY.copyTo });
  act(() => { trigger.focus(); });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  expect(screen.getAllByRole('option', { name: /Layer 3/ }).at(-1)!.getAttribute('title')).toBe('Layer 3');
});
