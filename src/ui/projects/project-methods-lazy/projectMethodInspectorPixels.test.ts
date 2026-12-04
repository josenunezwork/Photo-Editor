import { expect, it } from 'vitest';
import { clampInspectorPan, detailOutputWindow, outputToSourcePoint, sampleBeforeWindow, visibleOutputWindow } from './projectMethodInspectorPixels';

it('maps rounded rectangular preview axes independently', () => {
  const window = detailOutputWindow({ width: 1001, height: 777 }, { width: 640, height: 497 }, { x: 500, y: 388 })!;
  expect(window.output.width).toBe(240 * 1001 / 640);
  expect(window.output.height).toBe(240 * 777 / 497);
  expect(outputToSourcePoint({ x: 10, y: 30 }, { scale: 0.5, translateX: -10, translateY: 20 })).toEqual({ x: 40, y: 20 });
  expect(outputToSourcePoint({ x: 0, y: 0 }, { scale: 0, translateX: 0, translateY: 0 })).toBeNull();
  expect(detailOutputWindow({ width: NaN, height: 1 }, { width: 1, height: 1 }, { x: 0, y: 0 })).toBeNull();
});

it('preserves identity bytes and transparent borders without shifting the source', () => {
  const source = { width: 2, height: 1, rgba: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]) };
  const transform = { scale: 1, translateX: 1, translateY: 0 };
  expect(sampleBeforeWindow(source, { x: 0, y: 0, width: 3, height: 1 }, { width: 3, height: 1 }, transform)?.rgba)
    .toEqual(new Uint8Array([0, 0, 0, 0, ...source.rgba]));
  expect(sampleBeforeWindow(source, { x: 0, y: 0, width: 2, height: 1 }, { width: 1, height: 1 }, { ...transform, translateX: 0 })?.rgba)
    .toEqual(new Uint8Array([25, 35, 45, 255]));
});

it.each([{ width: 1000, height: 1300 }, { width: 1300, height: 1000 }])('reaches all four corners at 100 percent: %j', output => {
  const viewport = { width: 500, height: 400 };
  for (const x of [0, -10000]) for (const y of [0, -10000]) {
    const pan = clampInspectorPan({ x, y }, output, viewport, 1);
    const visible = visibleOutputWindow(pan, output, viewport, 1);
    expect(visible.x).toBe(x === 0 ? 0 : output.width - viewport.width);
    expect(visible.y).toBe(y === 0 ? 0 : output.height - viewport.height);
  }
  expect(clampInspectorPan({ x: -1000, y: -1000 }, { width: 100, height: 80 }, viewport, 1)).toEqual({ x: 200, y: 160 });
});
