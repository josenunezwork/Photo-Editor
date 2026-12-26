/**
 * "Place on the whole photo instead": one run's choice for text recorded on a part of the photo (the product) that
 * this run can't find. It rewrites the compiled plan for the run in memory; the saved automation never changes.
 */
import type { RecordedBindingV1, RecordedDocumentStepV1 } from './recordedAutomationTypes';
import { isTextOnPartV1, RECORDED_GLYPH_WIDTH, RECORDED_MAX_TEXT_PX, type RecordedCompiledPlanV1 } from './recordedCompile';
import { placeAnchoredV1 } from './recordedGeneralize';

/** The gap kept to the photo's edges when the recorded place, read against the photo, would cross one. */
const EDGE = 0.04;

type Size = Readonly<{ width: number; height: number }>;

/** The text steps placed on a part of the photo: the ones the choice moves. Empty: there is nothing to offer. */
export function recordedTextOnPartStepIdsV1(plan: RecordedCompiledPlanV1): readonly string[] {
  return plan.documentSteps.filter(isTextOnPartV1).map((entry) => entry.stepId);
}

/** Moves a line of `size` so it stays `EDGE` inside `length`; one that cannot fit starts at the edge gap and is held as too large. */
const inside = (at: number, size: number, length: number, edge: number) => Math.max(edge, Math.min(at, length - edge - size));

function onPhoto(entry: RecordedDocumentStepV1, photo: Size, keepFont: boolean): RecordedBindingV1 {
  const { binding, placed, step } = entry;
  if (binding.kind === 'relative-box') return { ...binding, of: 'canvas' };
  if (binding.kind !== 'anchor' || step.type !== 'add-text-layer') return binding;
  const lines = step.text.content.split('\n'), recorded = step.text.fontSize ?? 24;
  const words = placed?.box ?? { width: Math.max(1, ...lines.map((line) => line.length)) * recorded * RECORDED_GLYPH_WIDTH, height: recorded * 1.25 * lines.length };
  const scale = Math.min(RECORDED_MAX_TEXT_PX / recorded, keepFont ? 1 : (binding.size * photo.width) / words.width);
  const width = words.width * scale, height = words.height * scale;
  const sized = { ...binding, of: 'canvas' as const, size: width / photo.width };
  const at = placeAnchoredV1(sized, { x: 0, y: 0, ...photo });
  const edge = EDGE * Math.min(photo.width, photo.height);
  return { ...sized, size: binding.size,
    offsetX: binding.offsetX + (inside(at.x, width, photo.width, edge) - at.x) / photo.width,
    offsetY: binding.offsetY + (inside(at.y, height, photo.height, edge) - at.y) / photo.height };
}

/**
 * The plan with text on a part placed on the whole photo: the same anchor and the same fraction of the width, read
 * against the photo's frame, and pulled inside its edges ("under the product" becomes the foot of the photo).
 */
export function recordedOnWholePhotoV1(plan: RecordedCompiledPlanV1, photo: Size): RecordedCompiledPlanV1 {
  if (!(photo.width > 0) || !(photo.height > 0) || !plan.documentSteps.some(isTextOnPartV1)) return plan;
  return { ...plan, documentSteps: plan.documentSteps.map((entry) => isTextOnPartV1(entry)
    ? { ...entry, step: withoutRecordedPlace(entry.step), binding: onPhoto(entry, photo, plan.pinnedTextStepIds?.includes(entry.stepId) === true) } : entry) };
}

/** Its recorded place was beside a part, so it says nothing of the frame it moves to. */
function withoutRecordedPlace(step: RecordedDocumentStepV1['step']): RecordedDocumentStepV1['step'] {
  if (step.type !== 'add-text-layer') return step;
  const { position: _position, ...text } = step.text;
  return { ...step, text };
}
