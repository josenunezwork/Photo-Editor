/** Runs in the closed window of svgInElectron.ts: draws an SVG with the app's own code for logos. As the picture of an image element it runs no script and fetches nothing. */
import { withPageAroundDrawing } from '@/lib/image/svgPage';
import { drawSvgPicture, parseSvgText, sizedSvgText, SVG_NAMESPACE } from '@/lib/image/svgPicture';
import { countNoun } from '@/lib/shell/copyFormat';

import { MOST_SVG_PIXELS, MOST_SVG_SIDE, PLAIN_SVG_SIDE, type SvgAsked, type SvgDrawn } from './svgFrames';

/** So long a side tells the shape of the page to a hundred thousandth. */
const FINE = 100_000, ENDLESS = 'It repeats its parts without end, or has more of them than can be drawn.', XLINK = 'http://www.w3.org/1999/xlink';
const OUTSIDE = /url\(\s*(?!["']?\s*(?:#|data:))|@import/giu;

function leadsOut(one: Element): boolean {
  const link = one.localName === 'a' ? null : one.getAttribute('href') ?? one.getAttributeNS(XLINK, 'href') ?? one.getAttribute('src');
  return !!link?.trim() && !/^\s*(?:#|data:)/iu.test(link);
}
/** What the file asks for from outside of itself: pictures, styles and fonts, from the net or from the disk. */
function outsideOf(page: Document): number {
  let many = 0;
  for (const one of page.querySelectorAll('*')) {
    many += Number(leadsOut(one));
    for (const { value } of one.attributes) many += value.match(OUTSIDE)?.length ?? 0;
    if (one.localName === 'style') many += one.textContent?.match(OUTSIDE)?.length ?? 0;
  }
  return many;
}
function notesOf(page: Document): string[] {
  const many = outsideOf(page), notes: string[] = [];
  if (many) notes.push(`It asks for ${countNoun(many, 'thing')} from outside of its file, such as a picture or a font. Nothing was fetched, so ${many === 1 ? 'that is' : 'they are'} missing in the picture.`);
  if (page.querySelector('text')) notes.push('Its words are set in the fonts of this Mac: one that is not here is replaced by another.');
  return notes;
}
/** Drawing programs write the names of folders and people into attributes and elements of their own. In the place of a picture from outside the browser would draw a torn page. */
function cleaned(page: Document): string {
  const notes: ChildNode[] = [], walk = page.createTreeWalker(page, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_PROCESSING_INSTRUCTION);
  while (walk.nextNode()) notes.push(walk.currentNode as ChildNode);
  for (const one of notes) one.remove();
  for (const one of page.querySelectorAll('*')) {
    if (one !== page.documentElement && (leadsOut(one) || one.namespaceURI !== SVG_NAMESPACE ? !one.closest('foreignObject') : ['metadata', 'title', 'desc', 'script'].includes(one.localName))) { one.remove(); continue; }
    for (const { localName, name, namespaceURI } of [...one.attributes]) if (/^(?:on|data-|aria-)/iu.test(name) || (namespaceURI !== null && ![XLINK, 'http://www.w3.org/XML/1998/namespace', 'http://www.w3.org/2000/xmlns/'].includes(namespaceURI))) one.removeAttributeNS(namespaceURI, localName);
  }
  page.doctype?.remove();
  return new XMLSerializer().serializeToString(page);
}

async function draw({ text, width }: SvgAsked): Promise<SvgDrawn> {
  const page = parseSvgText(text);
  if (!page) return { why: 'It is no SVG that can be read.' };
  const notes = notesOf(page), clean = cleaned(page);
  let whole = clean, sized = sizedSvgText(clean, FINE);
  if (sized === null) {
    // It says no size of its own, or it is too much.
    const around = await withPageAroundDrawing(clean).catch(() => undefined);
    if (around === null) return { why: ['It draws nothing that can be seen.', ...notes].join(' ') };
    if (around === undefined) return { why: ENDLESS };
    whole = around.text;
    sized = sizedSvgText(whole, FINE);
  }
  const root = sized === null ? null : parseSvgText(sized)?.documentElement, wide = Number(root?.getAttribute('width')), high = Number(root?.getAttribute('height'));
  if (!(wide > 0 && high > 0)) return { why: ENDLESS };
  const side = width === null ? PLAIN_SVG_SIDE : Math.round((width * Math.max(wide, high)) / wide), other = Math.round((side * Math.min(wide, high)) / Math.max(wide, high));
  if (side > MOST_SVG_SIDE || side * other > MOST_SVG_PIXELS) return { why: `It would be ${wide >= high ? `${side} wide and ${other}` : `${other} wide and ${side}`} high, which is too large to be drawn: the longer side may have ${MOST_SVG_SIDE} pixels, and all of it ${MOST_SVG_PIXELS / 1_000_000} million.` };
  const drawn = await drawSvgPicture(whole, side);
  if (!drawn) return { why: 'It asks for a size that it may not have.' };
  const data = new Uint8Array(drawn.data.buffer, drawn.data.byteOffset, drawn.data.byteLength);
  let isSeen = false;
  for (let at = 3; at < data.length && !isSeen; at += 4) isSeen = data[at] !== 0;
  return isSeen ? { width: drawn.width, height: drawn.height, data, notes, clean } : { why: ['It draws nothing that can be seen.', ...notes].join(' ') };
}

(globalThis as unknown as { drawSvg: (asked: SvgAsked) => Promise<SvgDrawn> }).drawSvg = (asked) => draw(asked).catch((error: unknown): SvgDrawn => ({ why: error instanceof RangeError ? ENDLESS : 'It cannot be drawn.' }));
