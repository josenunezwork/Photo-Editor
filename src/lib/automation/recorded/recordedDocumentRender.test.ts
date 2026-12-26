import { describe, expect, it } from 'vitest';

import { createTextContent, type TextContent } from '@/model/Layer';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { recordedFontFamiliesV1, recordedQuoteFontFamilyV1 } from './recordedAutomationCopy';
import {
  recordedDocumentStepRendersV1,
  recordedRenderHoldKeyV1,
  renderRecordedDocumentStepsV1,
  type RecordedTextPainterV1,
} from './recordedDocumentRender';

/** Synthetic painter: a solid box of `fontSize` per glyph; family "Missing" is not loaded. */
export function boxPainter(calls: { paint: number } = { paint: 0 }): RecordedTextPainterV1 {
  const bounds = (text: TextContent) => ({ left: text.x, top: text.y, right: text.x + text.content.length * text.fontSize, bottom: text.y + text.fontSize });
  return {
    fontReady: (text) => text.fontFamily !== 'Missing',
    inkBounds: bounds,
    paint: (text, width, height) => {
      calls.paint += 1;
      const out = new Uint8Array(width * height * 4);
      const b = bounds(text);
      for (let y = Math.max(0, b.top); y < Math.min(height, b.bottom); y += 1) for (let x = Math.max(0, b.left); x < Math.min(width, b.right); x += 1) out.set([255, 0, 0, 128], (y * width + x) * 4);
      return out;
    },
  };
}

const grey = (w: number, h: number) => ({ width: w, height: h, data: new Uint8Array(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : 200)) });
const recipe = (steps: AutomationRecipe['steps']): AutomationRecipe => ({ id: 'r', name: 'r', description: 'r', loop: 'product-cleanup', tags: [], steps });
const text = (content: string, x: number, y: number) => ({ type: 'add-text-layer' as const, text: { content, fontSize: 8, position: { x, y } } });

describe('renderRecordedDocumentStepsV1 (rec-textrun)', () => {
  it('draws text onto a copy and flattens it; the input raster never changes', async () => {
    const source = grey(40, 20);
    const before = Uint8Array.from(source.data);
    const result = await renderRecordedDocumentStepsV1(source, recipe([text('AB', 2, 2), text('C', 30, 10)]), ['a', 'b'], { painter: boxPainter() });
    expect(result.status).toBe('rendered');
    if (result.status !== 'rendered') return;
    expect(Array.from(source.data)).toEqual(Array.from(before));
    expect(Array.from(result.raster.data.slice((3 * 40 + 3) * 4, (3 * 40 + 3) * 4 + 4))).toEqual([228, 100, 100, 255]);
    expect(Array.from(result.raster.data.slice(0, 4))).toEqual([200, 200, 200, 255]);
    expect(Array.from(result.raster.data.slice((12 * 40 + 32) * 4, (12 * 40 + 32) * 4 + 4))).toEqual([228, 100, 100, 255]);
  });

  it('holds text whose ink leaves the photo, a missing font, and kinds it cannot render', async () => {
    const painter = boxPainter();
    expect(await renderRecordedDocumentStepsV1(grey(20, 20), recipe([text('ABCDE', 2, 2)]), ['t'], { painter })).toEqual({ status: 'held', stepId: 't', reason: 'text-does-not-fit' });
    const missing = { ...painter, fontReady: () => false };
    expect(await renderRecordedDocumentStepsV1(grey(20, 20), recipe([text('A', 2, 2)]), ['t'], { painter: missing })).toEqual({ status: 'held', stepId: 't', reason: 'font-missing', font: recordedQuoteFontFamilyV1(recordedFontFamiliesV1(createTextContent(20, 20).fontFamily)[0]!) });
    expect(await renderRecordedDocumentStepsV1(grey(20, 20), recipe([{ type: 'isolate-subject' }]), ['i'], { painter })).toEqual({ status: 'held', stepId: 'i', reason: 'needs-the-app' });
    expect(recordedDocumentStepRendersV1(text('A', 2, 2))).toBe(true);
    expect(recordedDocumentStepRendersV1({ type: 'apply-look-preset', presetId: 'film-fade' })).toBe(true);
    expect(recordedDocumentStepRendersV1({ type: 'resize-canvas', width: 10, height: 10 })).toBe(true);
    expect(recordedDocumentStepRendersV1({ type: 'isolate-subject' })).toBe(false);
    expect(recordedRenderHoldKeyV1('text-does-not-fit')).toBe('text-does-not-fit');
    expect(recordedRenderHoldKeyV1('font-missing')).toBe('font-missing');
    expect(recordedRenderHoldKeyV1('step-failed')).toBe('needs-the-app');
  });

  it('lays text out at the size of the photo and shrinks that for a small copy', async () => {
    const painter = boxPainter(), seen: unknown[] = [];
    const watched: RecordedTextPainterV1 = { ...painter, paint: (t, w, h, scale) => {
      seen.push([t.fontSize, t.x, w, h, scale]);
      return painter.paint({ ...t, fontSize: 2, x: 2, y: 2 }, w, h);
    } };
    const drawn = await renderRecordedDocumentStepsV1(grey(20, 10), recipe([text('A', 8, 8)]), ['t'], { painter: watched, photoSize: { width: 80, height: 40 } });
    expect([drawn.status, seen]).toEqual(['rendered', [[8, 8, 20, 10, { x: 0.25, y: 0.25 }]]]);
  });

  it('sets a canvas size in its turn, clear around the photo, also on a small copy and with no painter', async () => {
    const sized = await renderRecordedDocumentStepsV1(grey(20, 10), recipe([{ type: 'resize-canvas', width: 80, height: 80, anchor: 'bottom' }]), ['r'], { photoSize: { width: 40, height: 20 } });
    if (sized.status !== 'rendered') throw new Error(sized.reason);
    const { width, height, data } = sized.raster;
    const inPhoto = Array.from({ length: width * height }, (_, at) => (at % width >= 10 && at % width < 30 && at >= 30 * width ? 255 : 0));
    expect([width, height, inPhoto]).toEqual([40, 40, Array.from({ length: width * height }, (_, at) => data[at * 4 + 3])]);
  });

  it('holds with no painter available (no DOM) instead of guessing', async () => {
    expect(await renderRecordedDocumentStepsV1(grey(20, 20), recipe([text('A', 2, 2)]), ['t'])).toEqual({ status: 'held', stepId: 't', reason: 'step-failed' });
  });

  it('stops when aborted and returns nothing', async () => {
    const controller = new AbortController();
    const painter = boxPainter();
    const aborting = { ...painter, paint: (t: TextContent, w: number, h: number) => { controller.abort(); return painter.paint(t, w, h); } };
    await expect(renderRecordedDocumentStepsV1(grey(20, 20), recipe([text('A', 2, 2), text('B', 2, 2)]), ['a', 'b'], { painter: aborting, signal: controller.signal })).rejects.toThrow();
  });
});
