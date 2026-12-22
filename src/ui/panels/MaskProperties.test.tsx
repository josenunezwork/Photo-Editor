// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { MaskProperties } from './MaskProperties';
import { MASK_PROPERTIES_COPY as COPY, maskThumbnailGestures } from './maskPropertiesCopy';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';

afterEach(cleanup);
it('commits a numeric property once on Enter, cancels Escape, and names the paint target', () => {
  const document = createBlankDocument(2, 2, 'white');
  document.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(document);
  const layer = document.layers[0]!;
  render(<MaskProperties layer={layer} documentId={document.id} maskActive />);
  expect(screen.getByRole('status').textContent).toBe(COPY.maskTarget);
  fireEvent.click(screen.getByText(COPY.properties));
  const feather = screen.getByRole('spinbutton', { name: COPY.feather });
  feather.focus(); fireEvent.change(feather, { target: { value: '15' } });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  fireEvent.keyDown(feather, { key: 'Enter' });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.feather).toBe(15);
  const density = screen.getByRole('spinbutton', { name: COPY.density });
  density.focus(); fireEvent.change(density, { target: { value: '30' } });
  fireEvent.keyDown(density, { key: 'Escape' }); density.blur();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(document);
});


it('offers the mask-copy operation without a drag gesture', () => {
  const source = createRasterLayer({ id: 'source', name: 'Source', width: 2, height: 2 }); source.hasMask = true;
  const destination = createRasterLayer({ id: 'destination', name: 'Destination', width: 2, height: 2 });
  const document = createDocument({ name: 'Copy', width: 2, height: 2, layers: [source, destination], activeLayerId: source.id });
  useEditorStore.getState().setDocument(document);
  const original = useEditorStore.getState().copyLayerMask;
  const copy = vi.fn(); useEditorStore.setState({ copyLayerMask: copy });
  try {
    render(<MaskProperties layer={source} documentId={document.id} maskActive />);
    fireEvent.click(screen.getByText(COPY.properties));
    fireEvent.click(screen.getByText(COPY.copyOpen));
    expect(screen.getByRole('combobox', { name: COPY.copyTo })).toHaveProperty('textContent', '1. Destination');
    fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
    expect(copy).toHaveBeenCalledExactlyOnceWith(source.id, destination.id);
  } finally { useEditorStore.setState({ copyLayerMask: original }); }
});

