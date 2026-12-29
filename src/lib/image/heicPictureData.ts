/**
 * Whether a HEIC ends before the data of its own picture does: a download or a copy that broke off. Only the container is
 * read: where the file says the picture's bytes lie, against the file's length. libheif paints missing tiles green and
 * calls that a success, and its warnings cannot stand in for this, because a good photo may cause one.
 *
 * The picture is the primary item, the tiles or pictures it is made of, and its transparency. A depth map, a gain map, a
 * thumbnail, camera data or a trailing box may be cut or odd without a word here: the picture opens whole without them.
 * Whatever this cannot read is left to the decoder. No imports, so that the Mac app's own process can use it too.
 */
export function heicPictureCutOff(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let meta = null as Box | null;
  let brokeOff = false;
  for (const box of boxes(view, 0, bytes.byteLength)) {
    if (box.end > bytes.byteLength) brokeOff = true;
    if (box.type !== 'meta' && box.type !== 'mini') continue;
    if (brokeOff) return true;
    meta = box;
    break;
  }
  if (!meta) return brokeOff;
  try {
    // Data with no length given runs to the end of its box, which then has to be there.
    const whole = boxes(view, 0, bytes.byteLength).every(box => box.end <= bytes.byteLength);
    return pictureExtents(view, meta).some(({ start, length }) => start + length > bytes.byteLength
      || (length === 0 && (!whole || start === bytes.byteLength)));
  } catch {
    return false;
  }
}

interface Box { readonly type: string; readonly start: number; readonly end: number }
interface Extent { readonly start: number; readonly length: number }

/** The boxes from `at` on; the last one may claim to end after `limit`. */
function boxes(view: DataView, at: number, limit: number): Box[] {
  const found: Box[] = [];
  while (at + 8 <= limit) {
    let size = view.getUint32(at), header = 8;
    if (size === 1) {
      size = at + 16 <= limit ? uint(view, at + 8, 8) : Infinity;
      header = 16;
    } else if (size === 0) size = limit - at;
    if (size < header) break;
    found.push({ type: fourCharacters(view, at + 4), start: at + header, end: at + size });
    at += size;
  }
  return found;
}

function fourCharacters(view: DataView, at: number): string {
  return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}

/** A big-endian number of 0, 1, 2, 4 or 8 bytes. */
function uint(view: DataView, at: number, size: number): number {
  let value = 0;
  for (let i = 0; i < size; i += 1) value = value * 256 + view.getUint8(at + i);
  return value;
}

/** Where in the file the primary picture's data lies. */
function pictureExtents(view: DataView, meta: Box): Extent[] {
  const inside = boxes(view, meta.start + 4, meta.end);
  const child = (type: string) => inside.find(box => box.type === type);
  const pitm = child('pitm'), iloc = child('iloc'), iref = child('iref');
  if (!pitm || !iloc) return [];
  const wanted = new Set([uint(view, pitm.start + 4, view.getUint8(pitm.start) === 0 ? 2 : 4)]);
  if (iref) {
    const idSize = view.getUint8(iref.start) === 0 ? 2 : 4;
    const clear = transparencyItems(view, child('iprp'));
    const parts = new Map<number, number[]>();
    const needs = (id: number, part: number) => { const known = parts.get(id); if (known) known.push(part); else parts.set(id, [part]); };
    for (const { type, start } of boxes(view, iref.start + 4, iref.end)) {
      const from = uint(view, start, idSize);
      for (let count = view.getUint16(start + idSize), at = start + idSize + 2; count > 0; count -= 1, at += idSize) {
        const to = uint(view, at, idSize);
        if (type === 'dimg') needs(from, to);
        if (type === 'auxl' && clear.has(from)) needs(to, from);
      }
    }
    for (const id of wanted) for (const part of parts.get(id) ?? []) wanted.add(part); // A Set also walks what is added on the way.
  }
  return extentsOf(view, iloc, wanted);
}

/** The items whose `auxC` property says that they hold transparency. */
function transparencyItems(view: DataView, iprp: Box | undefined): Set<number> {
  const items = new Set<number>();
  if (!iprp) return items;
  const parts = boxes(view, iprp.start, iprp.end);
  const alpha = new Set<number>();
  const ipco = parts.find(box => box.type === 'ipco');
  if (ipco) boxes(view, ipco.start, ipco.end).forEach((box, i) => {
    if (box.type !== 'auxC') return;
    let name = '';
    for (let at = box.start + 4; at < box.end && view.getUint8(at) !== 0; at += 1) name += String.fromCharCode(view.getUint8(at));
    if (name === 'urn:mpeg:hevc:2015:auxid:1' || name === 'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha') alpha.add(i + 1);
  });
  if (alpha.size === 0) return items;
  for (const ipma of parts) {
    if (ipma.type !== 'ipma') continue;
    const idSize = view.getUint8(ipma.start) === 0 ? 2 : 4, indexSize = (view.getUint8(ipma.start + 3) & 1) ? 2 : 1;
    let at = ipma.start + 8;
    for (let entries = view.getUint32(ipma.start + 4); entries > 0; entries -= 1) {
      const id = uint(view, at, idSize);
      at += idSize + 1;
      for (let count = view.getUint8(at - 1); count > 0; count -= 1, at += indexSize) {
        if (alpha.has(uint(view, at, indexSize) & (indexSize === 2 ? 0x7fff : 0x7f))) items.add(id);
      }
    }
  }
  return items;
}

function extentsOf(view: DataView, iloc: Box, wanted: ReadonlySet<number>): Extent[] {
  const version = view.getUint8(iloc.start), idSize = version < 2 ? 2 : 4;
  const sizes = view.getUint8(iloc.start + 4), more = view.getUint8(iloc.start + 5);
  const offsetSize = sizes >> 4, lengthSize = sizes & 15, baseSize = more >> 4, indexSize = version === 0 ? 0 : more & 15;
  const found: Extent[] = [];
  let at = iloc.start + 6;
  let items = uint(view, at, idSize);
  for (at += idSize; items > 0; items -= 1) {
    const id = uint(view, at, idSize);
    at += idSize;
    // Bytes of this file, not of the `idat` box or of another item.
    let inFile = true;
    if (version > 0) { inFile = (view.getUint16(at) & 15) === 0; at += 2; }
    inFile &&= view.getUint16(at) === 0;
    const base = uint(view, at + 2, baseSize);
    at += 2 + baseSize;
    let extents = view.getUint16(at);
    if (indexSize + offsetSize + lengthSize === 0) extents = Math.min(extents, 1);
    for (at += 2; extents > 0; extents -= 1) {
      const start = base + uint(view, at + indexSize, offsetSize), length = uint(view, at + indexSize + offsetSize, lengthSize);
      at += indexSize + offsetSize + lengthSize;
      if (inFile && wanted.has(id)) found.push({ start, length });
    }
  }
  return found;
}
