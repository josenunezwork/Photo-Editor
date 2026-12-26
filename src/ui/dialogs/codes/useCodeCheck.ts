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
  const limit = (value: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(value)));
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const across = (column + 0.5) / width, along = (row + 0.5) / height;
      const x = start.x + (right.x - start.x) * across + (down.x - start.x) * along, y = start.y + (right.y - start.y) * across + (down.y - start.y) * along;
      const from = (limit((y * photo.height) / document.height, photo.height) * photo.width + limit((x * photo.width) / document.width, photo.width)) * 4;
      data.set(photo.data.subarray(from, from + 4), (row * width + column) * 4);
    }
  }
  return { width, height, data };
}

/**
 * Reads the code back the way it will stand on the photo and says what would keep it from being scanned: null for nothing,
 * undefined while it has not been looked at.
 */
export function useCodeProblem(made: BuiltCode | null, spec: VectorCodeSpec, place: CodePlace, layer: Layer | null, document: Document, photo: RgbaImage | null): CodeProblem | null | undefined {
  const [found, setFound] = useState<CodeProblem | null | undefined>(undefined);
  useEffect(() => {
    if (!made) { setFound(undefined); return undefined; }
    const timer = window.setTimeout(() => {
      const { tall } = made, corners = codeCorners(place, tall, layer), width = codeWidth(corners);
      // As many pixels as it has on the photo, but no more than reading it takes.
      const across = Math.round(Math.min(width, Math.max(360, made.dots * 4), 1600));
      const drawn = buildCode(spec, { x: 0, y: 0, w: across })!, down = Math.round(across * tall);
      setFound(codeProblem({
        spec, built: made, width, dpi: document.dpi, cutOff: isCutOff(corners, document),
        room: Math.min(document.width, document.height / tall),
        drawn: { width: across, height: down, data: renderVectorToPixels(drawn.content, across, down) },
        beneath: photo && !spec.backgroundEnabled ? photoBeneath(photo, document, corners, across, down) : null,
      }));
    }, REST_MS);
    return () => window.clearTimeout(timer);
  }, [document, layer, made, photo, place, spec]);
  return found;
}
