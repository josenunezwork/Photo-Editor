import { lookAtPerson, type PersonWish, type PiecePoint } from '@/lib/automation/agent/creativePartner/regions/personPieces';
import { askPreparationWorkerClient } from './askPreparationWorkerClient';

export type PersonPhoto = Readonly<{ width: number; height: number; data: Uint8Array }>;
/** `who`: words alone do not say whose clothes, or which; the person has to click. */
export type PersonScope = Readonly<{ piece: Uint8Array; pieces: readonly Uint8Array[]; keepOut: Uint8Array }> | 'who' | null;

/**
 * What a recolor may touch on a photo with a person: the garments at `points`, the garment or hair the words name, or
 * the brushed `mark`, always without skin and, for clothes, without hair. Null where nobody is: Recolor then works as on
 * any other thing. Everything happens on this device, in workers; the model came with the app.
 */
export async function personScope(
  photo: PersonPhoto, mark: Uint8Array | null, points: readonly PiecePoint[], wish: PersonWish | null, signal: AbortSignal,
): Promise<PersonScope> {
  if (typeof Worker === 'undefined') return null;
  const { runPeopleClassesWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  const look = (point: PiecePoint | null) => lookAtPerson(photo, point, runPeopleClassesWorker, signal).catch(() => null);
  // Hair is named, never clicked: a mark only says whose. Clothes are named only without a mark.
  const named = wish !== null && (wish === 'hair' || !mark);
  const places: readonly (PiecePoint | null)[] = named ? [points[0] ?? middleOf(mark, photo)] : points.length > 0 ? points : [middleOf(mark, photo)];
  const pieces: Uint8Array[] = [];
  let keepOut: Uint8Array | null = null;
  for (const place of places) {
    const view = await look(place);
    if (signal.aborted) return null;
    if (!view) continue;
    if (named && !place && view.several) return 'who';
    const cut = await askPreparationWorkerClient.cutPersonPiece(photo, view, named ? wish : 'pointed', signal);
    if (!cut) return null;
    if (cut.piece && points.length + Number(named) > 0) pieces.push(cut.piece);
    keepOut = keepOut ? strongest(keepOut, cut.keepOut) : cut.keepOut;
  }
  if (!keepOut) return null;
  if (pieces.length > 0) {
    const piece = pieces.slice(1).reduce(strongest, pieces[0]!.slice());
    // A shoe the model calls body was clicked: what was clicked is not held back by the look at another piece.
    if (points.length > 1) for (let i = 0; i < piece.length; i++) if (piece[i]! > 127) keepOut[i] = Math.min(keepOut[i]!, 255 - piece[i]!);
    return { piece, pieces, keepOut };
  }
  return mark && !named ? { piece: mark.map((value, i) => Math.min(value, 255 - keepOut[i]!)), pieces: [], keepOut } : 'who';
}

/** Hair wishes other than a color (“darker”): the hair alone, soft at its edges. */
export async function personHair(photo: PersonPhoto, signal: AbortSignal): Promise<Uint8Array | null> {
  const scope = await personScope(photo, null, [], 'hair', signal);
  return scope && scope !== 'who' ? scope.piece : null;
}

function strongest(a: Uint8Array, b: Uint8Array): Uint8Array {
  for (let i = 0; i < a.length; i++) if (b[i]! > a[i]!) a[i] = b[i]!;
  return a;
}

/** A place inside the mark: the marked pixel nearest its middle. */
function middleOf(mark: Uint8Array | null, { width }: PersonPhoto): PiecePoint | null {
  if (!mark) return null;
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < mark.length; i += 7) if (mark[i]! > 127) { n++; sx += i % width; sy += Math.floor(i / width); }
  if (!n) return null;
  let best = Infinity, at: PiecePoint | null = null;
  for (let i = 0; i < mark.length; i += 7) {
    if (mark[i]! <= 127) continue;
    const x = i % width, y = Math.floor(i / width), away = (x - sx / n) ** 2 + (y - sy / n) ** 2;
    if (away < best) { best = away; at = { x, y }; }
  }
  return at;
}

/** Captures full-size composite pixels from `renderer` without altering selection state. */
export async function capturePersonSample(
  renderer: Readonly<{
    captureCompositeSample(doc: unknown, maxEdge: number): PersonPhoto | null;
    captureCompositeSampleAsync?(doc: unknown, maxEdge: number, signal?: AbortSignal): Promise<PersonPhoto | null>;
  }>,
  sourceDocument: unknown, width: number, height: number, signal: AbortSignal,
): Promise<PersonPhoto | null> {
  const maxEdge = Math.max(width, height);
  const sample = typeof renderer.captureCompositeSampleAsync === 'function'
    ? await renderer.captureCompositeSampleAsync(sourceDocument, maxEdge, signal) : renderer.captureCompositeSample(sourceDocument, maxEdge);
  return sample?.width === width && sample.height === height ? sample : null;
}
