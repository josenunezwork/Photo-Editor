import { afterEach, describe, expect, it, vi } from 'vitest';

import { FALLBACK_FONT_CATALOG } from '@/lib/shell/fontCatalog';
import { createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { parseTextContent } from './gimpshop';
import { exportPhotoshopPointText } from './photoshopTextExport';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubPointTextMetricsCanvas() {
  const ctx = {
    font: '',
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'top' as CanvasTextBaseline,
    measureText(value: string) {
      const fontSize = Number(/([0-9.]+)px/.exec(this.font)?.[1] ?? 24);
      const width = value.length * (fontSize * 0.5);
      const ascent = this.textBaseline === 'alphabetic' ? fontSize * 0.8 : 0;
      const descent = this.textBaseline === 'alphabetic' ? fontSize * 0.2 : fontSize;
      return {
        width,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: width,
        actualBoundingBoxAscent: ascent,
        actualBoundingBoxDescent: descent,
      };
    },
  };
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ctx }),
  });
}

function makePlainPointTextLayer(fontFamily: string, overrides?: Partial<NonNullable<Layer['text']>>): Layer {
  const layer = createRasterLayer({ id: 'pt', name: 'Point Text', width: 400, height: 120, offset: { x: 0, y: 0 } });
  layer.text = {
    ...createTextContent(400, 120),
    align: 'left',
    bold: false,
    color: '#112233',
    content: 'Hello',
    fontFamily,
    fontSize: 24,
    fontWeight: 400,
    italic: false,
    letterSpacing: 0,
    lineHeight: 1.2,
    overflow: 'visible',
    x: 20,
    y: 20,
    ...overrides,
  };
  return layer;
}

describe('text export and import defects', () => {
  // Defect: src/lib/project/photoshopTextExport.ts:24-28 (pointTextFont)
  // FONT_FACES declares support for Arial, Times New Roman, and Courier New, but pointTextFont's
  // regex rejects any CSS stack with a named secondary fallback. Every built-in Font Browser choice
  // in FALLBACK_FONT_CATALOG ('Arial, Helvetica, sans-serif', '"Times New Roman", Times, serif',
  // '"Courier New", Courier, monospace') therefore returns null and is silently rasterized on PSD export.
  it('exportPhotoshopPointText exports editable PSD text for built-in Font Browser stacks of Arial, Times New Roman, and Courier New', () => {
    stubPointTextMetricsCanvas();
    const expectedFaces: Record<string, string> = {
      'fallback:arial': 'ArialMT',
      'fallback:times': 'TimesNewRomanPSMT',
      'fallback:courier-new': 'CourierNewPSMT',
    };

    for (const [id, expectedFace] of Object.entries(expectedFaces)) {
      const entry = FALLBACK_FONT_CATALOG.find((item) => item.id === id);
      expect(entry).toBeDefined();
      const exported = exportPhotoshopPointText(makePlainPointTextLayer(entry!.value));
      expect(exported).not.toBeNull();
      expect(exported?.style?.font?.name).toBe(expectedFace);
    }

    // Stacks whose primary family is unsupported must still stay raster even when a fallback is supported.
    for (const id of ['fallback:helvetica-neue', 'fallback:georgia', 'fallback:trebuchet']) {
      const entry = FALLBACK_FONT_CATALOG.find((item) => item.id === id);
      expect(entry).toBeDefined();
      expect(exportPhotoshopPointText(makePlainPointTextLayer(entry!.value))).toBeNull();
    }
  });

  // Defect: src/lib/project/gimpshop.ts:1268-1279 (parseTextContent)
  // parseTextContent checks finiteness/bounds for boxWidth, boxHeight, fontWeight, and fontStretch,
  // but accepts fontSize: 0 / -20 / NaN, lineHeight: 0 / -2, letterSpacing: NaN, and x / y: NaN.
  it('parseTextContent rejects or defaults zero, negative, and non-finite fontSize, lineHeight, letterSpacing, x, and y', () => {
    const parsed = parseTextContent({
      content: 'Corrupted',
      fontSize: 0,
      lineHeight: -1,
      letterSpacing: Number.NaN,
      x: Number.NaN,
      y: Number.POSITIVE_INFINITY,
    });

    expect(parsed).toBeDefined();
    expect(parsed!.fontSize).toBeGreaterThan(0);
    expect(parsed!.lineHeight).toBeGreaterThan(0);
    expect(Number.isFinite(parsed!.letterSpacing)).toBe(true);
    expect(Number.isFinite(parsed!.x)).toBe(true);
    expect(Number.isFinite(parsed!.y)).toBe(true);

    // Negative and non-finite fontSize/lineHeight fall back to defaults; valid negative tracking/coordinates survive.
    const edge = parseTextContent({
      content: 'Edge',
      fontSize: -20,
      lineHeight: Number.POSITIVE_INFINITY,
      letterSpacing: -1.5,
      x: -40,
      y: -12,
    });
    expect(edge).toMatchObject({
      fontSize: 48,
      lineHeight: 1.25,
      letterSpacing: -1.5,
      x: -40,
      y: -12,
    });
    expect(parseTextContent({ content: 'NaNSize', fontSize: Number.NaN, lineHeight: 0 })).toMatchObject({
      fontSize: 48,
      lineHeight: 1.25,
    });
  });
});

describe('PSD point text export behaviours', () => {
  it('exports editable PSD point text for bare supported faces and falls back to raster for multiline, boxed, rotated, tracked, rich, or missing fonts', () => {
    stubPointTextMetricsCanvas();

    const regular = exportPhotoshopPointText(makePlainPointTextLayer('Arial'));
    expect(regular?.style?.font?.name).toBe('ArialMT');
    expect(regular?.text).toBe('Hello');

    const boldItalic = exportPhotoshopPointText(makePlainPointTextLayer('"Times New Roman", serif', { bold: true, fontWeight: 700, italic: true }));
    expect(boldItalic?.style?.font?.name).toBe('TimesNewRomanPS-BoldItalicMT');

    // Unsupported subsets must fall back to null so PSD export stays raster-only.
    expect(exportPhotoshopPointText(makePlainPointTextLayer('Arial', { content: 'Line 1\nLine 2' }))).toBeNull();
    expect(exportPhotoshopPointText(makePlainPointTextLayer('Arial', { boxWidth: 100 }))).toBeNull();
    expect(exportPhotoshopPointText(makePlainPointTextLayer('Arial', { letterSpacing: 2 }))).toBeNull();
    expect(exportPhotoshopPointText(makePlainPointTextLayer('Arial', { runs: [{ start: 0, end: 2, style: { color: '#ff0000' } }] }))).toBeNull();
    expect(exportPhotoshopPointText(makePlainPointTextLayer('"Uninstalled Brand Font", sans-serif'))).toBeNull();
    expect(exportPhotoshopPointText({ ...makePlainPointTextLayer('Arial'), rotation: 0.25 })).toBeNull();
  });
});
