import { describe, expect, it } from 'vitest';

import { colorContrastRatio } from '@/lib/color/colorContrast';
import { FALLBACK_FONT_CATALOG } from '@/lib/shell/fontCatalog';
import { resolveTextEditingLayout } from '@/lib/text/text';
import { createDocument, remapImportedDocumentIds } from '@/model/Document';
import { createGroupLayer, createRasterLayer, resolveRunStyle, type Layer, type ResolvedRunStyle } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect, validateVectorContent } from '@/model/VectorContent';
import { layerWithReadableText } from '@/state/textStyleLayer';

import { DESIGN_CATALOG, DESIGN_GROUPS, designSizePreset, layOutDesign } from './designCatalog';
import { CURATED_DESIGN_COLOR_SETS, curatedDesignColorSet, derivePhotoColorSet, matchingDesignColorSetId, recolorDesignLayers } from './designColorSets';
import { designLayerRole, isDesignDocument, newDesignRoleLayerId } from './designLayerRoles';

const BUILT_IN_FONTS = new Set(FALLBACK_FONT_CATALOG.map((entry) => entry.value));

function boxesOverlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

describe('designCatalog', () => {
  it('ships 18 compact designs across all six groups with two or three sizes each', () => {
    expect(DESIGN_GROUPS).toHaveLength(6);
    expect(DESIGN_CATALOG).toHaveLength(18);
    for (const group of DESIGN_GROUPS) {
      expect(DESIGN_CATALOG.filter((design) => design.group === group.id)).toHaveLength(3);
    }
    const ids = new Set(DESIGN_CATALOG.map((design) => design.id));
    expect(ids.size).toBe(DESIGN_CATALOG.length);
    for (const design of DESIGN_CATALOG) {
      expect(design.sizes.length).toBeGreaterThanOrEqual(2);
      expect(design.sizes.length).toBeLessThanOrEqual(3);
    }
  });

  it('keeps every design inside canvas bounds, uses at most two type sizes, and uses built-in fonts only', () => {
    for (const design of DESIGN_CATALOG) {
      const palette = curatedDesignColorSet(design.defaultColorSet).palette;
      for (const sizeId of design.sizes) {
        const size = designSizePreset(sizeId);
        const laid = layOutDesign(design, size, palette);

        // At most two distinct font sizes per design.
        const fontSizes = new Set(laid.texts.map((entry) => entry.text.fontSize));
        expect(fontSizes.size, `${design.id} @ ${sizeId}`).toBeLessThanOrEqual(2);

        // Every text box uses a built-in font, auto-fit, and stays strictly inside the canvas.
        const textBoxes = laid.texts.map((entry) => {
          expect(BUILT_IN_FONTS.has(entry.text.fontFamily), `${design.id} font ${entry.text.fontFamily}`).toBe(true);
          expect(entry.text.overflow).toBe('auto-fit');
          const box = { x: entry.text.x, y: entry.text.y, w: entry.text.boxWidth ?? 0, h: entry.text.boxHeight ?? 0 };
          expect(box.x, `${design.id} @ ${sizeId} ${entry.name} x`).toBeGreaterThanOrEqual(0);
          expect(box.y, `${design.id} @ ${sizeId} ${entry.name} y`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.w, `${design.id} @ ${sizeId} ${entry.name} right`).toBeLessThanOrEqual(size.w);
          expect(box.y + box.h, `${design.id} @ ${sizeId} ${entry.name} bottom`).toBeLessThanOrEqual(size.h);
          return { name: entry.name, box };
        });

        // No two text boxes overlap each other.
        for (let i = 0; i < textBoxes.length; i += 1) {
          for (let j = i + 1; j < textBoxes.length; j += 1) {
            expect(
              boxesOverlap(textBoxes[i]!.box, textBoxes[j]!.box),
              `${design.id} @ ${sizeId} overlap ${textBoxes[i]!.name} & ${textBoxes[j]!.name}`,
            ).toBe(false);
          }
        }

        // Every photo frame stays inside the canvas and never collides with any text box.
        for (const frame of laid.frames) {
          expect(frame.box.x).toBeGreaterThanOrEqual(0);
          expect(frame.box.y).toBeGreaterThanOrEqual(0);
          expect(frame.box.x + frame.box.w).toBeLessThanOrEqual(size.w);
          expect(frame.box.y + frame.box.h).toBeLessThanOrEqual(size.h);
          for (const textEntry of textBoxes) {
            expect(
              boxesOverlap(frame.box, textEntry.box),
              `${design.id} @ ${sizeId} frame ${frame.index} overlaps ${textEntry.name}`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it('holds readable contrast on every curated color set and photo-derived set', () => {
    const sets = [
      ...CURATED_DESIGN_COLOR_SETS,
      derivePhotoColorSet([]),
      derivePhotoColorSet(['#1a1410', '#8d5b34', '#d8b482', '#f3e5cf']),
      derivePhotoColorSet(['#101d28', '#3c6375', '#8fa8b5', '#dce5ea']),
      derivePhotoColorSet(['#202020', '#707070', '#c8c8c8', '#f5f5f5']),
      derivePhotoColorSet(['#243d32', '#e0584c', '#9fd2bd', '#dff2ea']),
    ];
    for (const set of sets) {
      const { accent, accentInk, ground, ink, muted, surface } = set.palette;
      expect(colorContrastRatio(ground, ink), `${set.id} ink on ground`).toBeGreaterThanOrEqual(7);
      expect(colorContrastRatio(surface, ink), `${set.id} ink on surface`).toBeGreaterThanOrEqual(7);
      expect(colorContrastRatio(ground, muted), `${set.id} muted on ground`).toBeGreaterThanOrEqual(4.5);
      expect(colorContrastRatio(surface, muted), `${set.id} muted on surface`).toBeGreaterThanOrEqual(4.5);
      expect(colorContrastRatio(ground, accent), `${set.id} accent on ground`).toBeGreaterThanOrEqual(4.5);
      expect(colorContrastRatio(accent, accentInk), `${set.id} accentInk on accent`).toBeGreaterThanOrEqual(3.6);
    }
  });

  it('recolors every role-tagged shape and text layer together while leaving ordinary layers untouched', () => {
    const warm = curatedDesignColorSet('warm-paper');
    const espresso = curatedDesignColorSet('espresso');
    const paper: Layer = {
      ...createRasterLayer({ id: newDesignRoleLayerId('ground'), name: 'Paper', width: 1000, height: 1000 }),
      vector: validateVectorContent({
        shapes: [{
          id: 'shape-1',
          path: shapePathFromRect('rect', { x: 0, y: 0, w: 1000, h: 1000 }),
          fill: createVectorFill({ color: warm.palette.ground, enabled: true }),
          stroke: createVectorStroke({ enabled: false }),
        }],
      })!,
    };
    const title: Layer = {
      ...createRasterLayer({ id: newDesignRoleLayerId('ink'), name: 'Title', width: 1000, height: 1000 }),
      text: {
        content: 'Hello',
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 64,
        color: warm.palette.ink,
        align: 'left',
        bold: false,
        italic: false,
        letterSpacing: 0,
        lineHeight: 1.2,
        x: 80,
        y: 80,
        boxWidth: 600,
        boxHeight: 120,
        overflow: 'auto-fit',
      },
    };
    const ordinary = createRasterLayer({ name: 'Photo', width: 500, height: 500 });
    const document = createDocument({ name: 'Card', width: 1000, height: 1000, layers: [paper, ordinary, title], activeLayerId: title.id });

    expect(isDesignDocument(document)).toBe(true);
    expect(designLayerRole(paper)).toBe('ground');
    expect(designLayerRole(ordinary)).toBeNull();
    expect(matchingDesignColorSetId(document, CURATED_DESIGN_COLOR_SETS)).toBe('warm-paper');

    const changed = recolorDesignLayers(document, espresso.palette);
    expect([...changed.keys()].sort()).toEqual([paper.id, title.id].sort());
    expect(changed.get(paper.id)?.vector?.shapes[0]?.fill.color).toBe(espresso.palette.ground);
    expect(changed.get(title.id)?.text?.color).toBe(espresso.palette.ink);

    const updated = { ...document, layers: document.layers.map((layer) => changed.get(layer.id) ?? layer) };
    expect(matchingDesignColorSetId(updated, CURATED_DESIGN_COLOR_SETS)).toBe('espresso');

    // Saving and reopening a project file remaps layer ids; design color roles must survive with fresh unique ids.
    const reopened = remapImportedDocumentIds(updated).document;
    expect(isDesignDocument(reopened)).toBe(true);
    expect(reopened.layers.map((layer) => layer.id)).not.toEqual(updated.layers.map((layer) => layer.id));
    expect(matchingDesignColorSetId(reopened, CURATED_DESIGN_COLOR_SETS)).toBe('espresso');
    expect(recolorDesignLayers(reopened, warm.palette).size).toBe(2);

    // Partial run styling overrides a curated set match so the UI reports Custom instead of falsely matching.
    const accentedTitle: Layer = { ...title, text: { ...title.text!, runs: [{ start: 0, end: 2, style: { color: '#ff0000' } }] } };
    expect(matchingDesignColorSetId(createDocument({ name: 'Card', width: 1000, height: 1000, layers: [paper, accentedTitle], activeLayerId: accentedTitle.id }), CURATED_DESIGN_COLOR_SETS)).toBeNull();
  });

  it('skips design layers inside a locked parent group and refits readable text styles on recolor', () => {
    const warm = curatedDesignColorSet('warm-paper');
    const espresso = curatedDesignColorSet('espresso');
    const lockedGroup = { ...createGroupLayer({ name: 'Locked Frame', width: 1000, height: 1000 }), locked: true };
    const trappedPaper: Layer = {
      ...createRasterLayer({ id: newDesignRoleLayerId('ground'), name: 'Paper', width: 1000, height: 1000, parentId: lockedGroup.id }),
      vector: validateVectorContent({
        shapes: [{
          id: 'shape-1',
          path: shapePathFromRect('rect', { x: 0, y: 0, w: 1000, h: 1000 }),
          fill: createVectorFill({ color: warm.palette.ground, enabled: true }),
          stroke: createVectorStroke({ enabled: false }),
        }],
      })!,
    };
    const readableTitle = layerWithReadableText({
      ...createRasterLayer({ id: newDesignRoleLayerId('ink'), name: 'Title', width: 1000, height: 1000 }),
      text: {
        content: 'Hello',
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 64,
        color: warm.palette.ink,
        align: 'left',
        bold: false,
        italic: false,
        letterSpacing: 0,
        lineHeight: 1.2,
        x: 80,
        y: 80,
        boxWidth: 600,
        boxHeight: 120,
        overflow: 'auto-fit',
      },
    }, { strength: 60 });
    const document = createDocument({
      name: 'Card',
      width: 1000,
      height: 1000,
      layers: [lockedGroup, trappedPaper, readableTitle],
      activeLayerId: readableTitle.id,
    });

    const changed = recolorDesignLayers(document, espresso.palette);
    expect(changed.has(trappedPaper.id)).toBe(false);
    const recoloredTitle = changed.get(readableTitle.id);
    expect(recoloredTitle?.text?.color).toBe(espresso.palette.ink);
    // Readable shadow flips from light-behind-dark-ink to dark-behind-light-ink when recoloring to Espresso.
    expect(recoloredTitle?.styles[0]?.params.color).not.toBe(readableTitle.styles[0]?.params.color);
  });

  it('fits long German compound words without horizontal or vertical clipping across every design-size pair', () => {
    const germanCopy = {
      kicker: 'HERZLICHE GEBURTSTAGSÜBERRASCHUNG',
      title: 'Zur Geburtstagsüberraschung',
      body: 'Wir wünschen dir unvergessliche Gemeinschaftsmomente und Frühlingsausstellung.',
      meta: 'AUSGABE 04',
    };
    for (const design of DESIGN_CATALOG) {
      const palette = curatedDesignColorSet(design.defaultColorSet).palette;
      for (const sizeId of design.sizes) {
        const size = designSizePreset(sizeId);
        const laid = layOutDesign(design, size, palette, germanCopy);
        for (const entry of laid.texts) {
          let current: ResolvedRunStyle = resolveRunStyle(entry.text, undefined);
          const layout = resolveTextEditingLayout(
            entry.text,
            { measureText: (value: string) => ({ width: Array.from(value).length * current.fontSize * 0.6 } as TextMetrics) },
            (style) => { current = style; },
          );
          const boxW = entry.text.boxWidth ?? size.w;
          const boxH = entry.text.boxHeight ?? size.h;
          const lines = layout.editingLines;
          const maxLineW = Math.max(0, ...lines.map((line) => line.width));
          const paintedH = lines.length > 0 ? lines[lines.length - 1]!.top + lines[lines.length - 1]!.height : 0;
          expect(maxLineW, `${design.id} @ ${sizeId} ${entry.name} width (${maxLineW.toFixed(1)} > ${boxW})`).toBeLessThanOrEqual(boxW + 1);
          expect(paintedH, `${design.id} @ ${sizeId} ${entry.name} height (${paintedH.toFixed(1)} > ${boxH})`).toBeLessThanOrEqual(boxH + 1);
          expect(lines.length, `${design.id} @ ${sizeId} ${entry.name} clipped lines`).toBeLessThanOrEqual(layout.maxLines);
        }
      }
    }
  });
});
