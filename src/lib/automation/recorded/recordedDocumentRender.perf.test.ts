import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { measureTextInkBounds, renderTextToPixels } from '@/lib/text/text';
import { renderRecordedDocumentStepsV1, type RecordedTextPainterV1 } from './recordedDocumentRender';

afterEach(() => { vi.unstubAllGlobals(); });

/** A fake 2D context: glyphs are `size * 0.6` wide, `size` tall boxes, solid core with a half-alpha one pixel fringe. */
function fakeDocument() {
  const allocations: number[] = [];
  let readPixels = 0;
  const createElement = () => {
    let w = 0, h = 0;
    let buffer = null as Uint8ClampedArray | null;
    const note = () => { if (w > 0 && h > 0) allocations.push(w * h); };
    const canvas = {
      get width() { return w; }, set width(v: number) { w = v; note(); },
      get height() { return h; }, set height(v: number) { h = v; note(); },
      getContext: () => ctx,
    };
    const ctx = {
      font: '', fillStyle: '', textAlign: 'left', textBaseline: 'alphabetic',
      size() { return Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10); },
      clearRect() { buffer = new Uint8ClampedArray(w * h * 4); },
      save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {},
      measureText(value: string) {
        const s = this.size();
        const top = this.textBaseline === 'top';
        return { width: value.length * s * 0.6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: value.length * s * 0.6,
          actualBoundingBoxAscent: top ? 0 : s * 0.8, actualBoundingBoxDescent: top ? s : s * 0.2,
          fontBoundingBoxAscent: s * 0.8, fontBoundingBoxDescent: s * 0.2 };
      },
      fillText(value: string, x: number, y: number) {
        const s = this.size();
        const y0 = this.textBaseline === 'top' ? y : y - s * 0.8;
        const x1 = x + value.length * s * 0.6;
        buffer ??= new Uint8ClampedArray(w * h * 4);
        for (let py = Math.max(0, Math.floor(y0)); py < Math.min(h, Math.ceil(y0 + s)); py += 1) {
          for (let px = Math.max(0, Math.floor(x)); px < Math.min(w, Math.ceil(x1)); px += 1) {
            const edge = px < x || px + 1 > x1 || py < y0 || py + 1 > y0 + s;
            buffer.set([255, 40, 90, edge ? 128 : 255], (py * w + px) * 4);
          }
        }
      },
      getImageData(_x: number, _y: number, gw: number, gh: number) { readPixels += gw * gh; return { data: buffer ?? new Uint8ClampedArray(gw * gh * 4) }; },
    };
    return canvas;
  };
  return { allocations, reads: () => readPixels, document: { fonts: { check: () => true }, createElement } };
}

const recipe = (steps: AutomationRecipe['steps']): AutomationRecipe => ({ id: 'r', name: 'r', description: 'r', loop: 'product-cleanup', tags: [], steps });
const label = (content: string, fontSize: number, x: number, y: number) => ({ type: 'add-text-layer' as const, text: { content, fontSize, position: { x, y } } });
const photo = (w: number, h: number) => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = (i * 7) & 255; data[i + 1] = (i * 13) & 255; data[i + 2] = (i * 31) & 255; data[i + 3] = i % 12 === 0 ? 90 : 255; }
  return { width: w, height: h, data };
};
/** The pre-change behaviour: a full-frame canvas, a copy, a full-frame flatten. */
const fullFramePainter: RecordedTextPainterV1 = {
  fontReady: () => true,
  inkBounds: (text) => measureTextInkBounds(text),
  paint: (text, width, height) => renderTextToPixels(text, width, height),
};

describe('recorded document render: text paints only its ink box', () => {
  it('small labels on a large frame allocate and read back only the ink box', async () => {
    const fake = fakeDocument();
    vi.stubGlobal('document', fake.document);
    const W = 2000, H = 2000;
    const source = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(200) };
    const result = await renderRecordedDocumentStepsV1(source, recipe([label('SALE', 16, 40, 40), label('$19.99', 16, 40, 80), label('NEW', 16, 40, 120)]), ['a', 'b', 'c']);
    expect(result.status).toBe('rendered');
    expect(fake.allocations.length).toBeGreaterThan(0);
    expect(Math.max(...fake.allocations)).toBeLessThan(100_000);
    expect(fake.reads()).toBeLessThan(300_000);
  });

  const cases: [string, ReturnType<typeof label>[]][] = [
    ['top-left corner', [label('AB', 8, 1, 1)]],
    ['bottom edge', [label('Sale', 12, 3, 80 - 13)]],
    ['right edge', [label('Hi', 20, 200 - 25, 50)]],
    ['bottom-right corner', [label('OK', 10, 200 - 13, 120 - 11)]],
    ['middle, three sizes, overlapping steps', [label('NEW', 40, 30, 30), label('Sale $9', 16, 40, 45), label('x', 6, 120, 100)]],
  ];
  for (const [name, steps] of cases) {
    it(`identical bytes to the full-frame path: ${name}`, async () => {
      vi.stubGlobal('document', fakeDocument().document);
      const source = photo(200, 120);
      const before = Array.from(source.data);
      const full = await renderRecordedDocumentStepsV1(source, recipe(steps), steps.map((_, i) => `s${i}`), { painter: fullFramePainter });
      const region = await renderRecordedDocumentStepsV1(source, recipe(steps), steps.map((_, i) => `s${i}`));
      expect(full.status).toBe('rendered');
      expect(region.status).toBe('rendered');
      if (full.status !== 'rendered' || region.status !== 'rendered') return;
      expect(Buffer.from(region.raster.data).equals(Buffer.from(full.raster.data))).toBe(true);
      expect(Buffer.from(full.raster.data).equals(Buffer.from(before))).toBe(false);
      expect(Array.from(source.data)).toEqual(before);
    });
  }

  it('Try on scale (photoSize) is identical too', async () => {
    vi.stubGlobal('document', fakeDocument().document);
    const source = photo(100, 60);
    const steps = [label('Sale', 16, 40, 40)];
    const options = { photoSize: { width: 200, height: 120 } };
    const full = await renderRecordedDocumentStepsV1(source, recipe(steps), ['s'], { ...options, painter: fullFramePainter });
    const region = await renderRecordedDocumentStepsV1(source, recipe(steps), ['s'], options);
    expect(full.status).toBe('rendered');
    expect(region.status === 'rendered' && full.status === 'rendered' && Buffer.from(region.raster.data).equals(Buffer.from(full.raster.data))).toBe(true);
  });
});
