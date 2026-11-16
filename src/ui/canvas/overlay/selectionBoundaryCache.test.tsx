// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSelectionFromMask, type Selection } from '@/model/Selection';

import { RulerOverlay } from './overlayPainters';
import { selectionBoundary } from './selectionOutline';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('selectionBoundary document-edge cache', () => {
  it('extracts mask edges once and projects subsequent pan/zoom frames without re-reading mask pixels', () => {
    const recordedOps: Array<Array<readonly [string, number, number]>> = [];
    vi.stubGlobal(
      'Path2D',
      class FakePath2D {
        readonly ops: Array<readonly [string, number, number]> = [];
        constructor() {
          recordedOps.push(this.ops);
        }
        moveTo(x: number, y: number) {
          this.ops.push(['M', x, y]);
        }
        lineTo(x: number, y: number) {
          this.ops.push(['L', x, y]);
        }
      },
    );

    const mask = new Float32Array(8 * 8);
    mask[0] = 1; // touches x=0 and y=0 borders
    mask[2 * 8 + 3] = 1;
    mask[2 * 8 + 4] = 1;
    const base = createSelectionFromMask(8, 8, mask);

    let dataReads = 0;
    const trackedData = new Proxy(base.data, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/u.test(prop)) {
          dataReads += 1;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const selection: Selection = {
      ...base,
      data: trackedData,
    };

    const first = selectionBoundary(
      selection,
      { panX: 10, panY: 20, zoom: 2 },
      { height: 600, width: 800 },
      'committed',
    );
    expect(first.kind).toBe('path');
    expect(dataReads).toBeGreaterThan(0);

    const readsAfterFirst = dataReads;
    const second = selectionBoundary(
      selection,
      { panX: -30, panY: 15, zoom: 4 },
      { height: 600, width: 800 },
      'committed',
    );
    expect(second.kind).toBe('path');
    expect(dataReads).toBe(readsAfterFirst);

    // Every segment in the second projection is scaled and translated identically.
    expect(recordedOps).toHaveLength(2);
    expect(recordedOps[0]!.length).toBeGreaterThan(0);
    expect(recordedOps[1]!.length).toBe(recordedOps[0]!.length);
    for (let i = 0; i < recordedOps[0]!.length; i += 1) {
      const [opA, xA, yA] = recordedOps[0]![i]!;
      const [opB, xB, yB] = recordedOps[1]![i]!;
      expect(opB).toBe(opA);
      const docX = (xA - 10) / 2;
      const docY = (yA - 20) / 2;
      expect(xB).toBe(-30 + docX * 4);
      expect(yB).toBe(15 + docY * 4);
    }
  });
});

describe('RulerOverlay canvas strip rendering', () => {
  it('draws horizontal and vertical ticks onto two strip canvases without creating per-tick DOM nodes', () => {
    const fillRectCalls: Array<readonly [number, number, number, number]> = [];
    const fillTextCalls: Array<readonly [string, number, number]> = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          clearRect: vi.fn(),
          fillRect: (x: number, y: number, w: number, h: number) => {
            fillRectCalls.push([x, y, w, h]);
          },
          fillStyle: '',
          fillText: (text: string, x: number, y: number) => {
            fillTextCalls.push([text, x, y]);
          },
          font: '',
          restore: vi.fn(),
          rotate: vi.fn(),
          save: vi.fn(),
          setTransform: vi.fn(),
          textAlign: 'center',
          textBaseline: 'top',
          translate: vi.fn(),
        }) as unknown as CanvasRenderingContext2D,
    );

    const { container, rerender } = render(
      <RulerOverlay
        canvasHeight={900}
        canvasWidth={1440}
        dpr={2}
        horizontalTicks={[
          { label: '0', major: true, position: 40, value: 0 },
          { major: false, position: 90, value: 50 },
          { label: '100', major: true, position: 140, value: 100 },
        ]}
        verticalTicks={[
          { label: '0', major: true, position: 60, value: 0 },
          { major: false, position: 110, value: 50 },
        ]}
      />,
    );

    expect(container.querySelectorAll('canvas')).toHaveLength(2);
    expect(container.querySelectorAll('span')).toHaveLength(0);
    expect(fillRectCalls).toHaveLength(5);
    expect(fillTextCalls.map(([label]) => label)).toEqual(['0', '100', '0']);

    let mutations = 0;
    const observer = new MutationObserver((records) => {
      mutations += records.length;
    });
    observer.observe(container, { attributes: true, childList: true, subtree: true });

    rerender(
      <RulerOverlay
        canvasHeight={900}
        canvasWidth={1440}
        dpr={2}
        horizontalTicks={[
          { label: '0', major: true, position: 64, value: 0 },
          { major: false, position: 164, value: 50 },
          { label: '100', major: true, position: 264, value: 100 },
          { major: false, position: 364, value: 150 },
        ]}
        verticalTicks={[
          { label: '0', major: true, position: 84, value: 0 },
          { major: false, position: 184, value: 50 },
        ]}
      />,
    );
    observer.disconnect();

    expect(mutations).toBe(0);
    expect(container.querySelectorAll('span')).toHaveLength(0);
  });
});
