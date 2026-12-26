import {
  shapePathFromRect,
  VECTOR_ELLIPSE_KAPPA,
  type VectorAnchor,
  type VectorPath,
  type VectorSubpath,
} from '@/model/VectorContent';

import type { ScreenshotRect } from './screenshotTypes';

export interface CornerRadii {
  readonly tl: number;
  readonly tr: number;
  readonly br: number;
  readonly bl: number;
}

/** Builds a closed vector rectangle path (CW on screen) with independent radii on each corner. */
export function roundedCornersRectPath(rect: ScreenshotRect, radii: CornerRadii): VectorPath {
  const { x, y, w, h } = rect;
  const maxR = Math.max(0, Math.min(w / 2, h / 2));
  const tl = Math.max(0, Math.min(maxR, radii.tl));
  const tr = Math.max(0, Math.min(maxR, radii.tr));
  const br = Math.max(0, Math.min(maxR, radii.br));
  const bl = Math.max(0, Math.min(maxR, radii.bl));

  if (tl === 0 && tr === 0 && br === 0 && bl === 0) {
    return {
      subpaths: [{
        closed: true,
        anchors: [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
      }],
    };
  }

  const anchors: VectorAnchor[] = [];
  const k = VECTOR_ELLIPSE_KAPPA;

  if (tl > 0) {
    anchors.push({ x: x + tl, y, hIn: { x: x + tl * (1 - k), y } });
  } else {
    anchors.push({ x, y });
  }

  if (tr > 0) {
    anchors.push({ x: x + w - tr, y, hOut: { x: x + w - tr * (1 - k), y } });
    anchors.push({ x: x + w, y: y + tr, hIn: { x: x + w, y: y + tr * (1 - k) } });
  } else {
    anchors.push({ x: x + w, y });
  }

  if (br > 0) {
    anchors.push({ x: x + w, y: y + h - br, hOut: { x: x + w, y: y + h - br * (1 - k) } });
    anchors.push({ x: x + w - br, y: y + h, hIn: { x: x + w - br * (1 - k), y: y + h } });
  } else {
    anchors.push({ x: x + w, y: y + h });
  }

  if (bl > 0) {
    anchors.push({ x: x + bl, y: y + h, hOut: { x: x + bl * (1 - k), y: y + h } });
    anchors.push({ x, y: y + h - bl, hIn: { x, y: y + h - bl * (1 - k) } });
  } else {
    anchors.push({ x, y: y + h });
  }

  if (tl > 0) {
    anchors.push({ x, y: y + tl, hOut: { x, y: y + tl * (1 - k) } });
  }

  return { subpaths: [{ closed: true, anchors }] };
}

export function circlePath(cx: number, cy: number, r: number): VectorPath {
  return shapePathFromRect('ellipse', { x: cx - r, y: cy - r, w: r * 2, h: r * 2 });
}

export function linePath(points: readonly { readonly x: number; readonly y: number }[], closed = false): VectorPath {
  return { subpaths: [{ closed, anchors: points.map((p) => ({ x: p.x, y: p.y })) }] };
}

/** Reverses a closed Bezier subpath (CW -> CCW) so nonzero fill punches clean interior cutouts. */
export function reverseSubpath(path: VectorPath): VectorPath {
  return {
    subpaths: path.subpaths.map((subpath) => {
      const rev = [...subpath.anchors].reverse().map((anchor) => ({
        x: anchor.x,
        y: anchor.y,
        ...(anchor.hOut ? { hIn: { ...anchor.hOut } } : {}),
        ...(anchor.hIn ? { hOut: { ...anchor.hIn } } : {}),
      }));
      return { closed: subpath.closed, anchors: rev };
    }),
  };
}

function rectsOverlapOrTouch(a: ScreenshotRect, b: ScreenshotRect): boolean {
  return a.x <= b.x + b.w + 0.5 && a.x + a.w + 0.5 >= b.x
    && a.y <= b.y + b.h + 0.5 && a.y + a.h + 0.5 >= b.y;
}

function dedupeSorted(values: number[]): number[] {
  values.sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of values) {
    if (out.length === 0 || v - out[out.length - 1]! > 1e-3) out.push(v);
  }
  return out;
}

