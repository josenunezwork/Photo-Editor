export interface CompositeSnapshotEncoding {
  blob: Blob;
  height: number;
  width: number;
}

export interface BoundedCompositeSnapshotPixels {
  height: number;
  width: number;
}

export interface BoundedCompositeSnapshotOptions<
  TPixels extends BoundedCompositeSnapshotPixels,
  TPreparedSource,
> {
  includeDataUrl: boolean;
  isCurrent: () => boolean;
  maxBytes: number;
  maxEdge: number;
  minEdge: number;
  /** Called exactly once before candidate encoding begins. */
  readPixels: () => TPixels;
  /** Creates the full-resolution source once; candidates reuse its result. */
  prepareSource: (pixels: TPixels) => TPreparedSource;
  encode: (source: TPreparedSource, scale: number) => Promise<Blob>;
  toDataUrl: (blob: Blob) => Promise<string>;
}

export interface BoundedCompositeSnapshotResult extends CompositeSnapshotEncoding {
  dataUrl: string;
  sourceHeight: number;
  sourceWidth: number;
}

/**
 * Creates the exact data object that is allowed to cross the async snapshot
 * boundary. In particular, a normal object literal would inherit a hostile
 * `Object.prototype.then` and be assimilated by Promise resolution instead of
 * delivered as the reviewed preview.
 */
export function createExactCompositeSnapshot(
  blob: Blob,
  dataUrl: string,
  height: number,
  sourceHeight: number,
  sourceWidth: number,
  width: number,
): BoundedCompositeSnapshotResult {
  const snapshot = Object.create(null) as BoundedCompositeSnapshotResult;
  Object.defineProperties(snapshot, {
    blob: { configurable: false, enumerable: true, value: blob, writable: false },
    dataUrl: { configurable: false, enumerable: true, value: dataUrl, writable: false },
    height: { configurable: false, enumerable: true, value: height, writable: false },
    sourceHeight: { configurable: false, enumerable: true, value: sourceHeight, writable: false },
    sourceWidth: { configurable: false, enumerable: true, value: sourceWidth, writable: false },
    width: { configurable: false, enumerable: true, value: width, writable: false },
  });
  return Object.freeze(snapshot);
}

function candidateDimensions(sourceWidth: number, sourceHeight: number, edge: number): Pick<CompositeSnapshotEncoding, 'height' | 'width'> {
  const sourceEdge = Math.max(sourceWidth, sourceHeight);
  const scale = Math.min(1, edge / sourceEdge);

  return {
    height: Math.max(1, Math.round(sourceHeight * scale)),
    width: Math.max(1, Math.round(sourceWidth * scale)),
  };
}

/**
 * Encodes a bounded reviewed preview without asking the compositor for another
 * pixel buffer. The caller supplies an encoder over one already-read-back
 * buffer; rejected blobs deliberately never receive a Base64 copy.
 */
export async function encodeBoundedCompositeSnapshot<
  TPixels extends BoundedCompositeSnapshotPixels,
  TPreparedSource,
>({
  includeDataUrl,
  isCurrent,
  maxBytes,
  maxEdge,
  minEdge,
  readPixels,
  prepareSource,
  encode,
  toDataUrl,
}: BoundedCompositeSnapshotOptions<TPixels, TPreparedSource>): Promise<BoundedCompositeSnapshotResult | null> {
  // User-provided limits may arrive through persisted/imported automation
  // state. Reject malformed values before entering the reduction loop.
  if (
    !Number.isFinite(maxBytes) || maxBytes <= 0
    || !Number.isFinite(maxEdge) || maxEdge <= 0
    || !Number.isFinite(minEdge) || minEdge <= 0
  ) {
    return null;
  }

  const pixels = readPixels();
  const { height: sourceHeight, width: sourceWidth } = pixels;
  if (!Number.isFinite(sourceWidth) || sourceWidth <= 0 || !Number.isFinite(sourceHeight) || sourceHeight <= 0) {
    return null;
  }

  const sourceEdge = Math.max(sourceWidth, sourceHeight);
  const safeMaxEdge = Math.max(1, Math.min(sourceEdge, Math.floor(maxEdge)));
  const safeMinEdge = Math.max(1, Math.min(safeMaxEdge, Math.floor(minEdge)));
  const source = prepareSource(pixels);
  let edge = safeMaxEdge;

  while (true) {
    const scale = Math.min(1, edge / sourceEdge);
    const blob = await encode(source, scale);

    // The PNG encode is asynchronous, so a tab switch or command invalidates
    // both an accepted and rejected candidate before the next operation.
    if (!isCurrent()) {
      return null;
    }

    if (blob.size <= maxBytes) {
      const dimensions = candidateDimensions(sourceWidth, sourceHeight, edge);
      const dataUrl = includeDataUrl ? await toDataUrl(blob) : '';

      // FileReader is asynchronous too. Never attach its result to another
      // document/revision if the capture fence changed while it was reading.
      if (!isCurrent()) {
        return null;
      }

      return createExactCompositeSnapshot(
        blob,
        dataUrl,
        dimensions.height,
        sourceHeight,
        sourceWidth,
        dimensions.width,
      );
    }

    if (edge <= safeMinEdge) {
      return null;
    }

    edge = Math.max(safeMinEdge, Math.floor(edge * 0.75));
  }
}
