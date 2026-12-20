import { afterEach, describe, expect, it, vi } from 'vitest';

import { recordedFontMissingSentenceV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import { renderRecordedDocumentStepsV1, type RecordedTextPainterV1 } from '@/lib/automation/recorded/recordedDocumentRender';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import {
  buildFontCatalog,
  FALLBACK_FONT_CATALOG,
  localFontCssFamily,
  primaryFontFamily,
} from '@/lib/shell/fontCatalog';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { createGimpshopArchive, parseGimpshopProject, parseTextContent } from './gimpshop';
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

describe('text export, import, and missing-font defects', () => {
  // Defect: src/lib/project/photoshopTextExport.ts:24-28 (pointTextFont)
  // FONT_FACES declares support for Arial, Times New Roman, and Courier New, but pointTextFont's
  // regex rejects any CSS stack with a named secondary fallback. Every built-in Font Browser choice
  // in FALLBACK_FONT_CATALOG ('Arial, Helvetica, sans-serif', '"Times New Roman", Times, serif',
  // '"Courier New", Courier, monospace') therefore returns null and is silently rasterized on PSD export.
  it.fails('exportPhotoshopPointText exports editable PSD text for built-in Font Browser stacks of Arial, Times New Roman, and Courier New', () => {
    stubPointTextMetricsCanvas();
    const builtInIds = ['fallback:arial', 'fallback:times', 'fallback:courier-new'];

    for (const id of builtInIds) {
      const entry = FALLBACK_FONT_CATALOG.find((item) => item.id === id);
      expect(entry).toBeDefined();
      const exported = exportPhotoshopPointText(makePlainPointTextLayer(entry!.value));
      expect(exported).not.toBeNull();
    }
  });

  // Defect: src/lib/project/gimpshop.ts:1268-1279 (parseTextContent)
  // parseTextContent checks finiteness/bounds for boxWidth, boxHeight, fontWeight, and fontStretch,
  // but accepts fontSize: 0 / -20 / NaN, lineHeight: 0 / -2, letterSpacing: NaN, and x / y: NaN.
  it.fails('parseTextContent rejects or defaults zero, negative, and non-finite fontSize, lineHeight, letterSpacing, x, and y', () => {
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
  });

  // Defect: src/lib/automation/recorded/recordedAutomationCopy.ts:118, 140-146 (recordedFontFamiliesV1)
  // localFontCssFamily escapes '<' as CSS hex '\3c ', which primaryFontFamily decodes back to '<'.
  // recordedFontFamiliesV1 does not decode CSS hex escapes and instead strips the backslash, turning
  // '"Acme \\3c Bold>", sans-serif' into 'Acme 3c Bold>' in missing-font hold messages.
  it.fails('recordedFontMissingSentenceV1 decodes CSS hex escapes produced by localFontCssFamily consistently with primaryFontFamily', () => {
    const cssStack = localFontCssFamily('Acme <Bold>');
    expect(primaryFontFamily(cssStack)).toBe('Acme <Bold>');

    const message = recordedFontMissingSentenceV1(cssStack);
    expect(message).toBe('Font "Acme <Bold>" isn\'t available on this device');
  });
});

describe('text export, project round-trip, and missing-font behaviours', () => {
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

  it('round-trips missing fonts, rich runs, DT6a paragraph typography, and odd layer names through .gimpshop save/load', async () => {
    const missingFont = '"Missing Brand Font", sans-serif';
    const rich = createRasterLayer({ id: 'rich-1', name: 'Hero <2026> & "Quotes"', width: 64, height: 32 });
    rich.text = {
      ...createTextContent(64, 32),
      content: 'Sale\nNow',
      fontFamily: missingFont,
      runs: [{ start: 0, end: 4, style: { color: '#ff304f', underline: true } }],
      paragraphs: [{ index: 1, style: { align: 'right', spaceBefore: 12 } }],
    };
    const rasterized = createRasterLayer({ id: 'rast-1', name: 'Former Text', width: 64, height: 32 });
    const document = createDocument({
      name: 'RoundTrip',
      width: 64,
      height: 32,
      layers: [rasterized, rich],
      activeLayerId: rich.id,
    });
    const blank = new Uint8Array(64 * 32 * 4);
    const bytes = await createGimpshopArchive({
      document,
      viewport: { panX: 0, panY: 0, zoom: 1 },
      readLayerPixels: () => ({ width: 64, height: 32, data: blank }),
      readMaskPixels: () => null,
      encodePixels: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    });
    const loaded = await parseGimpshopProject(new File([bytes.slice()], 'roundtrip.gimpshop'));

    expect(loaded.document.layers).toHaveLength(2);
    const loadedRich = loaded.document.layers.find((entry) => entry.id === 'rich-1')!;
    expect(loadedRich.name).toBe('Hero <2026> & "Quotes"');
    expect(loadedRich.text?.fontFamily).toBe(missingFont);
    expect(loadedRich.text?.runs).toEqual(rich.text.runs);
    expect(loadedRich.text?.paragraphs).toEqual(rich.text.paragraphs);
    expect(loaded.document.layers.find((entry) => entry.id === 'rast-1')?.text).toBeUndefined();
  });

  it('surfaces a missing document font in the current group as unavailable locally even after local fonts load', () => {
    const missingStack = '"Brand Display Pro", sans-serif';
    const catalog = buildFontCatalog(
      [
        { family: 'Arial', style: 'Regular' },
        { family: 'Helvetica', style: 'Bold' },
      ],
      missingStack,
    );

    const currentEntry = catalog.find((entry) => entry.value === missingStack);
    expect(currentEntry).toMatchObject({
      group: 'current',
      source: 'current',
      family: 'Brand Display Pro',
      availableLocally: false,
      faceCount: 0,
    });

    // Odd characters in a local font name survive localFontCssFamily -> primaryFontFamily -> buildFontCatalog.
    const oddStack = localFontCssFamily('O\'Brien "Slab", 2026 <Pro>');
    expect(primaryFontFamily(oddStack)).toBe('O\'Brien "Slab", 2026 <Pro>');
  });

  it('holds recorded text rendering with font-missing and skips generic CSS fallback families', async () => {
    const recipe: AutomationRecipe = {
      id: 'rec-missing-font',
      name: 'Missing Font Test',
      description: 'Verifies missing-font hold reporting.',
      loop: 'watermark-branding',
      tags: [],
      steps: [{
        type: 'add-text-layer',
        text: { content: 'Promo', position: { x: 4, y: 4 }, fontSize: 12 },
      }],
    };
    const painter: RecordedTextPainterV1 = {
      fontReady: () => false,
      inkBounds: () => ({ left: 4, top: 4, right: 16, bottom: 16 }),
      paint: (_text, w, h) => new Uint8Array(w * h * 4).fill(255),
    };
    const result = await renderRecordedDocumentStepsV1(
      { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(128) },
      recipe,
      ['step-1'],
      { painter },
    );

    expect(result).toEqual({
      status: 'held',
      stepId: 'step-1',
      reason: 'font-missing',
      font: '"Inter"',
    });
  });
});
