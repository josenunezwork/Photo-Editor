import { create } from 'zustand';
import { readMeasuredPhotoCorrection, type MeasuredPhotoCorrection } from '@/lib/automation/agent/creativePartner/measuredPhotoCorrection';
import type { AskSetBackgroundFillIntent, AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';

/**
 * A fix the person pressed in Check Consistency, on its way to Ask beside that project, which drafts it on exactly
 * these photos. `requestAskSetFix` takes only a bounded light and color correction for each photo, one background or
 * framing change, or a whole match (`photoFills`: both, each photo its own), and refuses anything else an intent can carry (words, matching, engine work). Session only; the
 * newest press replaces one no Ask took.
 */
export interface AskSetFixRequest {
  readonly projectId: string;
  readonly refIds: readonly string[];
  readonly intent: AskSetCompiledIntent;
  /** Optional plain note about photos kept as-is or left for a second press, shown alongside Ask's draft reply. */
  readonly note?: string;
}

export const useAskSetFixStore = create<{ readonly pending: AskSetFixRequest | null }>(() => ({ pending: null }));

/** One Ask set's limit (MAX_ASK_SET_PHOTOS), held here so opening the check loads none of Ask. */
export const MAX_FIX_PHOTOS = 300;
const MAX_FRAME_EDGE = 4096;

const within = (value: number, low: number, high: number) => Number.isFinite(value) && value >= low && value <= high;
function boundedFill({ rgb, margin, frameSize }: AskSetBackgroundFillIntent): boolean {
  return rgb.length === 3 && rgb.every(channel => Number.isInteger(channel) && within(channel, 0, 255)) && within(margin, 0, 0.45)
    && (!frameSize || [frameSize.width, frameSize.height].every(edge => Number.isInteger(edge) && within(edge, 1, MAX_FRAME_EDGE)));
}

export function requestAskSetFix({ projectId, refIds, intent, note }: AskSetFixRequest): boolean {
  const { originalText, summaryLabel, backgroundFill, photoOperations, photoFills } = intent;
  if (intent.engineStepWords !== null || intent.directAdjustmentWords !== null || intent.toneMatch !== 'none' || intent.referenceLook !== null
    || intent.reuseCurrentLook || intent.reusedOperations?.length || intent.subjectFilter !== 'all'
    || !refIds.length || refIds.length > MAX_FIX_PHOTOS || (photoFills ? backgroundFill !== null : (backgroundFill === null) === (photoOperations === undefined))
    || (backgroundFill && !boundedFill(backgroundFill))) return false;
  const measured: Record<string, MeasuredPhotoCorrection> = {}, fills: Record<string, AskSetBackgroundFillIntent> = {};
  if (photoFills) for (const refId of refIds) {
    const fill = photoFills[refId];
    if (fill ? !boundedFill(fill) : !photoOperations?.[refId]) return false;
    if (fill) fills[refId] = fill;
  }
  if (photoOperations) for (const refId of refIds) {
    // A photo of a whole match may need a background or framing alone.
    if (photoFills?.[refId] && !photoOperations[refId]) continue;
    const correction = readMeasuredPhotoCorrection(photoOperations[refId]);
    if (!correction) return false;
    measured[refId] = correction;
  }
  useAskSetFixStore.setState({ pending: { projectId, refIds: [...refIds], intent: {
    originalText, summaryLabel, scope: 'selection', subjectFilter: 'all', backgroundFill, toneMatch: 'none',
    referenceLook: null, directAdjustmentWords: null, engineStepWords: null, ...(photoOperations ? { photoOperations: measured } : {}), ...(photoFills ? { photoFills: fills } : {}),
  }, ...(note ? { note } : {}) } });
  return true;
}

/** Taken once, by the Ask seated beside that project. */
export function takeAskSetFix(projectId: string): AskSetFixRequest | null {
  const { pending } = useAskSetFixStore.getState();
  if (pending?.projectId !== projectId) return null;
  useAskSetFixStore.setState({ pending: null });
  return pending;
}

export function cancelAskSetFix(): void { useAskSetFixStore.setState({ pending: null }); }
