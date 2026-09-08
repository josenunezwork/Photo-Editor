import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { flattenVectorPath } from '@/lib/vector/vector';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorContent } from '@/model/VectorContent';

import type { VectorAnchorRef, VectorHandleKind } from './vectorPathEdit';

const HANDLE_TIE_EPSILON = 0.001;

export interface ProjectedVectorCandidate {
  readonly ref: VectorAnchorRef;
  readonly kind: VectorHandleKind;
  readonly sourcePoint: Point;
  readonly documentPoint: Point;
}

export interface ProjectedVectorAnchor {
  readonly ref: VectorAnchorRef;
  readonly sourcePoint: Point;
  readonly documentPoint: Point;
  readonly hIn: ProjectedVectorCandidate | null;
  readonly hOut: ProjectedVectorCandidate | null;
}

export interface ProjectedVectorPolyline {
  readonly points: readonly Point[];
  readonly closed: boolean;
}

function projectCandidate(ref: VectorAnchorRef, kind: VectorHandleKind, sourcePoint: Point, layer: Layer): ProjectedVectorCandidate | null {
  const documentPoint = trySourceToDocumentPoint(layer, sourcePoint);
  return documentPoint ? { ref, kind, sourcePoint, documentPoint } : null;
}

/**
 * Projects editable vector geometry into document space. An anchor beyond a
 * projective horizon is absent altogether; a failed handle leaves its anchor
 * available, matching what the overlay can actually draw and the pointer can hit.
 */
export function projectVectorAnchors(layer: Layer, content: VectorContent): ProjectedVectorAnchor[] {
  const anchors: ProjectedVectorAnchor[] = [];

  content.shapes.forEach((shape, shapeIndex) => {
    shape.path.subpaths.forEach((subpath, subpathIndex) => {
      subpath.anchors.forEach((anchor, anchorIndex) => {
        const ref = { shapeIndex, subpathIndex, anchorIndex };
        const anchorCandidate = projectCandidate(ref, 'anchor', anchor, layer);

        if (!anchorCandidate) return;

        anchors.push({
          ref,
          sourcePoint: anchorCandidate.sourcePoint,
          documentPoint: anchorCandidate.documentPoint,
          hIn: anchor.hIn ? projectCandidate(ref, 'hIn', anchor.hIn, layer) : null,
          hOut: anchor.hOut ? projectCandidate(ref, 'hOut', anchor.hOut, layer) : null,
        });
      });
    });
  });

  return anchors;
}

/** Finds the nearest visible edit candidate in document space, preferring a coincident handle. */
export function hitTestProjectedVectorAnchors(
  anchors: readonly ProjectedVectorAnchor[],
  point: Point,
  tolerance: number,
): ProjectedVectorCandidate | null {
  let best: { candidate: ProjectedVectorCandidate; distance: number; isHandle: boolean } | null = null;

  for (const anchor of anchors) {
    const candidates: readonly (ProjectedVectorCandidate | null)[] = [anchor.hIn, anchor.hOut, {
      ref: anchor.ref,
      kind: 'anchor',
      sourcePoint: anchor.sourcePoint,
      documentPoint: anchor.documentPoint,
    }];

    for (const candidate of candidates) {
      if (!candidate) continue;
      const distance = Math.hypot(candidate.documentPoint.x - point.x, candidate.documentPoint.y - point.y);
      if (distance > tolerance) continue;

      const isHandle = candidate.kind !== 'anchor';
      if (!best || distance < best.distance - HANDLE_TIE_EPSILON || (isHandle && !best.isHandle && distance <= best.distance + HANDLE_TIE_EPSILON)) {
        best = { candidate, distance, isHandle };
      }
    }
  }

  return best?.candidate ?? null;
}

/**
 * Flattens then projects overlay paths. Projection failures split runs so the
 * canvas cannot draw to the legacy off-quad sentinel or bridge a horizon.
 */
export function projectVectorPolylines(layer: Layer, content: VectorContent): ProjectedVectorPolyline[] {
  const result: ProjectedVectorPolyline[] = [];

  for (const shape of content.shapes) {
    for (const subpath of flattenVectorPath(shape.path)) {
      let run: Point[] = [];
      let complete = true;

      const flush = () => {
        if (run.length > 0) result.push({ points: run, closed: false });
        run = [];
      };

      for (const sourcePoint of subpath.points) {
        const documentPoint = trySourceToDocumentPoint(layer, sourcePoint);
        if (documentPoint) {
          run.push(documentPoint);
        } else {
          complete = false;
          flush();
        }
      }

      if (run.length > 0) result.push({ points: run, closed: complete && subpath.closed });
    }
  }

  return result;
}
