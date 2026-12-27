import type { HandFault, HandLightFrom } from '@/lib/hand/contract';
import { strokePicked } from '@/lib/hand/pickPlace';
import type { OfferedPlace } from '@/lib/hand/placesStain';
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

/** The places in the open photo that `what` could be meant by, looked for on this device; null when the photo cannot be read now. */
export async function findNumberedPlaces(what: HandFault, signal: AbortSignal): Promise<readonly OfferedPlace[] | null> {
  const canvas = openCanvas(''), look = await canvas?.look(undefined, signal);
  canvas?.release();
  const found = look && await handCanvasPorts.offer!(what, look, signal);
  if (!found) return null;
  const best = Math.max(0, ...found.map((one) => one.score));
  return found.filter((one) => one.score >= NEAR_BEST * best && (what !== 'stain' || one.score >= LEAST_STAIN));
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
