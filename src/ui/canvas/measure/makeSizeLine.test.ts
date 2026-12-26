import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { loadSizeLineStyle } from '@/model/sizeLineIdentity';
import { anyBadge } from '@/state/copiedBadges';
import { useEditorStore } from '@/state/editorStore';
import { canColor, layersASwatchColors } from '@/state/swatchLayers';
import { colorBadge } from '@/ui/panels/color/colorSelectedLayers';

import {
  chooseStandoff,
  findSizeLines,
  lineNormal,
  makeSizeLine,
  readSizeLine,
  refitSizeLineForWords,
  sizeLineFontSize,
  solveLiveEndDrag,
} from './makeSizeLine';
import { addActiveLineAsSize, changeSizeLineStyle, moveSizeLine, straightenByActiveLine, useMeasureStore } from './sizeLineActions';

afterEach(() => {
  useMeasureStore.setState({ line: null, scales: {}, style: { ends: 'bars', ink: 'dark' }, unit: 'cm', refusal: null, refusalDocumentId: null });
});

describe('live size lines keep distance, respect locks/visibility, preserve edits, and record style cleanly', () => {
  it('keeps stacked parallel lines apart, recovers exact geometry & pill capsule, and solves end-drag rotation/reversal without drift or flip', () => {
    const doc = createBlankDocument(1200, 900);
    const first = makeSizeLine(doc, { x: 250, y: 600 }, { x: 850, y: 600 }, '24 1/2 in', { ends: 'bars', ink: 'dark' }, 4096);
    expect(first).not.toBeNull();
    const firstLive = readSizeLine(first!);
    expect(firstLive).not.toBeNull();
    expect(Math.abs(firstLive!.standoff)).toBeGreaterThanOrEqual(20);
    expect(Math.hypot(firstLive!.measureStart.x - 250, firstLive!.measureStart.y - 600)).toBeLessThan(0.5);
    expect(Math.hypot(firstLive!.measureEnd.x - 850, firstLive!.measureEnd.y - 600)).toBeLessThan(0.5);
    expect(firstLive!.labelPill.radius).toBeGreaterThan(8);

    const secondStandoff = chooseStandoff(doc, { x: 250, y: 600 }, { x: 850, y: 600 }, [firstLive!]);
    expect(Math.abs(secondStandoff - firstLive!.standoff)).toBeGreaterThanOrEqual(24);

    // Dragging an end handle 90° clockwise keeps the visible handle locked onto the pointer with zero drift.
    const fixed = { x: 200, y: 600 };
    const prevEnd = { x: 800, y: 600 };
    const s = 40;
    // Step through 45° then 90° clockwise to target handle (160, 1200).
    const step45 = solveLiveEndDrag(fixed, 'end', { x: 200 + 600 * Math.SQRT1_2 - 40 * Math.SQRT1_2, y: 600 + 600 * Math.SQRT1_2 + 40 * Math.SQRT1_2 }, fixed, prevEnd, s);
    const step90 = solveLiveEndDrag(fixed, 'end', { x: 160, y: 1200 }, fixed, step45.point, step45.standoff);
    const n90 = lineNormal(fixed, step90.point);
    const handle90 = { x: step90.point.x + n90.x * step90.standoff, y: step90.point.y + n90.y * step90.standoff };
    expect(Math.hypot(handle90.x - 160, handle90.y - 1200)).toBeLessThan(0.5);

    // Reversing an end straight past `fixed` negates standoff so the shaft stays on the same side instead of flipping.
    const reversed = solveLiveEndDrag(fixed, 'end', { x: 50, y: 640 }, fixed, prevEnd, s);
    expect(reversed.standoff).toBe(-s);
    const nRev = lineNormal(fixed, reversed.point);
    expect(Math.hypot(reversed.point.x + nRev.x * reversed.standoff - 50, reversed.point.y + nRev.y * reversed.standoff - 640)).toBeLessThan(0.5);
  });

  it('restyles unlocked size lines in one Undo step, skips locked/hidden lines, preserves edited text on standoff slide, and blocks badge recolor', () => {
    const doc = { ...createBlankDocument(1200, 900), id: 'measure-doc' };
    useEditorStore.getState().setDocument(doc);

    const widthLine = makeSizeLine(doc, { x: 200, y: 650 }, { x: 800, y: 650 }, '60 cm', { ends: 'bars', ink: 'dark' }, 4096)!;
    expect(useEditorStore.getState().addShapeWithWords(widthLine, 'Add size', widthLine.text.id)).not.toBeNull();
    const docWithOne = useEditorStore.getState().document!;
    const heightLine = makeSizeLine(docWithOne, { x: 200, y: 350 }, { x: 200, y: 650 }, '30 cm', { ends: 'bars', ink: 'dark' }, 4096)!;
    expect(useEditorStore.getState().addShapeWithWords(heightLine, 'Add size', heightLine.text.id)).not.toBeNull();
    expect(findSizeLines(useEditorStore.getState().document!)).toHaveLength(2);

    // Size lines must not be flattened into one color by swatch or badge recolor.
    useEditorStore.getState().setActiveLayer(widthLine.group.id);
    expect(canColor(useEditorStore.getState().document!, widthLine.shape)).toBe(false);
    expect(layersASwatchColors(useEditorStore.getState())).toEqual([]);
    const beforeBadgeColor = useEditorStore.getState().document!;
    colorBadge(widthLine.group.id, '#ff0000');
    expect(useEditorStore.getState().document!.layers.find((l) => l.id === widthLine.shape.id)?.vector)
      .toEqual(beforeBadgeColor.layers.find((l) => l.id === widthLine.shape.id)?.vector);

    // Lock heightLine's group and hide widthLine's group to verify visibility and lock guards.
    useEditorStore.getState().setLayerLocked(heightLine.group.id, true);
    expect(findSizeLines(useEditorStore.getState().document!, { unlockedOnly: true })).toHaveLength(1);
    expect(moveSizeLine(heightLine.group.id, { x: 200, y: 300 }, { x: 200, y: 650 }, 32, null)).toBe(false);

    const beforeStyleUndoCount = useEditorStore.getState().history.undoStack.length;
    expect(changeSizeLineStyle({ ends: 'arrows', ink: 'light' })).toBe(true);
    expect(useEditorStore.getState().history.undoStack.length).toBe(beforeStyleUndoCount + 1);
    const afterRestyle = findSizeLines(useEditorStore.getState().document!);
    expect(afterRestyle.find((l) => l.pair.group.id === widthLine.group.id)?.style).toEqual({ ends: 'arrows', ink: 'light' });
    // Locked line remained untouched.
    expect(afterRestyle.find((l) => l.pair.group.id === heightLine.group.id)?.style).toEqual({ ends: 'bars', ink: 'dark' });

    useEditorStore.getState().undo();
    expect(findSizeLines(useEditorStore.getState().document!).every((line) => line.style.ends === 'bars' && line.style.ink === 'dark')).toBe(true);

    // Hidden group is excluded from visibleOnly findSizeLines.
    useEditorStore.getState().setLayerVisibility(heightLine.group.id, false);
    expect(findSizeLines(useEditorStore.getState().document!, { visibleOnly: true })).toHaveLength(1);
    useEditorStore.getState().setLayerVisibility(heightLine.group.id, true);
    useEditorStore.getState().setLayerLocked(heightLine.group.id, false);

    // Moving an end updates the number when a scale is set (600 px = 60 cm -> 300 px = 30 cm).
    const scale = { documentId: doc.id, unitsPerPixel: 60 / 600, unit: 'cm' as const };
    expect(moveSizeLine(widthLine.group.id, { x: 200, y: 650 }, { x: 500, y: 650 }, 32, scale, 'de-DE', 'Move size end')).toBe(true);
    const moved = findSizeLines(useEditorStore.getState().document!).find((line) => line.pair.group.id === widthLine.group.id)!;
    expect(moved.label).toBe('30 cm');

    // Editing the number refits the plate without changing the photo.
    const nextText = { ...moved.pair.text.text!, content: '62,2 cm (inside)' };
    const refit = refitSizeLineForWords(moved.pair, nextText, useEditorStore.getState().document!, 4096);
    expect(refit).not.toBeNull();
    expect(refit!.text.text?.content).toBe('62,2 cm (inside)');
  });

  it('persists the chosen size-line style across photos', () => {
    const start: Document = { ...createBlankDocument(800, 600), id: 'style-persist' };
    useEditorStore.getState().setDocument(start);
    useMeasureStore.getState().setLine({ documentId: start.id, start: { x: 150, y: 420 }, end: { x: 550, y: 420 } });
    expect(addActiveLineAsSize('en-US')).toBe(true);
    expect(changeSizeLineStyle({ ends: 'dots', ink: 'light' })).toBe(true);
    expect(loadSizeLineStyle()).toEqual({ ends: 'dots', ink: 'light' });
  });

  it('keeps number plates opaque, tall photos legible, adds as group with pending typed length, scopes refusals per document, and clears line on straighten', () => {
    const docA: Document = { ...createBlankDocument(1200, 900), id: 'doc-a' };
    useEditorStore.getState().setDocument(docA);
    useEditorStore.getState().setActiveTool('measure');

    // Opaque plate prevents the shaft from bleeding through the capsule at 100%/200%.
    const built = makeSizeLine(docA, { x: 200, y: 600 }, { x: 800, y: 600 }, '60 cm', { ends: 'bars', ink: 'dark' }, 4096)!;
    const plate = built.shape.vector?.shapes.find((shape) => shape.id.startsWith('size-plate-'));
    expect(plate?.stroke.alpha).toBe(1);

    // Tall narrow photos scale by geometric mean so numbers remain legible when viewed Fit.
    expect(sizeLineFontSize({ width: 520, height: 1600 })).toBeGreaterThanOrEqual(18);
    expect(sizeLineFontSize({ width: 300, height: 300 })).toBe(14);

    // Clicking Add as Size with invalid typed length refuses cleanly without adding pixels; valid typed length applies scale and selects the group.
    useMeasureStore.getState().setLine({ documentId: docA.id, start: { x: 200, y: 600 }, end: { x: 800, y: 600 } });
    expect(addActiveLineAsSize('en-US', 'not a length')).toBe(false);
    expect(findSizeLines(useEditorStore.getState().document!)).toHaveLength(0);
    expect(useMeasureStore.getState().refusalDocumentId).toBe(docA.id);

    expect(addActiveLineAsSize('en-US', '24 1/2 in')).toBe(true);
    const added = findSizeLines(useEditorStore.getState().document!);
    expect(added).toHaveLength(1);
    expect(added[0]?.label).toBe('24 1/2 in');
    expect(useEditorStore.getState().activeLayerId).toBe(added[0]?.pair.group.id);
    expect(anyBadge(useEditorStore.getState().document!, [added[0]!.pair.group.id])).toBe(false);

    // Arrow size lines inset their shaft cleanly behind the tips while recovering exact measure endpoints.
    for (const ends of ['bars', 'arrows', 'dots'] as const) {
      const styled = makeSizeLine(docA, { x: 200, y: 600 }, { x: 800, y: 600 }, '60 cm', { ends, ink: 'dark' }, 4096)!;
      const read = readSizeLine(styled)!;
      expect(read.style.ends).toBe(ends);
      expect(Math.hypot(read.measureStart.x - 200, read.measureStart.y - 600)).toBeLessThan(0.5);
      expect(Math.hypot(read.measureEnd.x - 800, read.measureEnd.y - 600)).toBeLessThan(0.5);
    }

    // Straighten restores Measure if Crop preview is refused, and clears the active line once Crop opens.
    useMeasureStore.getState().setLine({ documentId: docA.id, start: { x: 200, y: 600 }, end: { x: 800, y: 500 } });
    expect(straightenByActiveLine(() => false)).toBe(false);
    expect(useEditorStore.getState().activeTool).toBe('measure');
    expect(useMeasureStore.getState().line).not.toBeNull();

    expect(straightenByActiveLine(() => true)).toBe(true);
    expect(useEditorStore.getState().activeTool).toBe('crop');
    expect(useMeasureStore.getState().line).toBeNull();
  });
});
