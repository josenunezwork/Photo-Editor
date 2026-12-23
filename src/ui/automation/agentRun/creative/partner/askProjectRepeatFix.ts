/**
 * The repeat offered after a person Keeps an Ask fix on a project photo a run held: the same request, drafted on the
 * other photos of that run still held for the same reason. Pure: it plans and starts nothing. An engine-made fix
 * returns a consent plan, because repeating it sends each photo and may cost money; the caller must take that through
 * the image engine's existing sharing choice and spend prompt before anything is sent.
 */
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';

/** The fix the person kept, as Ask's reusable look holds it. */
export interface AskProjectKeptRequest {
  /** The person's own words for the kept fix. */
  readonly words: string;
  /** Who made the kept result: this device, or the image engine. */
  readonly madeBy: 'device' | 'engine';
  /** The fix was tied to an area the person marked on that photo, which no other photo has. */
  readonly markedArea?: boolean;
}

/** A photo of the run the person has not settled yet, and why the run held it. */
export interface AskProjectHeldPhoto {
  readonly refId: string;
  readonly reason: ContextHoldReason;
}

export interface AskProjectRepeatInput {
  readonly projectId: string;
  readonly jobId: string;
  readonly kept: AskProjectKeptRequest | null;
  /** The photo the fix was kept on; it is never repeated on itself. */
  readonly keptRefId: string;
  /** Why the run held the kept photo. */
  readonly reason: ContextHoldReason;
  readonly held: readonly AskProjectHeldPhoto[];
  /** The image engine's estimate for one photo, when it has one. */
  readonly perPhotoCostMicros?: number | null;
}

interface AskProjectRepeatTarget {
  readonly projectId: string;
  readonly jobId: string;
  readonly reason: ContextHoldReason;
  readonly words: string;
  readonly refIds: readonly string[];
  readonly count: number;
}

/** Drafts on these photos on the device, with no prompt. Nothing is kept until the person keeps. */
export interface AskProjectRepeatSetPlan extends AskProjectRepeatTarget {
  readonly kind: 'set';
  readonly needsConsent: false;
  /** The exact on-device change, when it was measured rather than asked for in words (Check Consistency). */
  readonly intent?: AskSetCompiledIntent;
}

/** Nothing may start until the person accepts the engine's sharing choice and spend prompt for `count` photos. */
export interface AskProjectRepeatConsentPlan extends AskProjectRepeatTarget {
  readonly kind: 'needs-consent';
  readonly needsConsent: true;
  /** Estimated cost of all `count` photos, in micros; null when the engine has no estimate. */
  readonly total: number | null;
}

export type AskProjectRepeatPlan = AskProjectRepeatSetPlan | AskProjectRepeatConsentPlan;

/**
 * The plan, or null when there is nothing to repeat: no kept words, a marked-area fix, a hold the run could not
 * explain (two unexplained holds are not known to share a reason), or no other photo held for this reason.
 */
export function askProjectRepeatFix(input: AskProjectRepeatInput): AskProjectRepeatPlan | null {
  const { projectId, jobId, kept, keptRefId, reason, held } = input;
  const words = kept?.words.trim() ?? '';
  if (!kept || !words || kept.markedArea || reason === 'unknown') return null;
  const refIds = [...new Set(held.filter(photo => photo.reason === reason && photo.refId !== keptRefId).map(photo => photo.refId))];
  if (refIds.length === 0) return null;
  const target = { projectId, jobId, reason, words, refIds: Object.freeze(refIds), count: refIds.length };
  if (kept.madeBy === 'device') return Object.freeze({ ...target, kind: 'set', needsConsent: false });
  const perPhoto = input.perPhotoCostMicros;
  const total = typeof perPhoto === 'number' && Number.isFinite(perPhoto) && perPhoto >= 0 ? perPhoto * refIds.length : null;
  return Object.freeze({ ...target, kind: 'needs-consent', needsConsent: true, total });
}
