import { useEditorStore } from '@/state/editorStore';
import { noteAskAreaPointPick, askAreaPickPoints } from './askAreaHideCover';
import { readAskAreaPhoto } from './askAreaPhotoRead';
import { refineAskMarkedArea, resolveActiveAskArea } from './askAreaState';

/** Large enough that a figure of a twentieth of the photo still shows what it wears. */
const LOOK_EDGE = 2048;
/** Marks narrowed to what Recolor takes on a person: the garments clicked. */
const pieces = new WeakSet<Float32Array>();
export const isAskAreaPersonPiece = (mask: Float32Array | null): boolean => mask !== null && pieces.has(mask);

/** The garment at each of `points` on the open photo as one mark, or null where no person wears one. */
export async function askAreaPersonPiece(points: readonly Readonly<{ x: number; y: number }>[], signal: AbortSignal): Promise<Float32Array | null> {
  const doc = useEditorStore.getState().document;
  if (!doc || points.length === 0) return null;
  const { width, height } = doc, photo = await readAskAreaPhoto({ documentId: doc.id, revision: doc.revision }, LOOK_EDGE, () => null);
  if (!photo || signal.aborted) return null;
  const { personScope } = await import('@/ui/canvas/agent/partner/creativePartnerPersonRecolor');
  const across = photo.width / width, down = photo.height / height;
  const empty = new Uint8Array(photo.width * photo.height), data = new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength);
  const scope = await personScope({ width: photo.width, height: photo.height, data }, empty, points.map(({ x, y }) => ({ x: x * across, y: y * down })), null, signal);
  if (!scope || scope === 'who' || !scope.piece.some(value => value > 127)) return null;
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const gy = Math.max(0, Math.min(photo.height - 1, (y + 0.5) * down - 0.5)), y0 = Math.floor(gy), y1 = Math.min(photo.height - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < width; x++) {
      const gx = Math.max(0, Math.min(photo.width - 1, (x + 0.5) * across - 0.5)), x0 = Math.floor(gx), x1 = Math.min(photo.width - 1, x0 + 1), fx = gx - x0;
      const at = (row: number, column: number) => scope.piece[row * photo.width + column]!;
      mask[y * width + x] = ((at(y0, x0) * (1 - fx) + at(y0, x1) * fx) * (1 - fy) + (at(y1, x0) * (1 - fx) + at(y1, x1) * fx) * fy) / 255;
    }
  }
  pieces.add(mask);
  return mask;
}

/** Recolor was chosen for the mark: on a person its outline draws in to the clothes that were clicked. */
export async function showAskAreaPersonPiece(): Promise<void> {
  const doc = useEditorStore.getState().document, mark = resolveActiveAskArea(doc), from = mark.source === 'ask' ? mark.featheredMask : null;
  const points = askAreaPickPoints(from);
  if (!doc || !from || points.length === 0 || isAskAreaPersonPiece(from)) return;
  const piece = await askAreaPersonPiece(points, new AbortController().signal).catch(() => null);
  if (piece) refineAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: doc.width, height: doc.height }, from, noteAskAreaPointPick(piece, points));
}
