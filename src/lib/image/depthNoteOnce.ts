/** The sentence `imageImportNoteCopy.reducedTo8Bit` writes, found inside a joined warning. */
const DEPTH_NOTE = /This \d+-bit(?: HDR)? image was reduced to 8 bits per channel for editing\./u;
const said = new Set<string>();

/**
 * Someone working in 16-bit files opens them all day: each depth is said once a session, and every other note
 * (a smaller copy, a left-out page) still shows each time. Call it only when the notice is about to show.
 */
export function withoutRepeatedDepthNote(warning: string | null): string | null {
  const note = warning ? DEPTH_NOTE.exec(warning)?.[0] : undefined;
  if (!warning || !note) return warning;
  if (!said.has(note)) {
    said.add(note);
    return warning;
  }
  return warning.replace(note, '').replace(/ {2,}/gu, ' ').trim() || null;
}
