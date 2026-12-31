/**
 * What the last wishes about the open photo left on their desk (askDesk/stays.ts), by the step in History that each of them made. Undo brings
 * an earlier step to the top, and with it what stood then; a change by hand puts a step on top that nothing is known of. It lives in the
 * memory of this window alone, is written nowhere, and is forgotten as soon as another photo is in front.
 */
import type { Stay } from '@/lib/automation/askDesk/stays';
import { rememberDesks } from '@/lib/automation/askFace/editBefore';
import { useEditorStore } from '@/state/editorStore';

interface Held { readonly step: WeakRef<object>; readonly photo: string; readonly stay: Stay }
/** Of so many wishes, and so much memory for all of them: the oldest go first, and one that is larger by itself does not stay. */
const MOST = 3, MOST_BYTES = 480 * 1024 * 1024;
let held: readonly Held[] = [], unhear: (() => void) | null = null;
/** Whoever reads the sentence has to know that a desk stands, too (askFace/whichAsk.ts). */
const hold = (all: readonly Held[]): void => { held = all; rememberDesks(all.flatMap(({ step }) => step.deref() ?? [])); };
export function forgetStays(): void { hold([]); unhear?.(); unhear = null; }

export function keepStay(step: object | undefined, photo: string, stay: Stay): void {
  if (!step) return;
  const all = [...held.filter((one) => one.photo === photo && one.step.deref() !== undefined && one.step.deref() !== step), { step: new WeakRef(step), photo, stay }].slice(-MOST);
  while (all.reduce((sum, one) => sum + one.stay.bytes, 0) > MOST_BYTES) all.shift();
  hold(all);
  unhear ??= useEditorStore.subscribe(({ document }) => { if (document?.id !== held[0]?.photo) forgetStays(); });
}
export const stayUnder = (step: object | undefined, photo: string | undefined): Stay | null => (step && held.find((one) => one.photo === photo && one.step.deref() === step)?.stay) ?? null;
