/**
 * Whether the fonts a CSS family list asks for are really there. `document.fonts.check` cannot say: it answers true
 * for any family the page has not declared with @font-face, installed or not. Import-free: lazy chunks share it.
 */

/** The platform's own interface fonts: naming one asks for whatever the device has, so it is always there. */
const PLATFORM_FAMILIES = new Set(['system-ui', '-apple-system', 'blinkmacsystemfont', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded']);
const LAST_RESORT_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'math', 'emoji', 'fangsong']);

/** An unquoted CSS keyword the browser always answers with some font. Quoted, the same word names a font. */
export function isGenericFontFamily(family: string): boolean {
  const name = family.trim().toLowerCase();
  return PLATFORM_FAMILIES.has(name) || LAST_RESORT_FAMILIES.has(name);
}

/** The list's families exactly as written, quotes and escapes kept, so each can go back into a font shorthand. */
function splitFamilies(list: string): string[] {
  const families: string[] = [];
  let current = '';
  let quote = '';
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i]!;
    if (ch === ',' && !quote) { families.push(current); current = ''; continue; }
    current += ch;
    if (ch === '\\') { i += 1; current += list[i] ?? ''; continue; }
    if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch;
  }
  families.push(current);
  return families.map(family => family.trim()).filter(Boolean);
}

let probe: CanvasRenderingContext2D | null = null;
/** A string's size in `font`: its width, and the font's own line box, which tells a symbol font without these letters apart. */
function measure(font: string): string {
  probe ??= document.createElement('canvas').getContext('2d');
  if (!probe) throw new Error('No 2D canvas context to look for a font.');
  probe.font = font;
  const size = probe.measureText('mmwWMiIl10 @&gQ');
  return [size.width, size.fontBoundingBoxAscent, size.fontBoundingBoxDescent].join();
}

/** A missing family draws exactly as the fallback behind it, for both fallbacks; no real font equals both. */
function drawsAsItself(family: string): boolean {
  return ['serif', 'monospace'].some(fallback => measure(`72px ${family}, ${fallback}`) !== measure(`72px ${fallback}`));
}

/**
 * True when the list asks for a font the device has: a named family that is there, or a platform font. A closing
 * `sans-serif` or `serif` counts only in a list that names no font: pickers and imports add one to every name, so
 * `"Acme", sans-serif` without Acme is a substitute, not the font that was asked for.
 */
export function fontFamilyListIsThere(list: string, isThere: (family: string) => boolean): boolean {
  const families = splitFamilies(list);
  const named = families.filter(family => !isGenericFontFamily(family));
  if (named.length === 0) return families.length > 0;
  return families.some(family => PLATFORM_FAMILIES.has(family.toLowerCase())) || named.some(isThere);
}

/** Families found so far, for the page fonts they were found with. Misses are not kept: the font may be installed next. */
const found = new Set<string>();
let foundWith = '';

/**
 * Private: a canvas ignores a font it cannot parse and keeps the last one, so an invalid name would measure as some
 * other font. `pageFontIsReady` asks `document.fonts.check` first, which throws for such a name.
 */
function pageFontFamilyIsThere(family: string): boolean {
  const pageFonts = Array.from(document.fonts, face => `${face.family}:${face.status}`).join('\n');
  if (pageFonts !== foundWith) { found.clear(); foundWith = pageFonts; }
  if (found.has(family)) return true;
  const there = drawsAsItself(family);
  if (there) found.add(family);
  return there;
}

/**
 * True when `text` can be drawn now in the font `font` asks for: no declared page font is still loading, and
 * `families` (the list inside `font`) is really there. Throws, like `check`, when `font` is not a valid shorthand.
 */
export function pageFontIsReady(font: string, families: string, text?: string): boolean {
  return document.fonts.check(font, text) && fontFamilyListIsThere(families, pageFontFamilyIsThere);
}

/**
 * The family that draws a list whose first font this device does not have, as the list writes it; null when the first
 * one is there, or is a page font still on its way. Empty when nothing in the list is there but the browser's own choice.
 */
export function missingFontSubstitute(list: string): string | null {
  const [asked, ...rest] = splitFamilies(list);
  if (!asked || isGenericFontFamily(asked)) return null;
  const bare = (family: string) => family.replace(/^["']|["']$/g, '').toLowerCase();
  try {
    if (Array.from(document.fonts).some(face => bare(face.family) === bare(asked))) return null;
    if (pageFontFamilyIsThere(asked)) return null;
    return rest.find(family => isGenericFontFamily(family) || pageFontFamilyIsThere(family)) ?? '';
  } catch {
    return null;
  }
}

type TextFonts = { readonly fontFamily: string; readonly runs?: ReadonlyArray<{ readonly style: { readonly fontFamily?: string } }> };

const fontListsOf = (text: TextFonts) => [...new Set([text.fontFamily, ...(text.runs ?? []).map(run => run.style.fontFamily ?? text.fontFamily)])];

/** The families that draw these lists now, one for each: the first that is there, as a browser chooses. */
const drawingFamilies = (lists: readonly string[]) => lists
  .map(list => splitFamilies(list).find(family => isGenericFontFamily(family) || pageFontFamilyIsThere(family)) ?? '').join('\n');

/** What drew each text in this window. A changed text is a new object, so an entry never outlives its letters. */
const drawnWith = new WeakMap<TextFonts, string>();

/**
 * Called where a text becomes pixels. The first drawing counts: a later one of the same text may only be for a preview,
 * after its font has gone, while the layer still shows the first.
 */
export function rememberTextFonts(text: TextFonts): void {
  if (drawnWith.has(text)) return;
  try { drawnWith.set(text, drawingFamilies(fontListsOf(text))); } catch { /* Nothing can tell: textFontsAreThere goes by the names. */ }
}

/** For a text that came with its pixels, from a file: the font it asks for first is there, or its list names a platform font. */
function firstFontIsThere(list: string): boolean {
  const families = splitFamilies(list);
  const asked = families.find(family => !isGenericFontFamily(family));
  return fontFamilyListIsThere(list, family => family === asked && pageFontFamilyIsThere(family));
}

/**
 * Whether drawing these words again gives the letters they were made with. In another font the words would change without
 * a word, so what only changes the size of a text stretches its pixels instead. What counts is the font that drew them,
 * not the one asked for: words made here in a font this device never had are this device's own letters, and stay sharp.
 * True where nothing can tell.
 */
export function textFontsAreThere(text: TextFonts): boolean {
  if (typeof document === 'undefined' || !document.fonts) return true;
  const lists = fontListsOf(text), drawn = drawnWith.get(text);
  try { return drawn === undefined ? lists.every(firstFontIsThere) : drawn === drawingFamilies(lists); } catch { return true; }
}
