/** Who marked a part of the photo wants only that part changed: what a program made for the open photo ends at the mark, whatever the program did. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { plainBoxText, ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { markedShare } from '@/lib/shell/markedShare';
import type { Document } from '@/model/Document';

/** `share`: for each pixel of the photo how much of it is marked, 0 to 1. */
export interface Mark { readonly width: number; readonly height: number; readonly share: Float32Array; readonly box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } }

export function markOn(document: Document | null): Mark | null {
  const share = document && markedShare(document);
  if (!share) return null;
  const { height, width } = document;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (share[p]! >= 0.5) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1; }
  return right ? { width, height, share, box: { left, top, right, bottom } } : null;
}

/** For the writer. `by`: how many times smaller the picture is that it sees. */
export const markWords = ({ box: { bottom, left, right, top } }: Mark, by = 1): string => {
  const said = (k: number): string => `[${[left, top, right, bottom].map((v) => Math.round(v / k)).join(', ')}]`;
  return `The person marked a part of the photo: [left, top, right, bottom] = ${said(1)} in its own pixels${by > 1 ? `, ${said(by)} in the small picture` : ''}. Their words are about what lies there. The app keeps everything outside the mark as it was: what you make has to lie inside it.`;
};

/** `own`: the photo as it is; without it a finished picture is a new file and no change to the photo. */
export function insideMark(result: ProgramBoxResult, { box, height, share, width }: Mark, own: Pixels | null): ProgramBoxResult {
  if (result.packed || (result.kind !== 'layer' && result.kind !== 'picture')) return result;
  const isLayer = result.kind === 'layer', data = result.bytes, left = isLayer ? result.left : 0, top = isLayer ? result.top : 0;
  // In another size it is no change to a part of this photo.
  if (!isLayer && (!own || result.width !== width || result.height !== height || own.data.length !== data.length)) return result;
  let had = false, has = false;
  for (let y = 0, at = 0; y < result.height; y += 1) for (let x = 0; x < result.width; x += 1, at += 4) {
    const u = x + left, v = y + top, by = u < 0 || v < 0 || u >= width || v >= height ? 0 : share[v * width + u]!;
    if (isLayer) {
      if (data[at + 3]! === 0) continue;
      had = true; data[at + 3] = Math.round(data[at + 3]! * by); has ||= data[at + 3]! > 0;
      continue;
    }
    const was = own!.data;
    if (data[at] === was[at] && data[at + 1] === was[at + 1] && data[at + 2] === was[at + 2] && data[at + 3] === was[at + 3]) continue;
    had = true;
    if (by >= 1) { has = true; continue; }
    const over = data[at + 3]! * by, under = was[at + 3]! * (1 - by), all = over + under;
    for (let c = 0; c < 3; c += 1) data[at + c] = all > 0 ? Math.round((data[at + c]! * over + was[at + c]! * under) / all) : was[at + c]!;
    data[at + 3] = Math.round(all); has ||= by > 0;
  }
  if (had && !has) throw new ProgramBoxError('program', `“${plainBoxText(result.name)}” changes nothing inside the part that the person marked, [${[box.left, box.top, box.right, box.bottom].join(', ')}], and nothing outside it may change.`);
  return result;
}
