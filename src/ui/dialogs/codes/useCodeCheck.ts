import { useEffect, useState } from 'react';

import { codeProblem, type CodeProblem } from '@/lib/codes/codeProblem';
import type { RgbaImage } from '@/lib/codes/codeReader';
import { buildCode, type BuiltCode, type CodePlace } from '@/lib/codes/codeVector';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { renderVectorToPixels } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import type { VectorCodeSpec } from '@/model/VectorCode';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { codeCorners, codeWidth, isCutOff } from './codePlace';

const SAMPLE_EDGE = 512;
/** The check waits until the hand rests this long. */
const REST_MS = 120;

/** A small copy of the photo as it is without `layer`, for its colors and for what shows between the dots. Null until it is read. */
export function usePhotoWithout(document: Document, layer: Layer | null): RgbaImage | null {
  const source = useCanvasActions()?.smallPhotoSource;
  const [copy, setCopy] = useState<RgbaImage | null>(null);
  useEffect(() => {
    const { abort, signal } = abortable();
    const read = async () => {
      if (!layer) return useEditorStore.getState().resourceBridge?.captureCompositeSampleAsync?.(SAMPLE_EDGE, signal);
      const photo = source?.();
      await photo?.caughtUp?.(signal);
      const rest = { ...document, layers: document.layers.filter(({ id }) => id !== layer.id), revision: nextTransientRenderRevision(0) };
      return signal.aborted ? null : photo?.renderer.captureCompositeSample?.(rest, SAMPLE_EDGE);
    };
    // Without a copy the window offers no colors of the photo and leaves it out of the check.
    void read().catch(() => null).then((read) => {
      if (read && !signal.aborted) setCopy({ width: read.width, height: read.height, data: new Uint8ClampedArray(read.data) });
    });
    return abort;
  }, [document, layer, source]);
  return copy;
}

function abortable() {
  const controller = new AbortController();
  return { abort: () => controller.abort(), signal: controller.signal };
}

/** Takes the kept code off the photo while it is changed, because the one that is being made stands there. */
export function useLayerOffPhoto(document: Document, layer: Layer | null): void {
  const show = useCanvasActions()?.previewTransientDocument;
  useEffect(() => {
    if (!layer?.visible || !show) return undefined;
    const ownerToken = createId('code-off-photo');
    const shown = show({
      affectedEffectNodeIds: [], kind: 'show', ownerToken, presentation: { announceCleared: '', announceShown: '', visualLabel: '' }, sourceDocument: document,
      previewDocument: { ...document, layers: document.layers.map((other) => (other.id === layer.id ? { ...other, visible: false } : other)) },
    });
    return shown.code === 'shown' ? () => { show({ kind: 'clear', leaseToken: shown.leaseToken, ownerToken }); } : undefined;
  }, [document, layer, show]);
}

/** The part of the photo under the code, at the size the code is read at. */
function photoBeneath(photo: RgbaImage, document: Document, corners: ReturnType<typeof codeCorners>, width: number, height: number): RgbaImage {
  const [start, right, , down] = corners, data = new Uint8ClampedArray(width * height * 4);
  const src = photo.data, pw = photo.width, ph = photo.height, maxX = pw - 1, maxY = ph - 1;
  const rx = right.x - start.x, ry = right.y - start.y, dx = down.x - start.x, dy = down.y - start.y;
  const sx = pw / document.width, sy = ph / document.height;
  for (let row = 0; row < height; row += 1) {
    const along = (row + 0.5) / height;
    const baseX = start.x + dx * along, baseY = start.y + dy * along;
    const dstRow = row * width * 4;
    for (let column = 0; column < width; column += 1) {
      const across = (column + 0.5) / width;
      const px = Math.floor((baseX + rx * across) * sx);
      const py = Math.floor((baseY + ry * across) * sy);
      const cx = px < 0 ? 0 : px > maxX ? maxX : px;
      const cy = py < 0 ? 0 : py > maxY ? maxY : py;
      const from = (cy * pw + cx) * 4;
      const to = dstRow + column * 4;
      data[to] = src[from]!;
      data[to + 1] = src[from + 1]!;
      data[to + 2] = src[from + 2]!;
      data[to + 3] = src[from + 3]!;
    }
  }
  return { width, height, data };
}

/** Reads the code back the way it will stand on the photo and says what would keep it from being scanned; null for nothing. */
export function readCodeProblem(made: BuiltCode, spec: VectorCodeSpec, place: CodePlace, layer: Layer | null, document: Document, photo: RgbaImage | null): CodeProblem | null {
  const { tall } = made, corners = codeCorners(place, tall, layer), width = codeWidth(corners);
  // As many pixels as it has on the photo, but no more than reading it takes.
  const across = Math.round(Math.min(width, Math.max(360, made.dots * 4), 1600));
  const down = Math.round(across * tall);
  return codeProblem({
    spec, built: made, width, dpi: document.dpi, cutOff: isCutOff(corners, document),
    room: Math.min(document.width, document.height / tall),
    drawn: () => {
      const drawn = buildCode(spec, { x: 0, y: 0, w: across })!;
      return { width: across, height: down, data: renderVectorToPixels(drawn.content, across, down) };
    },
    beneath: photo && !spec.backgroundEnabled ? photoBeneath(photo, document, corners, across, down) : null,
  });
}

/** `readCodeProblem` whenever the hand rests; undefined while the code has not been looked at. */
export function useCodeProblem(made: BuiltCode | null, spec: VectorCodeSpec, place: CodePlace, layer: Layer | null, document: Document, photo: RgbaImage | null): CodeProblem | null | undefined {
  const [found, setFound] = useState<CodeProblem | null | undefined>(undefined);
  useEffect(() => {
    if (!made) { setFound(undefined); return undefined; }
    const timer = window.setTimeout(() => { setFound(readCodeProblem(made, spec, place, layer, document, photo)); }, REST_MS);
    return () => window.clearTimeout(timer);
  }, [document, layer, made, photo, place, spec]);
  return found;
}
