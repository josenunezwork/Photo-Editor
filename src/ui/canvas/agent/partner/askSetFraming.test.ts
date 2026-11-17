import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { renderSetTilePreviewInWorker } from './askSetWorkerOps';
import { askSetBackgroundRgb, askSetCanFrame, askSetFrameSize, askSetTargetFill } from './askSetFraming';

const options = { hasOpenDocument: false, availableSetCount: 10 };
const fill = readAskSetRequest('centered, square, white backgrounds', options)!.backgroundFill!;

function scene(width: number, height: number) {
  const rgba = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const subject = x >= 10 && x < 30 && y >= 12 && y < 52;
    rgba.set(subject ? [100, 40, 30, 255] : [225, 225, 225, 255], (y * width + x) * 4);
    alpha[y * width + x] = subject ? 255 : 0;
  }
  return { rgba, alpha };
}

describe('catalogue framing', () => {
  it.each([[120, 80], [80, 120]])('centers an off-axis product at 80%% of the shorter side on %ix%i', (width, height) => {
    const { rgba, alpha } = scene(width, height);
    const framed = frameSubjectOnBackground({ width, height, rgba, subjectAlpha: alpha,
      targetSize: askSetFrameSize(width, height, fill), targetFill: askSetTargetFill(fill, width, height, alpha), shadow: 'none' });
    expect(framed.width).toBe(80);
    expect(framed.height).toBe(80);
    expect(framed.transform.placedBox).toEqual({ left: 24, right: 56, top: 8, bottom: 72 });
    expect([...framed.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(framed.sourceBbox).toEqual({ x: 10, y: 12, width: 20, height: 40 });
  });

  it('keeps the same product ratio on portrait and landscape frames without requesting square', () => {
    const originalShape = { ...fill, frameShape: undefined };
    for (const [width, height] of [[120, 80], [80, 120]]) {
      const { rgba, alpha } = scene(width!, height!);
      const framed = frameSubjectOnBackground({ width: width!, height: height!, rgba, subjectAlpha: alpha,
        targetSize: askSetFrameSize(width!, height!, originalShape), targetFill: askSetTargetFill(originalShape, width!, height!, alpha), shadow: 'none' });
      const box = framed.transform.placedBox;
      expect(box.bottom - box.top).toBeCloseTo(64);
      expect((box.left + box.right) / 2).toBe(width! / 2);
      expect((box.top + box.bottom) / 2).toBe(height! / 2);
    }
  });

  it('renders the square preview on its actual output grid, with adjustments after framing', async () => {
    const { rgba, alpha } = scene(120, 80);
    const before = rgba.slice();
    const rendered = await renderSetTilePreviewInWorker({ width: 120, height: 80, rgba,
      cutoutAlpha: alpha, cutoutWidth: 120, cutoutHeight: 80, hasFace: false,
      matteConfidence: 'high', sourceBorderContact: 0, backgroundFill: fill,
      operations: [{ kind: 'exposure', exposureMilliEv: 100 }], previewMaxEdge: 120 });
    expect([rendered.previewWidth, rendered.previewHeight]).toEqual([80, 80]);
    const decoded = await decodeRgba8Png(rendered.afterPng);
    expect([decoded.width, decoded.height]).toEqual([80, 80]);
    expect([...decoded.data.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    const at = (40 * 80 + 40) * 4;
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
