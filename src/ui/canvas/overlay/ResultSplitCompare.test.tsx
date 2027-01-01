// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { ResultSplitCompare } from './ResultSplitCompare';
import { RESULT_SPLIT_COMPARE_COPY } from './resultSplitCompareCopy';

const before = useEditorStore.getState();
afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.replaceChildren(); useEditorStore.setState({ document: before.document, viewport: before.viewport }); });

it('opens and closes with one and the same line, which glides as the handle does', () => {
  const area = document.body.appendChild(document.createElement('div'));
  area.id = 'canvas-workspace';
  Object.defineProperties(area, { clientWidth: { value: 400 }, clientHeight: { value: 300 } });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as never);
  useEditorStore.setState({ document: createBlankDocument(400, 300), viewport: { ...before.viewport, zoom: 1, panX: 0, panY: 0 } });
  render(<ResultSplitCompare before={{ image: {} as ImageBitmap, width: 400, height: 300, isCurrent: () => true }} />);

  const handle = screen.getByRole('slider', { name: RESULT_SPLIT_COMPARE_COPY.handle });
  const lines = (): HTMLElement[] => [...area.querySelectorAll<HTMLElement>('[data-result-split-compare-line]')];
  const middles = (): number[] => [parseFloat(lines()[0]!.style.left) + 1, parseFloat(handle.style.left) + parseFloat(handle.style.width) / 2];
  const press = (): void => { fireEvent.pointerDown(handle, { button: 0, pointerId: 1 }); fireEvent.pointerUp(handle, { pointerId: 1 }); };
  const line = lines()[0]!;
  expect(middles()).toEqual([16, 16]);

  for (const middle of [200, 16]) {
    press();
    expect(lines()).toEqual([line]);
    expect(lines()[0]).toBe(line);
    expect(middles()).toEqual([middle, middle]);
    expect(line.style.transition).toMatch(/^left \d+ms/);
    expect(line.style.transition).toBe(handle.style.transition);
  }
});
