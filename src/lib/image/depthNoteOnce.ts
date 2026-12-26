/** The sentences `imageImportNoteCopy.reducedTo8Bit`, `rawDeveloped` and `keptAt16Bit` write, found inside a joined warning. */
const DEPTH_NOTE = /This (?:(\d+)-bit(?: HDR)? image was reduced to 8 bits per channel for editing|camera RAW was developed to 8 bits per channel with the camera’s own white balance)\.|Opened in 16 bits per channel, .+ use 8 bits\./u;
const said = new Set<string>();

/** How many bits per channel an image had that was reduced to 8, or null. */
export function bitsBeforeReduction(warning: string | null): number | null {
  const bits = DEPTH_NOTE.exec(warning ?? '')?.[1];
  return bits === undefined ? null : Number(bits);
}

/**
 * Someone working in 16-bit or RAW files opens them all day: each depth is said once a session, and every other note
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
