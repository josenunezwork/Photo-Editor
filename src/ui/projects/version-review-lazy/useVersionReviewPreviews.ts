import { useLayoutEffect, useRef, useState } from 'react';
import { loadOriginalVersionPreview } from './originalVersionPreview';
import { loadProjectDocumentFittedComposite, loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import {
  admittedVersionReviewBuffer, admittedVersionReviewDimensions, fittedVersionReviewSize, isOriginalVersionSource,
  VERSION_REVIEW_PREVIEW_EDGE,
  type VersionReviewBodyProps, type VersionReviewChoice, type VersionReviewMetadata, type VersionReviewPreview,
  type VersionReviewSource,
} from './versionReviewModel';

interface Presentation {
  chosen: VersionReviewChoice;
  head: VersionReviewPreview;
  version: VersionReviewPreview;
  busy: boolean;
}
interface Reader {
  active: boolean;
  running: boolean;
  requested: VersionReviewChoice;
  generation: number;
  head: VersionReviewPreview | null;
  headImage: ImageData | null;
  versionImage: ImageData | null;
}
function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (canvas) { canvas.width = 0; canvas.height = 0; }
}
function paintCanvasImage(canvas: HTMLCanvasElement | null, image: ImageData | null): boolean {
  if (!canvas || !image) return false;
  try {
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) { clearCanvas(canvas); return false; }
    context.putImageData(image, 0, 0);
    return true;
  } catch {
    clearCanvas(canvas);
    return false;
  }
}

/** Return scalar metadata so the native header's document graph does not cross the composite await. */
async function readMetadata(source: VersionReviewSource): Promise<VersionReviewMetadata | null> {
  const header = await loadProjectDocumentSnapshotHeader(source.tileDocumentId);
  return header ? { width: header.document.width, height: header.document.height, fidelity: header.fidelity } : null;
}

async function readPreview(source: VersionReviewSource, canvas: HTMLCanvasElement | null,
  onImage: (image: ImageData) => void,
  current: () => boolean): Promise<VersionReviewPreview | null> {
  if (!current()) return null;
  let metadata: VersionReviewMetadata | null;
  let original: Awaited<ReturnType<typeof loadOriginalVersionPreview>> = null;
  try {
    if (isOriginalVersionSource(source)) {
      original = await loadOriginalVersionPreview(source);
      metadata = original ? { width: original.sourceWidth, height: original.sourceHeight, fidelity: 'original' } : null;
    } else metadata = await readMetadata(source);
  }
  catch { return current() ? { status: 'corrupt' } : null; }
  if (!current()) return null;
  if (!metadata) return { status: 'missing' };
  if (!Number.isSafeInteger(metadata.width) || metadata.width <= 0
    || !Number.isSafeInteger(metadata.height) || metadata.height <= 0) return { status: 'corrupt' };
  if ((source.width !== undefined && source.width !== metadata.width)
    || (source.height !== undefined && source.height !== metadata.height)
    || (source.fidelity !== undefined && source.fidelity !== metadata.fidelity)) return { status: 'corrupt', metadata };
  if (!admittedVersionReviewDimensions(metadata.width, metadata.height)) return { status: 'oversize', metadata };
  const fitted = original ?? await loadProjectDocumentFittedComposite(source.tileDocumentId, VERSION_REVIEW_PREVIEW_EDGE);
  if (!current()) return null;
  if (!fitted) return { status: 'missing', metadata };
  if (fitted.sourceWidth !== metadata.width || fitted.sourceHeight !== metadata.height) {
    return { status: 'corrupt', metadata };
  }
  const size = fittedVersionReviewSize(metadata.width, metadata.height);
  const { pixels } = fitted;
  if (pixels.width !== size.width || pixels.height !== size.height
    || pixels.data.byteLength !== size.width * size.height * 4) return { status: 'corrupt', metadata };
  if (!admittedVersionReviewBuffer(pixels.data.buffer.byteLength, size.width, size.height)) return { status: 'oversize', metadata };
  if (!canvas) return { status: 'display-unavailable', metadata };
  try {
    const clamped = new Uint8ClampedArray(pixels.data);
    const image = typeof ImageData === 'function'
      ? new ImageData(clamped, size.width, size.height)
      : ({ data: clamped, width: size.width, height: size.height } as ImageData);
    if (!paintCanvasImage(canvas, image)) return { status: 'display-unavailable', metadata };
    onImage(image);
    return { status: 'ready', metadata };
  } catch {
    if (!current()) return null;
    clearCanvas(canvas);
    return { status: 'display-unavailable', metadata };
  }
}

