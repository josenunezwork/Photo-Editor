import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { renderSetTilePreviewInWorker } from './askSetWorkerOps';
import { askSetBackgroundRgb, askSetCanFrame, askSetFrameLayout } from './askSetFraming';

const options = { hasOpenDocument: false, availableSetCount: 10 };
const fill = readAskSetRequest('centered, square, white backgrounds', options)!.backgroundFill!;

function scene(width: number, height: number, productWidth = 20, productHeight = 40) {
  const rgba = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const subject = x >= 10 && x < 10 + productWidth && y >= 12 && y < 12 + productHeight;
    rgba.set(subject ? [100, 40, 30, 255] : [225, 225, 225, 255], (y * width + x) * 4);
    alpha[y * width + x] = subject ? 255 : 0;
  }
  return { rgba, alpha };
}

describe('catalogue framing', () => {
  it.each([
    { name: 'tall product in a portrait frame', width: 80, height: 120, productWidth: 20, productHeight: 100, square: false, output: [80, 120], scale: 0.96 },
    { name: 'wide product in a landscape frame', width: 120, height: 80, productWidth: 100, productHeight: 20, square: false, output: [120, 80], scale: 0.96 },
    { name: 'small product in a large portrait frame', width: 80, height: 120, productWidth: 8, productHeight: 24, square: false, output: [20, 30], scale: 1 },
    { name: 'small product in a large landscape frame', width: 120, height: 80, productWidth: 24, productHeight: 8, square: false, output: [30, 20], scale: 1 },
    { name: 'square request for a tall product', width: 80, height: 120, productWidth: 20, productHeight: 100, square: true, output: [80, 80], scale: 0.64 },
    { name: 'square request for a wide product', width: 120, height: 80, productWidth: 100, productHeight: 20, square: true, output: [80, 80], scale: 0.64 },
    { name: 'square frame reduced to avoid upscaling', width: 120, height: 80, productWidth: 20, productHeight: 40, square: true, output: [50, 50], scale: 1 },
  ])('fits the limiting axis: $name', ({ width, height, productWidth, productHeight, square, output, scale }) => {
    const intent = readAskSetRequest(square ? 'square, same size, white backgrounds' : 'centered, same margins, white backgrounds', options)!.backgroundFill!;
    const { rgba, alpha } = scene(width, height, productWidth, productHeight);
    const framed = frameSubjectOnBackground({ width, height, rgba, subjectAlpha: alpha,
      ...askSetFrameLayout(width, height, intent, alpha), shadow: 'none' });
    expect([framed.width, framed.height]).toEqual(output);
    const box = framed.transform.placedBox;
    expect(framed.transform.scale).toBeCloseTo(scale);
    expect(framed.transform.scale).toBeLessThanOrEqual(1);
    expect(Math.max((box.right - box.left) / framed.width, (box.bottom - box.top) / framed.height)).toBeCloseTo(0.8);
    expect((box.left + box.right) / 2).toBeCloseTo(framed.width / 2);
    expect((box.top + box.bottom) / 2).toBeCloseTo(framed.height / 2);
    if (!square) expect(framed.width / framed.height).toBeCloseTo(width / height);
    expect([...framed.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(framed.sourceBbox).toEqual({ x: 10, y: 12, width: productWidth, height: productHeight });
  });

  it('rounds a reduced frame down so fractional dimensions cannot upscale the source', () => {
    const { alpha } = scene(83, 127, 21, 37);
    const centered = readAskSetRequest('centered', options)!.backgroundFill!;
    const layout = askSetFrameLayout(83, 127, centered, alpha);
    const scale = layout.targetFill * Math.min(layout.targetSize.width / 21, layout.targetSize.height / 37);
    expect(scale).toBeLessThanOrEqual(1);
    expect(scale).toBeGreaterThan(0.97);
    expect(layout.targetSize).toEqual({ width: 30, height: 46 });
    expect(Math.abs(layout.targetSize.width / layout.targetSize.height - 83 / 127)).toBeLessThan(1 / layout.targetSize.height);
  });

  it('uses the same requested fill across mixed product shapes without needless shrinking', () => {
    const intent = readAskSetRequest('same margins, product fills 70% of the frame', options)!.backgroundFill!;
    for (const [width, height, productWidth, productHeight] of [[80, 120, 20, 70], [120, 80, 70, 20], [120, 80, 35, 10]] as const) {
      const { rgba, alpha } = scene(width, height, productWidth, productHeight);
      const framed = frameSubjectOnBackground({ width, height, rgba, subjectAlpha: alpha,
        ...askSetFrameLayout(width, height, intent, alpha), shadow: 'none' });
      const box = framed.transform.placedBox;
      expect(Math.max((box.right - box.left) / framed.width, (box.bottom - box.top) / framed.height)).toBeCloseTo(0.7);
      expect(framed.transform.scale).toBeGreaterThan(0.98);
      expect(framed.transform.scale).toBeLessThanOrEqual(1);
    }
  });

  it('renders the square preview on its actual output grid, with adjustments after framing', async () => {
    const { rgba, alpha } = scene(120, 80);
    const before = rgba.slice();
    const rendered = await renderSetTilePreviewInWorker({ width: 120, height: 80, rgba,
      cutoutAlpha: alpha, cutoutWidth: 120, cutoutHeight: 80, hasFace: false,
      matteConfidence: 'high', sourceBorderContact: 0, backgroundFill: fill,
      operations: [{ kind: 'exposure', exposureMilliEv: 100 }], previewMaxEdge: 120 });
    expect([rendered.previewWidth, rendered.previewHeight]).toEqual([50, 50]);
    const decoded = await decodeRgba8Png(rendered.afterPng);
    expect([decoded.width, decoded.height]).toEqual([50, 50]);
    expect([...decoded.data.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    const at = (25 * 50 + 25) * 4;
    expect(decoded.data[at]).toBeGreaterThan(100);
    expect(rgba).toEqual(before);
  });

  it('uses the original plain colour, and refuses unrecognized backgrounds and incomplete products', () => {
    const original = readAskSetRequest('centered', options)!.backgroundFill!;
    const { rgba } = scene(120, 80);
    expect(askSetBackgroundRgb(original, 120, 80, rgba, null)).toEqual([225, 225, 225]);
    for (let x = 0; x < 120; x += 1) rgba.set([x % 2 ? 0 : 255, 30, 30, 255], x * 4);
    expect(() => askSetBackgroundRgb(original, 120, 80, rgba, null)).toThrow(SET_FRAMING_COPY.plainBackgroundRequired);
    expect(() => askSetCanFrame(fill, false, 0.2)).toThrow(SET_FRAMING_COPY.incompleteSubject);
    expect(() => askSetCanFrame(fill, true, 0)).toThrow(SET_FRAMING_COPY.incompleteSubject);
  });
});

it('leaves an uncertain product in place for a check instead of guessing a frame', async () => {
  const { rgba, alpha } = scene(120, 80);
  const rendered = await renderSetTilePreviewInWorker({ width: 120, height: 80, rgba,
    cutoutAlpha: alpha, cutoutWidth: 120, cutoutHeight: 80, hasFace: false,
    matteConfidence: 'low', sourceBorderContact: 0, backgroundFill: fill, operations: [], previewMaxEdge: 120 });
  expect(rendered.framingIssue).toBe(SET_FRAMING_COPY.incompleteSubject);
  expect([rendered.previewWidth, rendered.previewHeight]).toEqual([120, 80]);
  expect((await decodeRgba8Png(rendered.afterPng)).data).toEqual(rgba);
});