function roundedOrthoLoopSubpath(pts: readonly { readonly x: number; readonly y: number }[], radius: number): VectorSubpath {
  const n = pts.length;
  if (n < 3 || radius < 0.5) {
    return { closed: true, anchors: pts.map((p) => ({ x: p.x, y: p.y })) };
  }
  const anchors: VectorAnchor[] = [];
  const k = VECTOR_ELLIPSE_KAPPA;
  for (let i = 0; i < n; i += 1) {
    const prev = pts[(i - 1 + n) % n]!;
    const curr = pts[i]!;
    const next = pts[(i + 1) % n]!;
    const inDx = curr.x - prev.x;
    const inDy = curr.y - prev.y;
    const outDx = next.x - curr.x;
    const outDy = next.y - curr.y;
    const lenIn = Math.hypot(inDx, inDy);
    const lenOut = Math.hypot(outDx, outDy);
    const r = Math.min(radius, lenIn * 0.45, lenOut * 0.45);
    if (r < 0.5 || lenIn < 1e-4 || lenOut < 1e-4) {
      anchors.push({ x: curr.x, y: curr.y });
      continue;
    }
    const uix = inDx / lenIn;
    const uiy = inDy / lenIn;
    const uox = outDx / lenOut;
    const uoy = outDy / lenOut;
    const p1x = curr.x - uix * r;
    const p1y = curr.y - uiy * r;
    const p2x = curr.x + uox * r;
    const p2y = curr.y + uoy * r;
    anchors.push({ x: p1x, y: p1y, hOut: { x: p1x + uix * r * k, y: p1y + uiy * r * k } });
    anchors.push({ x: p2x, y: p2y, hIn: { x: p2x - uox * r * k, y: p2y - uoy * r * k } });
  }
  return { closed: true, anchors };
}

/**
 * Exact orthogonal union boundary subpaths for a cluster of overlapping highlight rectangles.
 * Outer union loops wind CCW (-1) so they punch clean holes in the CW (+1) scrim;
 * any enclosed non-highlighted island automatically winds CW (+1) so it stays dimmed.
 */
