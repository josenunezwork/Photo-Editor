/** The sentences `imageImportNoteCopy.reducedTo8Bit`, `rawDeveloped`, `keptAt16Bit` and `hdrLeftOut` write, found inside a joined warning. */
const DEPTH_NOTES = /This (?:\d+-bit(?: HDR)? image was reduced to 8 bits per channel for editing|camera RAW was developed to 8 bits per channel with the camera’s own white balance|photo is HDR\. .+? in normal brightness)\.|Opened in 16 bits per channel\. .+? use 8 bits\./gu;
const said = new Set<string>();

/** How many bits per channel an image had that was reduced to 8, or null. */
export function bitsBeforeReduction(warning: string | null): number | null {
  const bits = /This (\d+)-bit(?: HDR)? image was reduced to 8 bits/u.exec(warning ?? '')?.[1];
  return bits === undefined ? null : Number(bits);
}

/**
 * Someone working in 16-bit or RAW files opens them all day, and nearly every phone photo is HDR: each of these is said
 * once a session, and every other note (a smaller copy, a left-out page) still shows each time. Call it only when the
 * notice is about to show.
 */
export function withoutRepeatedDepthNote(warning: string | null): string | null {
  const fresh = warning?.replace(DEPTH_NOTES, (note) => {
    if (said.has(note)) return '';
    said.add(note);
    return note;
  });
  return fresh?.replace(/ {2,}/gu, ' ').trim() || null;
}
