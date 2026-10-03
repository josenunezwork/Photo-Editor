import { useLayoutEffect, useRef, useState } from 'react';
import { loadProjectDocumentComposite, loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import {
  admittedVersionReviewBuffer, admittedVersionReviewDimensions, fittedVersionReviewSize,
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
}
function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (canvas) { canvas.width = 0; canvas.height = 0; }
}

/** Return scalar metadata so the native header's document graph does not cross the composite await. */
async function readMetadata(source: VersionReviewSource): Promise<VersionReviewMetadata | null> {
  const header = await loadProjectDocumentSnapshotHeader(source.tileDocumentId);
  return header ? { width: header.document.width, height: header.document.height, fidelity: header.fidelity } : null;
}

async function readPreview(source: VersionReviewSource, canvas: HTMLCanvasElement | null,
  current: () => boolean): Promise<VersionReviewPreview | null> {
  if (!current()) return null;
  let metadata: VersionReviewMetadata | null;
  try { metadata = await readMetadata(source); }
  catch { return current() ? { status: 'corrupt' } : null; }
  if (!current()) return null;
  if (!metadata) return { status: 'missing' };
  if (!Number.isSafeInteger(metadata.width) || metadata.width <= 0
    || !Number.isSafeInteger(metadata.height) || metadata.height <= 0) return { status: 'corrupt' };
  if ((source.width !== undefined && source.width !== metadata.width)
    || (source.height !== undefined && source.height !== metadata.height)
    || (source.fidelity !== undefined && source.fidelity !== metadata.fidelity)) return { status: 'corrupt', metadata };
  if (!admittedVersionReviewDimensions(metadata.width, metadata.height)) return { status: 'oversize', metadata };
  const pixels = await loadProjectDocumentComposite(source.tileDocumentId);
  if (!current()) return null;
  if (!pixels) return { status: 'missing', metadata };
  if (pixels.width !== metadata.width || pixels.height !== metadata.height
    || pixels.data.byteLength !== metadata.width * metadata.height * 4) return { status: 'corrupt', metadata };
  if (!admittedVersionReviewBuffer(pixels.data.buffer.byteLength, metadata.width, metadata.height)) return { status: 'oversize', metadata };
  if (!canvas || typeof createImageBitmap !== 'function') return { status: 'display-unavailable', metadata };
  const size = fittedVersionReviewSize(metadata.width, metadata.height);
  let bitmap: ImageBitmap | null = null;
  try {
    const image = new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height);
    bitmap = await createImageBitmap(image, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' });
    if (!current()) return null;
    if (bitmap.width !== size.width || bitmap.height !== size.height) return { status: 'display-unavailable', metadata };
    canvas.width = size.width; canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) { clearCanvas(canvas); return { status: 'display-unavailable', metadata }; }
    context.drawImage(bitmap, 0, 0);
    return { status: 'ready', metadata };
  } catch {
    if (!current()) return null;
    clearCanvas(canvas);
    return { status: 'display-unavailable', metadata };
  } finally { bitmap?.close(); }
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
          const head = await readPreview(target.head, headCanvas.current, () => active(reader));
          reader.head = head;
          if (!head || !active(reader)) return;
          setPresentation(value => ({ ...value, head }));
        }
        while (active(reader)) {
          const choice = reader.requested;
          const generation = reader.generation;
          const exact = () => active(reader) && reader.generation === generation;
          const preview = await readPreview(choice, versionCanvas.current, exact);
          if (!active(reader)) return;
          if (reader.generation !== generation) continue;
          if (preview) setPresentation(value => ({ ...value, chosen: choice, version: preview, busy: false }));
          return;
        }
      } finally { reader.running = false; }
    });
  };
  useLayoutEffect(() => {
    const reader: Reader = { active: true, running: false, requested: target.versions[0], generation: 0, head: null };
    owner.current = reader;
    setPresentation({ chosen: reader.requested, head: { status: 'loading' }, version: { status: 'loading' }, busy: true });
    const head = headCanvas.current;
    const version = versionCanvas.current;
    clearCanvas(head); clearCanvas(version);
    pump(reader);
    return () => {
      reader.active = false;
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
    clearCanvas(versionCanvas.current);
    setPresentation(value => ({ ...value, chosen: choice, version: { status: 'loading' }, busy: true }));
    pump(reader);
  };
  return { ...presentation, choose, headCanvas, versionCanvas };
}