function unionRectClusterHoleSubpaths(rects: readonly ScreenshotRect[], cornerRadius: number): VectorSubpath[] {
  const xs = dedupeSorted(rects.flatMap((r) => [r.x, r.x + r.w]));
  const ys = dedupeSorted(rects.flatMap((r) => [r.y, r.y + r.h]));
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  if (cols <= 0 || rows <= 0) return [];

  const occ = new Uint8Array(cols * rows);
  for (let iy = 0; iy < rows; iy += 1) {
    const cy = (ys[iy]! + ys[iy + 1]!) / 2;
    for (let ix = 0; ix < cols; ix += 1) {
      const cx = (xs[ix]! + xs[ix + 1]!) / 2;
      for (const r of rects) {
        if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) {
          occ[iy * cols + ix] = 1;
          break;
        }
      }
    }
  }

  const isOcc = (ix: number, iy: number): boolean =>
    ix >= 0 && ix < cols && iy >= 0 && iy < rows && occ[iy * cols + ix] === 1;

  interface GridEdge { readonly sx: number; readonly sy: number; readonly ex: number; readonly ey: number; used: boolean }
  const edges: GridEdge[] = [];
  const outgoing = new Map<string, GridEdge[]>();
  const addEdge = (sx: number, sy: number, ex: number, ey: number) => {
    const edge: GridEdge = { sx, sy, ex, ey, used: false };
    edges.push(edge);
    const key = `${sx},${sy}`;
    const list = outgoing.get(key);
    if (list) list.push(edge);
    else outgoing.set(key, [edge]);
  };

  for (let iy = 0; iy < rows; iy += 1) {
    for (let ix = 0; ix < cols; ix += 1) {
      if (!isOcc(ix, iy)) continue;
      if (!isOcc(ix - 1, iy)) addEdge(ix, iy, ix, iy + 1);
      if (!isOcc(ix, iy + 1)) addEdge(ix, iy + 1, ix + 1, iy + 1);
      if (!isOcc(ix + 1, iy)) addEdge(ix + 1, iy + 1, ix + 1, iy);
      if (!isOcc(ix, iy - 1)) addEdge(ix + 1, iy, ix, iy);
    }
  }

  const subpaths: VectorSubpath[] = [];
  for (const start of edges) {
    if (start.used) continue;
    const rawPts: { x: number; y: number }[] = [];
    let cur: GridEdge | undefined = start;
    while (cur && !cur.used) {
      cur.used = true;
      rawPts.push({ x: xs[cur.sx]!, y: ys[cur.sy]! });
      const inDx = Math.sign(cur.ex - cur.sx);
      const inDy = Math.sign(cur.ey - cur.sy);
      const candidates: GridEdge[] = (outgoing.get(`${cur.ex},${cur.ey}`) ?? []).filter((e) => !e.used);
      if (candidates.length === 0) break;
      if (candidates.length === 1) {
        cur = candidates[0];
      } else {
        const preferDx = inDy;
        const preferDy = -inDx;
        cur = candidates.find((e) => Math.sign(e.ex - e.sx) === preferDx && Math.sign(e.ey - e.sy) === preferDy)
          ?? candidates[0];
      }
    }
    if (rawPts.length < 3) continue;
    const simplified: { x: number; y: number }[] = [];
    for (let i = 0; i < rawPts.length; i += 1) {
      const prev = rawPts[(i - 1 + rawPts.length) % rawPts.length]!;
      const p = rawPts[i]!;
      const next = rawPts[(i + 1) % rawPts.length]!;
      const sameX = Math.abs(prev.x - p.x) < 1e-4 && Math.abs(p.x - next.x) < 1e-4;
      const sameY = Math.abs(prev.y - p.y) < 1e-4 && Math.abs(p.y - next.y) < 1e-4;
      if (!sameX && !sameY) simplified.push(p);
    }
    if (simplified.length >= 3) {
      subpaths.push(roundedOrthoLoopSubpath(simplified, cornerRadius));
    }
  }
  return subpaths;
}

/**
 * Builds a single compound vector path for Highlight Dim (outer CW screenshot rect + CCW holes).
 * Disjoint highlights keep smooth rounded rectangles; overlapping highlights merge into exact union loops
 * so nonzero winding never re-darkens an overlap.
 */
export function buildHighlightDimPath(
  screenRect: ScreenshotRect,
  holes: readonly ScreenshotRect[],
  cornerRadius: number,
): VectorPath {
  const clamped: ScreenshotRect[] = [];
  for (const h of holes) {
    const x0 = Math.max(screenRect.x, h.x);
    const y0 = Math.max(screenRect.y, h.y);
    const x1 = Math.min(screenRect.x + screenRect.w, h.x + h.w);
    const y1 = Math.min(screenRect.y + screenRect.h, h.y + h.h);
    if (x1 - x0 >= 1 && y1 - y0 >= 1) {
      clamped.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }

  const outer = roundedCornersRectPath(screenRect, { tl: 0, tr: 0, br: 0, bl: 0 });
  const subpaths: VectorSubpath[] = [...outer.subpaths];

  const visited = new Uint8Array(clamped.length);
  for (let i = 0; i < clamped.length; i += 1) {
    if (visited[i]) continue;
    const cluster: ScreenshotRect[] = [];
    const stack = [i];
    visited[i] = 1;
    while (stack.length > 0) {
      const idx = stack.pop()!;
      const rect = clamped[idx]!;
      cluster.push(rect);
      for (let j = 0; j < clamped.length; j += 1) {
        if (!visited[j] && rectsOverlapOrTouch(rect, clamped[j]!)) {
          visited[j] = 1;
          stack.push(j);
        }
      }
    }
    if (cluster.length === 1) {
      const hole = cluster[0]!;
      const holePath = reverseSubpath(roundedCornersRectPath(hole, { tl: cornerRadius, tr: cornerRadius, br: cornerRadius, bl: cornerRadius }));
      subpaths.push(...holePath.subpaths);
    } else {
      subpaths.push(...unionRectClusterHoleSubpaths(cluster, cornerRadius));
    }
  }

  return { subpaths };
}
