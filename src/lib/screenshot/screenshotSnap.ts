import type { DetectedUiBox, ScreenshotRect } from './screenshotTypes';

/**
 * Magnetic edge-snapping so Explain tools feel for the edges of buttons, fields, and text
 * near the pointer. Hold Option/Alt to bypass snapping freely.
 */

export interface NormalizedUiBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly kind: DetectedUiBox['kind'];
}

export interface SnapGuide {
  readonly axis: 'x' | 'y';
  readonly value: number;
}

/** Projects source-pixel UI boxes into 0..1 coordinates of the active (trimmed or full) screenshot rect. */
export function normalizeUiBoxes(
  boxesSource: readonly DetectedUiBox[],
  activeRect: ScreenshotRect,
): NormalizedUiBox[] {
  if (activeRect.w <= 0 || activeRect.h <= 0) return [];
  const out: NormalizedUiBox[] = [];
  for (const box of boxesSource) {
    const x1 = Math.max(0, Math.min(1, (box.x - activeRect.x) / activeRect.w));
    const y1 = Math.max(0, Math.min(1, (box.y - activeRect.y) / activeRect.h));
    const x2 = Math.max(0, Math.min(1, (box.x + box.w - activeRect.x) / activeRect.w));
    const y2 = Math.max(0, Math.min(1, (box.y + box.h - activeRect.y) / activeRect.h));
    if (x2 - x1 >= 0.01 && y2 - y1 >= 0.008) {
      out.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1, kind: box.kind });
    }
  }
  return out;
}

/**
 * Finds the tightest UI control/field/text box at or near normalized pointer `(u, v)`.
 * `reachU`/`reachV` are magnetic distances in normalized screenshot units (e.g. 12 screen px).
 */
export function findFeltUiBox(
  u: number,
  v: number,
  boxes: readonly NormalizedUiBox[],
  reachU: number,
  reachV: number,
): NormalizedUiBox | null {
  let insideBest: NormalizedUiBox | null = null;
  let insideArea = Infinity;
  let nearBest: NormalizedUiBox | null = null;
  let nearDist = Infinity;

  for (const box of boxes) {
    const inside = u >= box.x && u <= box.x + box.w && v >= box.y && v <= box.y + box.h;
    if (inside) {
      const area = box.w * box.h;
      if (area < insideArea) {
        insideArea = area;
        insideBest = box;
      }
      continue;
    }
    const dx = u < box.x ? box.x - u : u > box.x + box.w ? u - (box.x + box.w) : 0;
    const dy = v < box.y ? box.y - v : v > box.y + box.h ? v - (box.y + box.h) : 0;
    if (dx <= reachU && dy <= reachV) {
      const dist = Math.hypot(dx / Math.max(1e-6, reachU), dy / Math.max(1e-6, reachV));
      if (dist < nearDist) {
        nearDist = dist;
        nearBest = box;
      }
    }
  }

  return insideBest ?? nearBest;
}

/** Snaps a point (e.g., an Arrow tip or Step badge) to the nearest edge midpoint or corner of a felt box. */
export function snapPointToBoxEdge(
  u: number,
  v: number,
  box: NormalizedUiBox,
  reachU: number,
  reachV: number,
): { readonly u: number; readonly v: number; readonly snapped: boolean } {
  const candidates: readonly [number, number][] = [
    [box.x, box.y + box.h / 2],
    [box.x + box.w, box.y + box.h / 2],
    [box.x + box.w / 2, box.y],
    [box.x + box.w / 2, box.y + box.h],
    [box.x, box.y],
    [box.x + box.w, box.y],
  ];
  let best: [number, number] | null = null;
  let bestScore = Infinity;
  for (const [cx, cy] of candidates) {
    const score = Math.hypot((u - cx) / Math.max(1e-6, reachU), (v - cy) / Math.max(1e-6, reachV));
    if (score < bestScore) {
      bestScore = score;
      best = [cx, cy];
    }
  }
  if (best && bestScore <= 1.8) {
    return { u: best[0], v: best[1], snapped: true };
  }
  return { u, v, snapped: false };
}

/** Magnetically snaps the moving edge(s) of a dragged rectangle to nearby detected UI box edges. */
export function snapDragRectToUiBoxes(
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  boxes: readonly NormalizedUiBox[],
  reachU: number,
  reachV: number,
): {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly guides: readonly SnapGuide[];
} {
  let x1 = rect.x;
  let y1 = rect.y;
  let x2 = rect.x + rect.w;
  let y2 = rect.y + rect.h;
  const guides: SnapGuide[] = [];

  const snapAxis = (val: number, edges: number[], reach: number): number | null => {
    let best: number | null = null;
    let bestD = reach;
    for (const edge of edges) {
      const d = Math.abs(val - edge);
      if (d <= bestD) {
        bestD = d;
        best = edge;
      }
    }
    return best;
  };

  const xEdges: number[] = [];
  const yEdges: number[] = [];
  for (const box of boxes) {
    // Only snap to edges of boxes roughly aligned along the orthogonal axis.
    if (box.y <= y2 + 0.12 && box.y + box.h >= y1 - 0.12) {
      xEdges.push(box.x, box.x + box.w);
    }
    if (box.x <= x2 + 0.12 && box.x + box.w >= x1 - 0.12) {
      yEdges.push(box.y, box.y + box.h);
    }
  }

  const sx1 = snapAxis(x1, xEdges, reachU);
  if (sx1 !== null && sx1 < x2 - 0.008) { x1 = sx1; guides.push({ axis: 'x', value: sx1 }); }
  const sx2 = snapAxis(x2, xEdges, reachU);
  if (sx2 !== null && sx2 > x1 + 0.008) { x2 = sx2; guides.push({ axis: 'x', value: sx2 }); }
  const sy1 = snapAxis(y1, yEdges, reachV);
  if (sy1 !== null && sy1 < y2 - 0.008) { y1 = sy1; guides.push({ axis: 'y', value: sy1 }); }
  const sy2 = snapAxis(y2, yEdges, reachV);
  if (sy2 !== null && sy2 > y1 + 0.008) { y2 = sy2; guides.push({ axis: 'y', value: sy2 }); }

  return {
    rect: { x: x1, y: y1, w: Math.max(0.005, x2 - x1), h: Math.max(0.005, y2 - y1) },
    guides,
  };
}
