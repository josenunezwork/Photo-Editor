/** Words of a text layer drawn anew after they changed. Only when the old words, drawn the same way, look like the picture the file holds: then the font, the size and the place are known, not guessed. */
import type { KitFolder } from './folder';
import { cut, readColor, type Picture } from './pictures';

export interface Wording { readonly old: string; readonly now: string; readonly font: string; readonly size: number; readonly runs: readonly { readonly length: number; readonly color: string }[]; readonly align: 'left' | 'center' | 'right' }

/** 'TimesNewRomanPS-BoldMT' → Times New Roman, bold. Slanted and other cuts are not drawn here. */
function familyOf(font: string): { family: string; bold: boolean } | null {
  const [name = '', cutName = ''] = font.replace(/(?:PS)?MT$/u, '').split('-');
  if (cutName && !/^(?:Bold|Regular|Roman)$/iu.test(cutName)) return null;
  return { family: name.replace(/PS$/u, '').replace(/(?<=[a-z])(?=[A-Z])/gu, ' '), bold: /bold/iu.test(cutName) };
}

/** 1 when both are painted in the same places, whatever their color. */
function likeness(one: Picture, other: Picture): number {
  const width = Math.min(one.width, other.width), height = Math.min(one.height, other.height);
  let best = 0;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    let both = 0, all = 0;
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const a = one.data[(y * one.width + x) * 4 + 3]!, b = other.data[((y + dy) * other.width + x + dx) * 4 + 3]!;
      both += Math.min(a, b); all += Math.max(a, b);
    }
    best = Math.max(best, all ? both / all : 0);
  }
  return best;
}

export function wordsDrawnAnew(letters: KitFolder['letters'], stored: Picture, { align, font, now, old, runs, size }: Wording): Picture | null {
  const known = familyOf(font);
  if (!known || size < 4 || size > 4000 || /\n/u.test(old + now) || !now.trim() || !old.trim()) return null;
  const how = { size, color: runs[0]!.color, font: known.family, bold: known.bold }, before = letters(old, how), after = before && letters(now, how);
  if (!before || !after) return null;
  const was = cut(stored), ink = cut(before), next = cut(after), room = 2 + size * 0.03;
  if (Math.abs(ink.width - was.width) > room || Math.abs(ink.height - was.height) > room || likeness(ink, was) < 0.75) return null;
  // Each run of words begins where the ink of all words before it ends.
  let said = runs[0]!.length;
  for (const { color, length } of runs.slice(1)) {
    const until = now.slice(0, said).trimEnd(), ahead = until ? letters(until, how) : null, from = ahead ? cut(ahead) : null, start = from ? from.left + from.width - next.left : 0, [r, g, b] = readColor(color);
    for (let y = 0; y < next.height; y += 1) for (let x = Math.max(0, start); x < next.width; x += 1) next.data.set([r, g, b], (y * next.width + x) * 4);
    said += length;
  }
  const grown = next.left + next.width - ink.left - ink.width;
  return { ...next, left: Math.round(next.left + was.left - ink.left - (align === 'left' ? 0 : align === 'right' ? grown : grown / 2)), top: next.top + was.top - ink.top };
}
