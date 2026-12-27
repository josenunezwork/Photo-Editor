import type { ShownBox, ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { dilate } from '@/lib/marketplace/morphology';
import { drawText, thumbnail } from '../../marketplaceBatch/contactSheet';
import { packJpeg } from '../reviewPack/picture';

type Color = readonly [number, number, number];
interface Place { readonly name: string; readonly box: ShownBox }
const CORAL: Color = [255, 92, 71], BLACK: Color = [0, 0, 0], WHITE: Color = [255, 255, 255], PAPER: Color = [236, 236, 236];
/** Pale leftovers show on this and not on white; dark ones the other way round. */
const GRAY: Color = [96, 96, 96];
/** Models see at most about this many pixels a side: a wider picture only loses detail on the way. */
const WIDE = 1540, GAP = 10, HEAD = 26;

function blank(width: number, height: number, [r, g, b]: Color): ShownPhoto {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255; }
  return { width, height, rgba };
}
function fill({ width, height, rgba }: ShownPhoto, x: number, y: number, w: number, h: number, color: Color): void {
  for (let v = Math.max(0, Math.round(y)); v < Math.min(height, y + h); v += 1) for (let u = Math.max(0, Math.round(x)); u < Math.min(width, x + w); u += 1) rgba.set(color, (v * width + u) * 4);
}
function lay(onto: ShownPhoto, piece: ShownPhoto, x: number, y: number): void {
  for (let v = 0; v < Math.min(piece.height, onto.height - y); v += 1) onto.rgba.set(piece.rgba.subarray(v * piece.width * 4, v * piece.width * 4 + Math.min(piece.width, onto.width - x) * 4), ((y + v) * onto.width + x) * 4);
}
const label = (picture: ShownPhoto, name: string, x: number, y: number): void => {
  const w = name.length * 12 + 8, left = Math.max(0, Math.min(picture.width - w, x)), top = Math.max(0, Math.min(picture.height - 22, y));
  fill(picture, left, top, w, 22, BLACK); drawText(picture, name, Math.round(left) + 5, Math.round(top) + 4, w, WHITE);
};

/** The photo within a square of `side`, enlarged where it is smaller. */
function sized(photo: ShownPhoto, width: number, height: number): ShownPhoto {
  const times = Math.max(1, Math.min(6, Math.floor(Math.min(width / photo.width, height / photo.height))));
  let large = photo;
  if (times > 1) {
    large = { width: photo.width * times, height: photo.height * times, rgba: new Uint8Array(photo.rgba.length * times * times) };
    for (let y = 0; y < large.height; y += 1) for (let x = 0; x < large.width; x += 1) { const from = (Math.floor(y / times) * photo.width + Math.floor(x / times)) * 4; large.rgba.set(photo.rgba.subarray(from, from + 4), (y * large.width + x) * 4); }
  }
  const scale = Math.min(1, width / large.width, height / large.height);
  return thumbnail(large, Math.round(Math.max(large.width, large.height) * scale));
}
function cut({ width, height, rgba }: ShownPhoto, box: ShownBox, air: number): ShownPhoto {
  const by = air * Math.max((box.right - box.left) * width, (box.bottom - box.top) * height), x0 = Math.max(0, Math.floor(box.left * width - by)), y0 = Math.max(0, Math.floor(box.top * height - by));
  const w = Math.max(8, Math.min(width, Math.ceil(box.right * width + by)) - x0), h = Math.max(8, Math.min(height, Math.ceil(box.bottom * height + by)) - y0), out = blank(w, h, PAPER);
  for (let y = 0; y < h && y0 + y < height; y += 1) out.rgba.set(rgba.subarray(((y0 + y) * width + x0) * 4, ((y0 + y) * width + Math.min(width, x0 + w)) * 4), y * w * 4);
  return out;
}
/** What the outline holds, on one color. */
function on(photo: ShownPhoto, mask: Uint8Array, color: Color): ShownPhoto {
  const out = blank(photo.width, photo.height, color);
  mask.forEach((v, i) => { if (v >= 128) out.rgba.set(photo.rgba.subarray(i * 4, i * 4 + 3), i * 4); });
  return out;
}

/** The photo with every place framed and named; the name stands in the corner of its frame. */
export function numberedPicture(photo: ShownPhoto, places: readonly Place[]): Uint8Array {
  const picture = sized(photo, 1200, 1200), out = { ...picture, rgba: picture.rgba.slice() }, { width, height } = out;
  places.forEach(({ box }) => { for (const [by, line, color] of [[0, 5, BLACK], [1, 3, CORAL]] as const) {
    const x = box.left * width + by, y = box.top * height + by, w = (box.right - box.left) * width - 2 * by, h = (box.bottom - box.top) * height - 2 * by;
    fill(out, x, y, w, line, color); fill(out, x, y + h - line, w, line, color); fill(out, x, y, line, h, color); fill(out, x + w - line, y, line, h, color);
  } });
  // Boxes often share a corner, so each name takes a place of its own along the upper side.
  places.forEach(({ name, box }, i) => label(out, name, box.left * width + 6 + (i % 3) * 26, box.top * height + 6 + Math.floor(i / 3) * 26));
  return packJpeg(out);
}

