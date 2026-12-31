import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readTakeBackFollowUp } from '@/lib/command/steps/takeBackFollowUp';

/**
 * Splits a compound post-Keep undo (e.g. "undo that and try cooler") into its undo prefix
 * and replacement direction so Ask can undo the Keep and draft the replacement on the preimage.
 */
export function splitKeepUndoPrefix(text: string): Readonly<{ undoText: string; followUpText: string | null }> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const match = /^(undo(?: that| it| last)?|go back|step back)\s*(?:,?\s+(?:and|then)\s+|,\s+)(.+)$/iu.exec(trimmed);
  if (!match) return null;
  const undoText = match[1]!.trim();
  const rawFollowUp = match[2]!.trim();
  if (!rawFollowUp) return null;
  const followUpText = rawFollowUp.replace(/^try(?:\s+to)?\s+/iu, '').trim() || rawFollowUp;
  return { undoText, followUpText };
}

/**
 * "Undo", "change it back", "undo that and try cooler": Undo pressed in words. Like the press, it must meet a stroke that
 * is not yet in History while it is pending: that is how a Keep's Undo tells the person's own stroke from the Keep and refuses.
 */
export const isUndoInWords = (text: string): boolean => creativeAssignmentFollowUpV1(text)?.kind === 'undo'
  || readTakeBackFollowUp(text)?.kind === 'take-back' || splitKeepUndoPrefix(text) !== null;