it('draws close and link as icon buttons that keep their names', () => {
  const document = createBlankDocument(2, 2, 'white');
  document.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(document);
  const layer = document.layers[0]!;
  render(<MaskProperties layer={layer} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  const close = screen.getByRole('button', { name: COPY.close });
  expect(close.getAttribute('title')).toBe(COPY.close);
  expect(close.textContent).toBe('');
  const name = layer.maskLinked ? COPY.linked : COPY.unlinked;
  const link = screen.getByRole('button', { name });
  expect(link.getAttribute('title')).toBe(name);
  expect(link.textContent).toBe('');
  expect(link.querySelector('svg')).not.toBeNull();
});

it('clamps a typed value to the field range before sending it', () => {
  const document = createBlankDocument(2, 2, 'white');
  document.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(document);
  const original = useEditorStore.getState().setLayerMaskProperties;
  const set = vi.fn(); useEditorStore.setState({ setLayerMaskProperties: set });
  try {
    render(<MaskProperties layer={document.layers[0]!} documentId={document.id} maskActive />);
    fireEvent.click(screen.getByText(COPY.properties));
    const commit = (name: string, value: string) => {
      const field = screen.getByRole('spinbutton', { name });
      field.focus(); fireEvent.change(field, { target: { value } }); fireEvent.keyDown(field, { key: 'Enter' }); fireEvent.blur(field);
    };
    commit(COPY.feather, '5000'); commit(COPY.density, '250'); commit(COPY.density, '-20');
    expect(set.mock.calls).toEqual([[document.layers[0]!.id, { feather: 1000 }], [document.layers[0]!.id, { density: 1 }], [document.layers[0]!.id, { density: 0 }]]);
  } finally { useEditorStore.setState({ setLayerMaskProperties: original }); }
});

function freshMask() {
  const document = createBlankDocument(2, 2, 'white');
  document.layers[0]!.hasMask = true;
  useEditorStore.getState().setDocument(document);
  return document;
}
const commitField = (name: string, value: string) => {
  const field = screen.getByRole('spinbutton', { name });
  field.focus(); fireEvent.change(field, { target: { value } }); fireEvent.keyDown(field, { key: 'Enter' });
};

it('shows a committed density without float noise', () => {
  const document = freshMask();
  const view = render(<MaskProperties layer={document.layers[0]!} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  commitField(COPY.density, '30');
  const layer = useEditorStore.getState().document!.layers[0]!;
  view.rerender(<MaskProperties layer={layer} documentId={document.id} maskActive />);
  expect((screen.getByRole('spinbutton', { name: COPY.density }) as HTMLInputElement).value).toBe('30');
  commitField(COPY.density, '57');
  view.rerender(<MaskProperties layer={useEditorStore.getState().document!.layers[0]!} documentId={document.id} maskActive />);
  expect((screen.getByRole('spinbutton', { name: COPY.density }) as HTMLInputElement).value).toBe('57');
});

it('writes no history when a commit leaves the mask unchanged', () => {
  const document = freshMask();
  render(<MaskProperties layer={document.layers[0]!} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  commitField(COPY.feather, '0');
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  commitField(COPY.density, '100');
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it('renders single-value slider rows with label left, inline value and unit right, and full-width slider below', () => {
  const document = freshMask();
  const view = render(<MaskProperties layer={document.layers[0]!} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));

  for (const [kind, displayLabel, accessibleName, unit] of [
    ['feather', 'Mask feather', COPY.feather, 'px'],
    ['density', 'Mask density', COPY.density, '%'],
  ] as const) {
    const row = globalThis.document.querySelector(`[data-mask-properties-slider-row="${kind}"]`);
    expect(row).not.toBeNull();
    const header = row!.firstElementChild as HTMLElement;
    const sliderWrap = header.nextElementSibling as HTMLElement;
    const labelEl = screen.getByText(displayLabel);
    const spin = screen.getByRole('spinbutton', { name: accessibleName });
    const slider = screen.getByRole('slider', { name: accessibleName });
    expect(header.contains(labelEl)).toBe(true);
    expect(header.contains(spin)).toBe(true);
    expect(header.textContent).toContain(unit);
    expect(spin.className).toContain('bg-transparent');
    expect(sliderWrap.contains(slider)).toBe(true);
    expect(sliderWrap.contains(spin)).toBe(false);
  }

  // Double-clicking the label at default writes no History entry.
  fireEvent.doubleClick(screen.getByText('Mask feather'));
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

  // Double-clicking the label after an edit resets to default in one History entry.
  commitField(COPY.feather, '18');
  view.rerender(<MaskProperties layer={useEditorStore.getState().document!.layers[0]!} documentId={document.id} maskActive />);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  fireEvent.doubleClick(screen.getByText('Mask feather'));
  expect(useEditorStore.getState().document!.layers[0]!.maskProperties?.feather).toBe(0);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
});

it('offers the photo, the mask alone and the overlay as one view choice', () => {
  const document = freshMask();
  const layer = document.layers[0]!;
  useMaskViewStore.getState().clear();
  render(<MaskProperties layer={layer} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
  const checked = () => screen.getAllByRole('radio').filter(node => node.getAttribute('aria-checked') === 'true').map(node => node.textContent);
  expect(checked()).toEqual([COPY.photo]);
  pick(COPY.alone);
  expect(useMaskViewStore.getState()).toMatchObject({ documentId: document.id, layerId: layer.id, mode: 'alone' });
  pick(COPY.overlay);
  expect(useMaskViewStore.getState().mode).toBe('overlay');
  expect(checked()).toEqual([COPY.overlay]);
  pick(COPY.photo);
  expect(useMaskViewStore.getState().mode).toBeNull();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});

it('spells the thumbnail gestures for the platform', () => {
  const mac = maskThumbnailGestures('MacIntel').map(([gesture]) => gesture);
  const windows = maskThumbnailGestures('Win32').map(([gesture]) => gesture);
  expect(mac).toContain('⌘-click');
  expect(windows).toContain('Ctrl-click');
  expect(windows).toContain('Alt-drag');
});

it('says the mask is off and turns it on in place', () => {
  const document = freshMask();
  const layer = { ...document.layers[0]!, maskEnabled: false };
  const off = { ...document, layers: [layer] };
  useEditorStore.getState().setDocument(off);
  const view = render(<MaskProperties layer={layer} documentId={off.id} maskActive />);
  expect(screen.getByRole('status').textContent).toBe(COPY.off);
  fireEvent.click(screen.getByText(COPY.properties));
  fireEvent.click(screen.getByRole('button', { name: COPY.enable }));
  const next = useEditorStore.getState().document!.layers[0]!;
  expect(next.maskEnabled).toBe(true);
  view.rerender(<MaskProperties layer={next} documentId={off.id} maskActive />);
  expect(screen.queryByRole('button', { name: COPY.enable })).toBeNull();
  expect(screen.getByRole('dialog').contains(globalThis.document.activeElement)).toBe(true);
});

it('turns the mask settings off on a locked layer and says why, while the view stays available', () => {
  const document = freshMask();
  const layer = { ...document.layers[0]!, locked: true };
  useEditorStore.getState().setDocument({ ...document, layers: [layer] });
  render(<MaskProperties layer={layer} documentId={document.id} maskActive />);
  fireEvent.click(screen.getByText(COPY.properties));
  const reason = screen.getByText('Unlock the layer first');
  const settings = globalThis.document.querySelector('[aria-label="' + COPY.edits + '"]')!;
  expect(settings.hasAttribute('inert')).toBe(true);
  expect(settings.getAttribute('aria-describedby')).toBe(reason.id);
  expect(settings.contains(screen.getByRole('radio', { name: COPY.overlay }))).toBe(false);
});
