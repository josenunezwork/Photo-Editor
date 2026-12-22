// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const model = vi.hoisted(() => ({ current: 24, applyCalls: [] as number[] }));
vi.mock('./textMetricEntryModel', async (importOriginal) => {
  const original = await importOriginal<typeof import('./textMetricEntryModel')>();
  return {
    ...original,
    captureTextMetricOwner: (documentId: string | null, layerId: string) => ({
      documentId, layerId, layer: { deref: () => ({ id: layerId, text: {} }) },
    }),
    ownsTextMetric: () => true,
    textMetricValue: () => model.current,
    applyTextMetric: (_owner: unknown, _field: unknown, value: number) => {
      model.applyCalls.push(value);
      model.current = value;
      return 'applied';
    },
  };
});

import { TextMetricField } from './TextMetricField';
import { useTextMetricEntry } from './useTextMetricEntry';

// jsdom has no PointerEvent; a MouseEvent carries the coordinates the scrub reads.
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
}
Object.defineProperty(window, 'PointerEvent', { configurable: true, value: TestPointerEvent });

function Harness({ disabled = false }: { disabled?: boolean }) {
  const entry = useTextMetricEntry({ active: true, documentId: 'doc', layerId: 'text', settled: () => true });
  return (
    <>
      <TextMetricField disabled={disabled} entry={entry} field="fontSize" label="Size" max={400} min={6} step={1} value={model.current} />
      <p id={entry.statusId} role="status">{entry.snapshot.message}</p>
    </>
  );
}

beforeEach(() => {
  model.current = 24;
  model.applyCalls = [];
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('dragging the Size label scrubs the value and commits exactly once, when the drag ends', () => {
  render(<Harness />);
  const label = screen.getByText('Size');
  const input = screen.getByRole('spinbutton') as HTMLInputElement;
  fireEvent.pointerDown(label, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(label, { clientX: 140, pointerId: 1 });
  expect(input.value).toBe('34');
  fireEvent.pointerMove(label, { clientX: 160, pointerId: 1 });
  expect(input.value).toBe('39');
  expect(model.applyCalls).toEqual([]);
  fireEvent.pointerUp(label, { clientX: 160, pointerId: 1 });
  expect(model.applyCalls).toEqual([39]);
});

it('Escape during a label scrub restores the figure and commits nothing', () => {
  render(<Harness />);
  const label = screen.getByText('Size');
  const input = screen.getByRole('spinbutton') as HTMLInputElement;
  fireEvent.pointerDown(label, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(label, { clientX: 160, pointerId: 1 });
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(input.value).toBe('24');
  expect(model.applyCalls).toEqual([]);
});

it('a disabled metric offers no label scrub', () => {
  render(<Harness disabled />);
  expect(screen.getByText('Size').hasAttribute('data-scrub-label')).toBe(false);
});

it('Shift and an arrow step the figure by ten, and Enter commits it once', () => {
  render(<Harness />);
  const input = screen.getByRole('spinbutton') as HTMLInputElement;
  input.focus();
  fireEvent.keyDown(input, { key: 'ArrowUp', shiftKey: true });
  expect(input.value).toBe('34');
  expect(model.applyCalls).toEqual([]);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(model.applyCalls).toEqual([34]);
});