/** Two fitted canvases retain display pixels; the serialized task retains at most one full composite. */
export function useVersionReviewPreviews({ target, current, prepare }: VersionReviewBodyProps) {
  const owner = useRef<Reader | null>(null);
  const headCanvas = useRef<HTMLCanvasElement>(null);
  const versionCanvas = useRef<HTMLCanvasElement>(null);
  const [presentation, setPresentation] = useState<Presentation>(() => ({
    chosen: target.versions[0], head: { status: 'loading' }, version: { status: 'loading' }, busy: true,
  }));

  const active = (reader: Reader) => reader.active && owner.current === reader && current();
  const pump = (reader: Reader) => {
    if (!active(reader) || reader.running) return;
    reader.running = true;
    prepare(async () => {
      try {
        if (!active(reader)) return;
        if (!reader.head) {
          const head = await readPreview(
            target.head,
            headCanvas.current,
            image => { reader.headImage = image; },
            () => active(reader),
          );
          reader.head = head;
          if (!head || !active(reader)) return;
          setPresentation(value => ({ ...value, head }));
        }
        while (active(reader)) {
          const choice = reader.requested;
          const generation = reader.generation;
          const exact = () => active(reader) && reader.generation === generation;
          const preview = await readPreview(
            choice,
            versionCanvas.current,
            image => { if (reader.generation === generation) reader.versionImage = image; },
            exact,
          );
          if (!active(reader)) return;
          if (reader.generation !== generation) continue;
          if (preview) setPresentation(value => ({ ...value, chosen: choice, version: preview, busy: false }));
          return;
        }
      } finally { reader.running = false; }
    });
  };
  useLayoutEffect(() => {
    const reader: Reader = {
      active: true, running: false, requested: target.versions[0], generation: 0,
      head: null, headImage: null, versionImage: null,
    };
    owner.current = reader;
    setPresentation({ chosen: reader.requested, head: { status: 'loading' }, version: { status: 'loading' }, busy: true });
    const head = headCanvas.current;
    const version = versionCanvas.current;
    clearCanvas(head); clearCanvas(version);
    pump(reader);
    return () => {
      reader.active = false;
      reader.headImage = null;
      reader.versionImage = null;
      if (owner.current === reader) owner.current = null;
      clearCanvas(head); clearCanvas(version);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Target and its visit-bound ports are immutable; pump's render closure must not restart a saved-source read.
  }, [target, current, prepare]);

  const choose = (id: string) => {
    const reader = owner.current;
    const choice = target.versions.find(version => version.id === id);
    if (!reader || !choice || choice.id === reader.requested.id || !active(reader)) return;
    reader.requested = choice;
    reader.generation += 1;
    reader.versionImage = null;
    clearCanvas(versionCanvas.current);
    setPresentation(value => ({ ...value, chosen: choice, version: { status: 'loading' }, busy: true }));
    pump(reader);
  };
  const repaint = () => {
    const reader = owner.current;
    if (!reader || !active(reader)) return;
    if (reader.headImage) paintCanvasImage(headCanvas.current, reader.headImage);
    if (reader.versionImage) paintCanvasImage(versionCanvas.current, reader.versionImage);
  };
  return { ...presentation, choose, repaint, headCanvas, versionCanvas };
}
