import type { HandFault, HandLightFrom } from '@/lib/hand/contract';
import { lightSeen } from '@/lib/hand/lightSeen';
import { shrunk } from '@/lib/hand/patch';
import { strokePicked } from '@/lib/hand/pickPlace';
import { findStains, type OfferedPlace } from '@/lib/hand/placesStain';
import type { HandPoint } from '@/lib/hand/snapPath';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { openHandCanvas } from './handCanvas';
import { handCanvasPort } from './handCanvasPort';
import { handCanvasPorts } from './handCanvasPorts';

/** A person sees at once which place is meant: what the finder is far less sure of than of the best one only stands in the way. */
const NEAR_BEST = 0.35, LEAST_STAIN = 0.2;

const openCanvas = (name: string) => {
  const port = handCanvasPort();
  return port && openHandCanvas(port, { name, strokeName: () => name, presentation: { announceShown: '', announceCleared: '', visualLabel: name } }, handCanvasPorts, () => undefined);
};

/** A found place, and for a missing shadow the side its thing is lit from. */
export interface NumberedPlace { readonly place: OfferedPlace; readonly lightFrom: HandLightFrom }

/** The places in the open photo that `what` could be meant by, looked for on this device; null when the photo cannot be read now. */
export async function findNumberedPlaces(what: HandFault, signal: AbortSignal): Promise<readonly NumberedPlace[] | null> {
  const canvas = openCanvas(''), look = await canvas?.look(undefined, signal);
  canvas?.release();
  const found = look && await handCanvasPorts.offer!(what, look, signal);
  if (!found) return null;
  const { seen: { box: [, , across], size: [width, height] }, pixels: data } = look, k = width / across;
  const lightOf = (place: OfferedPlace) => lightSeen({ width, height, data }, place.outline.map((p) => ({ x: p.x * k, y: p.y * k })));
  const best = Math.max(0, ...found.map((one) => one.score));
  return found.filter((one) => one.score >= NEAR_BEST * best && (what !== 'stain' || one.score >= LEAST_STAIN)).map((place) => ({ place, lightFrom: what === 'missing shadow' ? lightOf(place) : 'above' }));
}

/** The picture a pointed place is looked for in, and how much of it around the point, as in `offerPlaces`. */
const LOOKED = 1000, AROUND = 0.2;

/** The stain a person points at, which has no number yet; null when no rim runs around that point. */
export async function findPointedStain(at: HandPoint, signal: AbortSignal): Promise<OfferedPlace | null> {
  const canvas = openCanvas(''), look = await canvas?.look(undefined, signal);
  canvas?.release();
  if (!look || signal.aborted) return null;
  const { seen: { box: [, , across], size: [width, height] }, pixels: data } = look, k = Math.max(1, Math.max(width, height) / LOOKED), long = Math.max(width, height) / k, half = Math.round(long * AROUND);
  const all = shrunk({ width, height, data }, { x: 0, y: 0, w: width, h: height }, k), size = across / all.width, px = at.x / size, py = at.y / size, x = Math.max(0, Math.round(px - half)), y = Math.max(0, Math.round(py - half));
  const piece = shrunk(all, { x, y, w: Math.min(all.width - x, 2 * half), h: Math.min(all.height - y, 2 * half) }, 1), [found] = findStains(piece, { x: px - x, y: py - y }, long);
  return found && found.score >= LEAST_STAIN ? { ...found, soft: found.soft * size, outline: found.outline.map((p) => ({ x: (p.x + x) * size, y: (p.y + y) * size })) } : null;
}

/** How a click on a place is to be done: `size` counts presses of Larger, or below nothing of Smaller. */
export interface NumberedMend { readonly place: OfferedPlace; readonly size: number; readonly lightFrom: HandLightFrom }

/** Mends one place, as one step in History. Null when nothing changed. */
export async function mendNumberedPlace(what: HandFault, { place, size, lightFrom }: NumberedMend, name: string, signal: AbortSignal): Promise<Command | null> {
  const photo = useEditorStore.getState().document, canvas = photo && openCanvas(name);
  if (!photo || !canvas) return null;
  const n = place.outline.length, mx = place.outline.reduce((sum, p) => sum + p.x, 0) / n, my = place.outline.reduce((sum, p) => sum + p.y, 0) / n, by = 1.15 ** size, foot = what === 'missing shadow';
  const own = { ...place, outline: place.outline.map((p) => ({ x: mx + (p.x - mx) * by, y: foot ? p.y : my + (p.y - my) * by })) };
  const picked = strokePicked([own], { what, pick: 1, ...(foot ? { lightFrom } : {}) }, photo);
  const played = 'wrong' in picked ? null : await canvas.play({ strokes: [picked.stroke] }, signal);
  const command = played && !('wrong' in played) && played.shown && !signal.aborted ? canvas.keep() : null;
  if (!command) canvas.release();
  return command;
}
