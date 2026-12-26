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
