import { attachHistoryRecordedWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { horizonAngle } from '@/tools/cropGeometry';
import { useCropSession } from '@/tools/cropSession';
import { straightenTenths } from '@/tools/sureStraighten';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recolorTogether } from '@/ui/panels/color/recolorTogether';

import { findSizeLines, isSizeLineLocked, makeSizeLine, rebuildSizeLine, type Point } from './makeSizeLine';
import { useMeasureStore, type PhotoScale, type SizeLineStyle } from './measureStore';
import { formatPixelLength, formatRealLength, isPixelLengthLabel, lineLengthAndAngle, parseRealLength } from './measureUnits';

function attachSizeLineStyleWitness(before: Document, style: SizeLineStyle): void {
  const { document: after, history } = useEditorStore.getState();
  const command = history.undoStack.at(-1);
  if (!after || !command || after === before) return;
  attachHistoryRecordedWitnessV1(command, { kind: 'size-line-style', ends: style.ends, ink: style.ink }, before, after);
}

interface RestyleOutcome {
  readonly ok: boolean;
  readonly skippedLocked: number;
}

function restyleSizeLinesDetailed(style: SizeLineStyle): RestyleOutcome {
  const state = useEditorStore.getState();
  const document = state.document;
  if (!document) return { ok: true, skippedLocked: 0 };
  const lines = findSizeLines(document);
  if (lines.length === 0) return { ok: true, skippedLocked: 0 };

  const maxTextureSize = state.resourceBridge?.maxTextureSize ?? Infinity;
  const updated = new Map<string, Layer>();
  const growths = new Map<string, ShapeLayerGrowth>();
  let skippedLocked = 0;

  for (const live of lines) {
    if (live.style.ends === style.ends && live.style.ink === style.ink) continue;
    if (isSizeLineLocked(document, live.pair)) {
      skippedLocked += 1;
      continue;
    }
    const rebuilt = rebuildSizeLine(document, live, { style }, maxTextureSize);
    if (!rebuilt) continue;
    updated.set(live.pair.shape.id, rebuilt.shape);
    updated.set(live.pair.text.id, rebuilt.text);
    if (rebuilt.growth) growths.set(live.pair.shape.id, rebuilt.growth);
  }
  if (updated.size === 0) return { ok: true, skippedLocked };
  const ok = recolorTogether('Change size line style', document, updated, growths.size > 0 ? growths : null);
  if (ok) attachSizeLineStyleWitness(document, style);
  return { ok, skippedLocked };
}

/**
 * Applies one SizeLineStyle to every unlocked live size line on the current photo in a single History step,
 * so changing the style in one place keeps the entire photo consistent and one Undo restores all of them.
 */
export function restyleAllSizeLines(style: SizeLineStyle): boolean {
  return restyleSizeLinesDetailed(style).ok;
}

/**
 * Restyles every unlocked live size line on the current photo in one step, persisting the style for future photos
 * only when the restyle succeeds (so UI buttons and storage never desync on memory refusal).
 */
export function changeSizeLineStyle(partial: Partial<SizeLineStyle>): boolean {
  const store = useMeasureStore.getState();
  const documentId = useEditorStore.getState().document?.id ?? null;
  const next: SizeLineStyle = { ...store.style, ...partial };
  const { ok, skippedLocked } = restyleSizeLinesDetailed(next);
  if (!ok) {
    store.setRefusal('Not enough memory to restyle size lines.', documentId);
    return false;
  }
  store.setStyle(next);
  store.setRefusal(skippedLocked > 0 ? 'Locked size lines were not changed.' : null, documentId);
  return true;
}

/** Applies a saved recorded automation's size-line style to future photos and all unlocked live size lines on the open photo. */
export function applyRecordedSizeLineStyle(automation: Pick<RecordedAutomationV1, 'steps'>): boolean {
  const step = [...automation.steps].reverse().find((candidate) => candidate.kind === 'size-line-style' && candidate.status !== 'cannot-repeat');
  if (!step || step.kind !== 'size-line-style') return false;
  return changeSizeLineStyle(step.literal);
}

/** Sets the current photo's real-world scale from a typed length ("60 cm", "24 1/2 in", "61,5 cm"). */
export function applyTypedRealLength(typed: string): boolean {
  const document = useEditorStore.getState().document;
  const measure = useMeasureStore.getState();
  const ownLine = measure.line && document && measure.line.documentId === document.id ? measure.line : null;
  if (!document || !ownLine) return false;
  const measured = lineLengthAndAngle(ownLine.start, ownLine.end);
  if (measured.pixels < 1) return false;
  const real = parseRealLength(typed, measure.unit);
  if (!real) {
    measure.setRefusal('Type a length, like 60 cm or 24 1/2 in.', document.id);
    return false;
  }
  measure.setScale({ documentId: document.id, unitsPerPixel: real.value / measured.pixels, unit: real.unit });
  measure.setRefusal(null);
  return true;
}

