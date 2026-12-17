// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The native command witness is covered by its own suites; here the model's
// verdict is fixed so the test reads only what the hook says about the entry.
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
    applyTextMetric: (_owner: unknown, _field: unknown, value: number, bounds: { min: number; max: number }) => {
      model.applyCalls.push(value);
      const bounded = Math.min(bounds.max, Math.max(bounds.min, value));
      if (bounded === model.current) return 'unchanged';
      model.current = bounded;
      return 'applied';
    },
  };
});

import { TextMetricField } from './TextMetricField';
import { useTextMetricEntry } from './useTextMetricEntry';

function Harness() {
  const entry = useTextMetricEntry({ active: true, documentId: 'doc', layerId: 'text', settled: () => true });
  return (
    <>
      <TextMetricField disabled={false} entry={entry} field="fontSize" label="Size" max={400} min={6} step={1} value={model.current} />
      <p id={entry.statusId} role="status">{entry.snapshot.message}</p>
    </>
  );
}

function enter(input: HTMLInputElement, text: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeEach(() => {
  model.current = 24;
  model.applyCalls = [];
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useTextMetricEntry clamp notice', () => {
  it('says why a typed Size above the range became 400, once, in place of "applied"', () => {
    render(<Harness />);
    const size = screen.getByRole('spinbutton') as HTMLInputElement;
    enter(size, '999');
    const status = screen.getByRole('status').textContent ?? '';
    expect(model.applyCalls).toEqual([999]);
    expect(status).toMatch(/400/);
    expect(status).not.toMatch(/applied\./);
    expect(status).toBe('Size set to the 400 maximum.');
  });

  it('explains the clamp instead of "unchanged" when Size is already at the bound', () => {
    model.current = 400;
    render(<Harness />);
    const size = screen.getByRole('spinbutton') as HTMLInputElement;
    enter(size, '999');
    expect(screen.getByRole('status').textContent).toBe('Size set to the 400 maximum.');
  });

  it('names the minimum for a value below the range', () => {
    render(<Harness />);
    enter(screen.getByRole('spinbutton') as HTMLInputElement, '2');
    expect(screen.getByRole('status').textContent).toBe('Size set to the 6 minimum.');
    expect(model.current).toBe(6);
  });

  it('keeps "applied" for an in-range entry', () => {
    render(<Harness />);
    enter(screen.getByRole('spinbutton') as HTMLInputElement, '48');
    expect(screen.getByRole('status').textContent).toBe('Size applied.');
  });
});
