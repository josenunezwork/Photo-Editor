/** Runs in the closed window of svgInElectron.ts: draws an SVG with the app's own code for logos. As the picture of an image element it runs no script and fetches nothing. */
import { withPageAroundDrawing } from '@/lib/image/svgPage';
import { drawSvgPicture, parseSvgText, sizedSvgText, SVG_NAMESPACE } from '@/lib/image/svgPicture';
import { countNoun } from '@/lib/shell/copyFormat';

import { MOST_CLEAN_LETTERS, MOST_SVG_PIXELS, MOST_SVG_SIDE, PLAIN_SVG_SIDE, type SvgAsked, type SvgDrawn } from './svgFrames';

/** So long a side tells the shape of the page to a hundred thousandth. */
const FINE = 100_000, ENDLESS = 'It repeats its parts without end, or has more of them than can be drawn.', XLINK = 'http://www.w3.org/1999/xlink';
const OUTSIDE = /url\((?!\s*["']?\s*(?:#|data:))|@import/giu;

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
  if (page.querySelector('foreignObject')) notes.push('A part of it that is a web page, or holds what Illustrator alone reads, was left out, and the rest is drawn.');
  if (many) notes.push(`It asks for ${countNoun(many, 'thing')} from outside of its file, such as a picture or a font. Nothing was fetched, so ${many === 1 ? 'that is' : 'they are'} missing in the picture.`);
  if (page.querySelector('text')) notes.push('Its words are set in the fonts of this Mac: one that is not here is replaced by another.');
  return notes;
}
/** What a picture inside of a picture may come to: so deep, and so many pixels. */
const MOST_DEEP = 3, TAKEN_OUT = 'A picture inside of it cannot be read, or is too large, and was left out.';
/** What a `data:` link holds: its type, and its bytes. */
function heldIn(link: string): { readonly type: string; readonly text: () => string } | null {
  const comma = link.indexOf(','), head = link.slice(5, comma).toLowerCase(), body = link.slice(comma + 1);
  if (comma < 0) return null;
  const read = (): string => { const open = body.includes('%') ? decodeURIComponent(body) : body; return head.endsWith(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(open.replace(/\s/gu, '')), (one) => one.charCodeAt(0))) : open; };
  return { type: head.split(';')[0]!.trim(), text: read };
}
/** A picture that lies in the file, drawn anew: the camera, the place and whatever else was noted in it are gone, and it stands as it did. Null where that cannot be done. */
async function withoutNotes(link: string, deep: number, left: { pixels: number }): Promise<string | null> {
  const held = heldIn(link);
  if (!held) return null;
  if (held.type.startsWith('image/svg')) {
    const page = deep < MOST_DEEP ? parseSvgText(held.text()) : null;
    if (!page) return null;
    await clean(page, left, deep + 1);
    return asLink(new Blob([new XMLSerializer().serializeToString(page)], { type: 'image/svg+xml' }));
  }
  const image = new Image();
  image.src = link;
  await image.decode().catch(() => undefined);
  const { naturalHeight: height, naturalWidth: width } = image;
  if (!width || !height || width * height > left.pixels) return null;
  left.pixels -= width * height;
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.drawImage(image, 0, 0);
  // A photo in PNG would be many times as large.
  return asLink(await canvas.convertToBlob(/^image\/jpe?g$/u.test(held.type) ? { type: 'image/jpeg', quality: 0.95 } : /^image\/(?:webp|avif)$/u.test(held.type) ? { type: 'image/webp', quality: 0.95 } : { type: 'image/png' }));
}
const asLink = (held: Blob): Promise<string> => new Promise((done, fail) => { const reader = new FileReader(); reader.onload = () => { done(String(reader.result)); }; reader.onerror = () => { fail(new Error('It cannot be read.')); }; reader.readAsDataURL(held); });
const isLeftOut = (one: Element): boolean => leadsOut(one) || (one.namespaceURI !== SVG_NAMESPACE) || ['metadata', 'title', 'desc', 'script', 'foreignObject'].includes(one.localName);
const INNER = /url\(\s*(["']?)data:image\/[^)]*\)/giu;
/** It names a place, and what stands after it counts where there is nothing. */
const PLACE = /url\((?!\s*["']?\s*(?:#|data:))[^)]*\)/giu;
/**
 * Drawing programs write the names of folders and people into attributes and elements of their own. In the place of a picture from outside the browser would draw a torn page, and with a web page
 * inside it gives no picture away at all. A link to click on does nothing in a picture, and can name a folder of this Mac. Says whether a picture that lies in the file had to go.
 */
async function clean(page: Document, left: { pixels: number } | null, deep = 0): Promise<boolean> {
  const notes: ChildNode[] = [], walk = page.createTreeWalker(page, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_PROCESSING_INSTRUCTION), made = new Map<string, string | null>();
  let isLess = false;
  while (walk.nextNode()) notes.push(walk.currentNode as ChildNode);
  for (const one of notes) one.remove();
  for (const one of page.querySelectorAll('*')) {
    if (one !== page.documentElement && isLeftOut(one)) { one.remove(); continue; }
    if (!one.isConnected) continue;
    for (const { localName, name, namespaceURI, value } of [...one.attributes]) {
      if (/^(?:on|data-|aria-|xml:base$|ping$|download$)/iu.test(name) || (one.localName === 'a' && localName === 'href') || /^\s*file:/iu.test(value) || (namespaceURI !== null && ![XLINK, 'http://www.w3.org/XML/1998/namespace', 'http://www.w3.org/2000/xmlns/'].includes(namespaceURI))) one.removeAttributeNS(namespaceURI, localName);
      else if (localName === 'href' && /^\s*data:/iu.test(value)) {
        if (!left) continue;
        if (!made.has(value)) made.set(value, await withoutNotes(value.trim(), deep, left).catch(() => null));
        const link = made.get(value);
        if (link) one.setAttributeNS(namespaceURI, name, link); else { one.remove(); isLess = true; }
      } else {
        const less = value.replace(INNER, 'none'), own = less.replace(PLACE, 'url(#)');
        isLess ||= less !== value;
        if (own !== value) one.setAttributeNS(namespaceURI, name, own);
      }
    }
    if (one.localName === 'style' && one.textContent) {
      const own = one.textContent.replace(/\/\*[\s\S]*?\*\//gu, ''), less = own.replace(INNER, 'none');
      isLess ||= less !== own;
      one.textContent = less.replace(PLACE, 'url(#)').replace(/@import[^;]*;?/giu, '');
    }
  }
  page.doctype?.remove();
  return isLess;
}

async function draw({ isClean, text, width }: SvgAsked): Promise<SvgDrawn> {
  const page = parseSvgText(text);
  if (!page) return { why: 'It is no SVG that can be read.' };
  const notes = notesOf(page);
  if (await clean(page, isClean ? null : { pixels: MOST_SVG_PIXELS })) notes.push(TAKEN_OUT);
  const own = new XMLSerializer().serializeToString(page);
  if (own.length > MOST_CLEAN_LETTERS) return { why: 'The photos in it are too large. Save it without them, or as a PNG.' };
  let whole = own, sized = sizedSvgText(own, FINE);
  if (sized === null) {
    // It says no size of its own, or it is too much.
    const around = await withPageAroundDrawing(own).catch(() => undefined);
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
  return isSeen ? { width: drawn.width, height: drawn.height, data, notes, clean: own } : { why: ['It draws nothing that can be seen.', ...notes].join(' ') };
}

(globalThis as unknown as { drawSvg: (asked: SvgAsked) => Promise<SvgDrawn> }).drawSvg = (asked) => draw(asked).catch((error: unknown): SvgDrawn => ({ why: error instanceof RangeError ? ENDLESS : 'It cannot be drawn.' }));