/** Opens Crop preview turned to level or plumb the currently measured line; Apply keeps, Cancel leaves nothing. */
export function straightenByActiveLine(startCropPreview?: CanvasActions['startCropPreview']): boolean {
  const state = useEditorStore.getState();
  const document = state.document;
  const measure = useMeasureStore.getState();
  const ownLine = measure.line && document && measure.line.documentId === document.id ? measure.line : null;
  if (!document || !ownLine) return false;

  const angle = (straightenTenths(horizonAngle(0, ownLine.start, ownLine.end)) * Math.PI) / 1800;
  if (angle === 0) {
    measure.setRefusal('This line is already straight.', document.id);
    return false;
  }
  measure.setRefusal(null);
  // The same way in as Straighten: the box keeps the photo's own shape and stays inside it; Keep applies, Cancel leaves nothing.
  useCropSession.setState({ custom: false, flipped: false, constrain: true, turnTo: angle });
  state.updateToolOptions({ cropAspectRatio: 'original' });
  state.setActiveTool('crop');
  if (!startCropPreview?.('canvas', undefined, true, false)) {
    useCropSession.setState({ turnTo: null });
    state.setActiveTool('measure');
    return false;
  }
  measure.setLine(null);
  return true;
}

/**
 * Adds the currently measured line to the photo as live Size layers in one History step.
 * If the person typed a real length in "This line is" and clicked Add as Size straight away, applies that scale first.
 */
export function addActiveLineAsSize(locale?: string, pendingTypedLength?: string): boolean {
  if (pendingTypedLength?.trim() && !applyTypedRealLength(pendingTypedLength)) return false;

  const state = useEditorStore.getState();
  const document = state.document;
  const measure = useMeasureStore.getState();
  const ownLine = measure.line && document && measure.line.documentId === document.id ? measure.line : null;
  if (!document || !ownLine) return false;

  const measured = lineLengthAndAngle(ownLine.start, ownLine.end);
  const scale = measure.scales[document.id] ?? null;
  const label = scale
    ? formatRealLength({ value: measured.pixels * scale.unitsPerPixel, unit: scale.unit }, locale)
    : formatPixelLength(measured.pixels, locale);
  const made = makeSizeLine(
    document,
    ownLine.start,
    ownLine.end,
    label,
    measure.style,
    state.resourceBridge?.maxTextureSize ?? Infinity,
    ownLine.standoff !== undefined ? { standoff: ownLine.standoff } : undefined,
  );
  if (!made) {
    measure.setRefusal('This line is too short for a size.', document.id);
    return false;
  }
  // Select the group (like Badges) so Move carries the whole size line and Delete removes it cleanly.
  if (state.addShapeWithWords(made, 'Add size', made.group.id)) {
    attachSizeLineStyleWitness(document, measure.style);
    measure.setLine(null);
    measure.setRefusal(null);
    return true;
  }
  return false;
}

/**
 * Moves an end (or standoff) of an existing unlocked live Size line in one History step.
 * When `updateLabel` is true (default, for end moves) and a scale is set, recalculates the number in real units;
 * for standoff slides (`updateLabel: false`), preserves the existing label (including hand-edited text).
 */
export function moveSizeLine(
  groupId: string,
  nextStart: Point,
  nextEnd: Point,
  nextStandoff: number,
  scale: PhotoScale | null,
  locale?: string,
  label = 'Move size line',
  options?: { readonly updateLabel?: boolean },
): boolean {
  const state = useEditorStore.getState();
  const document = state.document;
  if (!document) return false;
  const live = findSizeLines(document).find((candidate) => candidate.pair.group.id === groupId);
  if (!live || isSizeLineLocked(document, live.pair)) return false;

  const pixels = Math.hypot(nextEnd.x - nextStart.x, nextEnd.y - nextStart.y);
  if (pixels < 2) return false;

  const nextLabel = options?.updateLabel === false
    ? live.label
    : scale
      ? formatRealLength({ value: pixels * scale.unitsPerPixel, unit: scale.unit }, locale)
      : isPixelLengthLabel(live.label)
        ? formatPixelLength(pixels, locale)
        : live.label;

  const rebuilt = rebuildSizeLine(
    document,
    live,
    { measureStart: nextStart, measureEnd: nextEnd, standoff: nextStandoff, label: nextLabel },
    state.resourceBridge?.maxTextureSize ?? Infinity,
  );
  if (!rebuilt) return false;

  const updated = new Map<string, Layer>([
    [live.pair.shape.id, rebuilt.shape],
    [live.pair.text.id, rebuilt.text],
  ]);
  return recolorTogether(label, document, updated, rebuilt.growth);
}