function sheet(rows: readonly (readonly { readonly title: string; readonly picture: ShownPhoto }[])[]): Uint8Array {
  const high = rows.map(row => Math.max(...row.map(({ picture }) => picture.height)) + HEAD), out = blank(WIDE, high.reduce((sum, h) => sum + h + GAP, GAP), PAPER);
  let y = GAP;
  rows.forEach((row, at) => {
    const each = (WIDE - GAP) / row.length;
    row.forEach(({ title, picture }, i) => { const x = Math.round(GAP + i * each); drawText(out, title, x, y + 4, each - GAP, BLACK); lay(out, picture, x, y + HEAD); });
    y += high[at]! + GAP;
  });
  return packJpeg(out);
}
const boxOf = (mask: Uint8Array, { width, height }: ShownPhoto): ShownBox => {
  let left = width, top = height, right = 0, bottom = 0;
  mask.forEach((v, i) => { if (v >= 128) { const x = i % width, y = (i - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  return { left: left / width, top: top / height, right: right / width, bottom: bottom / height };
};

/** The outline on its photo, the cut-out on white and on gray, and below them each doubtful place enlarged, photo beside cut-out. */
export function draftPicture(photo: ShownPhoto, mask: Uint8Array, leftOut: Uint8Array | null, places: readonly Place[]): Uint8Array {
  const { width, height } = photo, box = boxOf(mask, photo), solid = mask.map(v => Number(v >= 128)), line = dilate(solid, width, height, Math.max(2, Math.round(Math.max(width, height) / 400)));
  const seen = { ...photo, rgba: photo.rgba.slice() };
  solid.forEach((v, i) => {
    if (leftOut?.[i]) for (let c = 0; c < 3; c += 1) seen.rgba[i * 4 + c] = (seen.rgba[i * 4 + c]! + 2 * CORAL[c]!) / 3;
    else if (!v) for (let c = 0; c < 3; c += 1) seen.rgba[i * 4 + c] = line[i] ? 255 : seen.rgba[i * 4 + c]! * 0.6;
  });
  const each = Math.floor((WIDE - GAP) / 3) - GAP, white = on(photo, mask, WHITE), gray = on(photo, mask, GRAY), whole = sized(seen, each, 640), k = whole.width / width;
  const named = { ...whole, rgba: whole.rgba.slice() };
  for (const { name, box: at } of places) label(named, name, (at.left + at.right) / 2 * width * k - 10, (at.top + at.bottom) / 2 * height * k - 11);
  const close = Math.floor((WIDE - GAP) / 8) - GAP;
  return sheet([[{ title: 'PHOTO, KEPT PART BRIGHT', picture: named }, { title: 'CUT OUT ON WHITE', picture: sized(cut(white, box, 0.05), each, 640) }, { title: 'CUT OUT ON GRAY', picture: sized(cut(gray, box, 0.05), each, 640) }],
    ...(places.length ? [places.slice(0, 4).flatMap(({ name, box: at }) => [{ title: `${name} PHOTO`, picture: sized(cut(photo, at, 0.4), close, close) }, { title: `${name} CUT OUT`, picture: sized(cut(gray, at, 0.4), close, close) }])
      .concat(Array.from({ length: Math.max(0, 8 - 2 * places.length) }, () => ({ title: '', picture: blank(1, 1, PAPER) })))] : [])]);
}

/** The finished picture beside its photo, the cut-out on gray, where what is pale and left over shows, and the finished picture in four enlarged quarters. */
export function finishedPicture(photo: ShownPhoto, mask: Uint8Array, finished: ShownPhoto): Uint8Array {
  const box = boxOf(mask, photo), each = Math.floor((WIDE - GAP) / 3) - GAP, [r, g, b] = finished.rgba;
  // Its product fills the panel, with whatever else stands on the ground; the ground is the color of the first corner.
  const things = Uint8Array.from({ length: finished.width * finished.height }, (_, i) => Math.abs(finished.rgba[i * 4]! - r!) + Math.abs(finished.rgba[i * 4 + 1]! - g!) + Math.abs(finished.rgba[i * 4 + 2]! - b!) > 12 ? 255 : 0);
  const close = things.some(Boolean) ? cut(finished, boxOf(things, finished), 0.05) : finished;
  const quarter = Math.floor((WIDE - GAP) / 4) - GAP;
  const quarters = [['TOP LEFT', 0, 0], ['TOP RIGHT', 0.5, 0], ['BOTTOM LEFT', 0, 0.5], ['BOTTOM RIGHT', 0.5, 0.5]] as const;
  return sheet([[{ title: 'THE PHOTO', picture: sized(cut(photo, box, 0.25), each, 760) }, { title: 'THE FINISHED PICTURE', picture: sized(close, each, 760) }, { title: 'ITS PRODUCT ON GRAY', picture: sized(cut(on(photo, mask, GRAY), box, 0.05), each, 760) }],
    // A fault of a few pixels does not show in the whole product, least of all in a tall one.
    quarters.map(([title, left, top]) => ({ title, picture: sized(cut(close, { left, top, right: left + 0.5, bottom: top + 0.5 }, 0.02), quarter, 520) }))]);
}
