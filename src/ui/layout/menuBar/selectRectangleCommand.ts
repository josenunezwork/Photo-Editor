import { type EditorCommandParameters, type EditorCommandRefusalCodeV1, isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { dimensionText } from '@/lib/shell/copyFormat';
import { rasterizeRectangle, type Selection, type SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

const refused = (code: EditorCommandRefusalCodeV1, reason: string) => ({ code, reason, status: 'no-op' }) as const;

/**
 * Checks whether subtracting or intersecting an opaque rectangle `[x, x + width) × [y, y + height)`
 * against `current` leaves at least one selected pixel, exiting on the first surviving pixel without
 * allocating a full-canvas float mask.
 */
function rectCombineLeavesPixels(
  current: Selection,
  mode: 'subtract' | 'intersect',
  x: number,
  y: number,
  width: number,
  height: number,
  docWidth: number,
  docHeight: number,
): boolean {
  const bounds = current.bounds;
  if (!bounds) return false;
  const rx1 = x + width;
  const ry1 = y + height;
  const sameSize = current.width === docWidth && current.height === docHeight;
  const bx0 = sameSize ? Math.max(0, bounds.x) : 0;
  const by0 = sameSize ? Math.max(0, bounds.y) : 0;
  const bx1 = sameSize ? Math.min(docWidth, bounds.x + bounds.w) : docWidth;
  const by1 = sameSize ? Math.min(docHeight, bounds.y + bounds.h) : docHeight;
  const data = current.data;

  const hasSelectedInBox = (x0: number, y0: number, x1: number, y1: number): boolean => {
    for (let py = y0; py < y1; py += 1) {
      const row = py * docWidth;
      for (let px = x0; px < x1; px += 1) {
        if ((data[row + px] ?? 0) > 0) return true;
      }
    }
    return false;
  };

  if (mode === 'intersect') {
    const ix0 = Math.max(bx0, x);
    const iy0 = Math.max(by0, y);
    const ix1 = Math.min(bx1, rx1);
    const iy1 = Math.min(by1, ry1);
    return ix0 < ix1 && iy0 < iy1 && hasSelectedInBox(ix0, iy0, ix1, iy1);
  }

  if (x <= bx0 && y <= by0 && rx1 >= bx1 && ry1 >= by1) return false;
  const midY0 = Math.max(by0, y);
  const midY1 = Math.min(by1, ry1);
  return (by0 < y && hasSelectedInBox(bx0, by0, bx1, Math.min(by1, y)))
    || (ry1 < by1 && hasSelectedInBox(bx0, Math.max(by0, ry1), bx1, by1))
    || (midY0 < midY1 && bx0 < x && hasSelectedInBox(bx0, midY0, Math.min(bx1, x), midY1))
    || (midY0 < midY1 && rx1 < bx1 && hasSelectedInBox(Math.max(bx0, rx1), midY0, bx1, midY1));
}

/**
 * Selects an exact pixel rectangle via `rasterizeRectangle` and joins it with the current selection
 * in one History step named `Marquee select`, matching the Marquee tool.
 */
export function runSelectRectangle(parameters: EditorCommandParameters): unknown {
  const state = useEditorStore.getState();
  const before = state.document;
  if (!before) return refused('run-document-missing', 'Open a photo first.');

  const x = parameters.x as number;
  const y = parameters.y as number;
  const width = parameters.width as number;
  const height = parameters.height as number;
  const mode = parameters.mode as SelectionCombineMode;

  if (x < 0 || y < 0 || x + width > before.width || y + height > before.height) {
    return refused(
      'run-no-op',
      `That rectangle (${String(x)}, ${String(y)}, ${String(width)} × ${String(height)} px) leaves the photo, which is ${dimensionText(before.width, before.height)}. Give a rectangle inside 0 to ${String(before.width)} by 0 to ${String(before.height)}.`,
    );
  }

  if (mode === 'subtract' || mode === 'intersect') {
    if (!before.selection?.bounds) {
      return refused(
        'run-empty-result',
        `Nothing is selected yet, so there is nothing to ${mode === 'subtract' ? 'subtract from' : 'intersect with'}. Use mode replace or add.`,
      );
    }
    if (!rectCombineLeavesPixels(before.selection, mode, x, y, width, height, before.width, before.height)) {
      return refused(
        'run-empty-result',
        mode === 'intersect'
          ? 'That rectangle does not overlap the current selection, so nothing would be left. Use mode add or replace.'
          : 'Subtracting that rectangle would leave nothing selected. Run editor.select.none to clear the selection, or use mode replace.',
      );
    }
  }

  const rectSelection = rasterizeRectangle(
    { x, y, w: width, h: height },
    { width: before.width, height: before.height, antialias: false },
  );
  if (!rectSelection.bounds) {
    return refused('run-empty-result', 'That rectangle selects no pixels.');
  }

  state.applySelection(rectSelection, mode, 'Marquee select', 'rectangle');
  const after = useEditorStore.getState().document;
  if (after?.id !== before.id || after.revision <= before.revision) {
    return refused('run-no-op', 'The selection did not change.');
  }
  return {
    documentRevisionAfter: after.revision,
    documentRevisionBefore: before.revision,
    sideEffect: 'document',
    status: 'applied',
  } as const;
}

/** A person gets the Rectangular Marquee tool; a program with values gets the rectangle selection in one History step. */
export function selectRectangleCommand(): (parameters?: unknown) => unknown {
  return (parameters) => {
    if (isEditorCommandParameters(parameters)) return runSelectRectangle(parameters);
    const state = useEditorStore.getState();
    state.updateToolOptions({ marqueeShape: 'rectangle' });
    state.setActiveTool('marquee');
    return undefined;
  };
}
