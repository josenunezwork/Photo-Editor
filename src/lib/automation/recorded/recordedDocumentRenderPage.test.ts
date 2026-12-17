import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import { renderRecordedDocumentStepsV1 } from './recordedDocumentRender';
import { runRecordedProjectBatchV1, type RecordedProjectRunRowV1 } from './recordedProjectRun';
import type { RecordedRoleSampleV1 } from './recordedRoleAtlas';

const grey = (w: number, h: number) => ({ width: w, height: h, data: new Uint8Array(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : 200)) });
const recipe = (steps: AutomationRecipe['steps']): AutomationRecipe => ({ id: 'r', name: 'r', description: 'r', loop: 'product-cleanup', tags: [], steps });
const text = (content: string, x: number, y: number, fontSize = 8) => ({ type: 'add-text-layer' as const, text: { content, fontSize, position: { x, y } } });

/** A fake 2D context: every glyph is a `size * 0.6` wide, `size` tall box; fillText fills it solid. */
function fakeCanvasDocument(opts: { context?: 'ok' | 'null' | 'no-metrics'; fontsCheck?: () => boolean } = {}) {
  const made: { width: number; height: number }[] = [];
  const createElement = () => {
    const canvas = { width: 0, height: 0, getContext: (): unknown => null };
    made.push(canvas);
    if (opts.context === 'null') return canvas;
    let buffer: Uint8ClampedArray | null = null;
    const ctx = {
      font: '', fillStyle: '', textAlign: 'left', textBaseline: 'alphabetic',
      size() { return Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10); },
      clearRect() { buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4); },
      save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {},
      measureText(value: string) {
        const s = this.size();
        if (opts.context === 'no-metrics') return { width: value.length * s * 0.6 };
        const top = this.textBaseline === 'top';
        return { width: value.length * s * 0.6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: value.length * s * 0.6,
          actualBoundingBoxAscent: top ? 0 : s * 0.8, actualBoundingBoxDescent: top ? s : s * 0.2,
          fontBoundingBoxAscent: s * 0.8, fontBoundingBoxDescent: s * 0.2 };
      },
      fillText(value: string, x: number, y: number) {
        const s = this.size();
        const y0 = this.textBaseline === 'top' ? y : y - s * 0.8;
        buffer ??= new Uint8ClampedArray(canvas.width * canvas.height * 4);
        for (let py = Math.max(0, Math.floor(y0)); py < Math.min(canvas.height, y0 + s); py += 1)
          for (let px = Math.max(0, Math.floor(x)); px < Math.min(canvas.width, x + value.length * s * 0.6); px += 1)
            buffer.set([255, 255, 255, 255], (py * canvas.width + px) * 4);
      },
      getImageData() { return { data: buffer ?? new Uint8ClampedArray(canvas.width * canvas.height * 4) }; },
    };
    canvas.getContext = () => ctx;
    return canvas;
  };
  return { made, document: { fonts: { check: opts.fontsCheck ?? (() => true) }, createElement } };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('recorded document render: the page painter (text.ts) behind a fake canvas', () => {
  it('real painter draws text that fits and leaves the source alone', async () => {
    vi.stubGlobal('document', fakeCanvasDocument().document);
    const source = grey(80, 40);
    const before = Uint8Array.from(source.data);
    const result = await renderRecordedDocumentStepsV1(source, recipe([text('AB', 4, 4)]), ['t']);
    expect(result.status).toBe('rendered');
    if (result.status !== 'rendered') return;
    expect(Array.from(source.data)).toEqual(Array.from(before));
    expect(Array.from(result.raster.data)).not.toEqual(Array.from(before));
  });

  it('real painter holds text whose ink leaves the photo', async () => {
    vi.stubGlobal('document', fakeCanvasDocument().document);
    expect(await renderRecordedDocumentStepsV1(grey(40, 40), recipe([text('ABCDEFGHIJKL', 4, 4, 12)]), ['t'])).toEqual({ status: 'held', stepId: 't', reason: 'text-does-not-fit' });
    expect(await renderRecordedDocumentStepsV1(grey(40, 40), recipe([text('A', 4, 36, 12)]), ['t'])).toEqual({ status: 'held', stepId: 't', reason: 'text-does-not-fit' });
  });

  it('real painter holds when the font check says not ready', async () => {
    vi.stubGlobal('document', fakeCanvasDocument({ fontsCheck: () => false }).document);
    expect(await renderRecordedDocumentStepsV1(grey(40, 40), recipe([text('A', 4, 4)]), ['t'])).toEqual({ status: 'held', stepId: 't', reason: 'font-missing', font: '"Inter"' });
  });

  it('no 2D context (canvas memory refused): must hold, not hand back the photo without its text', async () => {
    vi.stubGlobal('document', fakeCanvasDocument({ context: 'null' }).document);
    const source = grey(40, 40);
    const result = await renderRecordedDocumentStepsV1(source, recipe([text('A', 4, 4)]), ['t']);
    expect(result.status).toBe('held');
  });

  it('ink metrics unavailable: text that runs off the photo must hold, not ship clipped', async () => {
    vi.stubGlobal('document', fakeCanvasDocument({ context: 'no-metrics' }).document);
    const result = await renderRecordedDocumentStepsV1(grey(40, 40), recipe([text('ABCDEFGHIJKL', 4, 4, 12)]), ['t']);
    expect(result.status).toBe('held');
  });

  it('project run with no 2D context: the row must be held, not delivered equal to its source', async () => {
    vi.stubGlobal('document', fakeCanvasDocument({ context: 'null' }).document);
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
      data.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
    }
    const photo: RecordedRoleSampleV1 = { width: size, height: size, data };
    const caption: RecordedStepV1 = {
      id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
      binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
    };
    const auto: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [caption] };
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(auto, ['a'], async () => photo, (row) => { rows.push(row); });
    const sourceDigest = await recordedPixelDigestV1(size, size, Uint8Array.from(data));
    expect(rows[0]!.output?.outputDigest).not.toBe(sourceDigest);
    expect(rows[0]!.holds.length).toBeGreaterThan(0);
  });
});
