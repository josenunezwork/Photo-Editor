import { MAX_EMBEDDED_ICC_PROFILE_BYTES } from './documentColorSettings';
import { iccProfileForNclx } from './nclxColorProfile';

interface BoxRange {
  readonly type: string;
  readonly contentStart: number;
  readonly end: number;
}

export function readBoxHeader(bytes: Uint8Array, view: DataView, offset: number, limit: number): BoxRange | null {
  if (offset + 8 > limit) return null;
  let size = view.getUint32(offset, false);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > limit) return null;
    size = view.getUint32(offset + 8, false) * 0x1_0000_0000 + view.getUint32(offset + 12, false);
    headerSize = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  if (!Number.isSafeInteger(size) || size < headerSize || offset + size > limit) return null;
  const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
  return { type, contentStart: offset + headerSize, end: offset + size };
}

/** Validates an ICC profile's declared size and `acsp` signature at byte 36. */
export function validIccProfile(bytes: Uint8Array, maxBytes = MAX_EMBEDDED_ICC_PROFILE_BYTES): Uint8Array | null {
  const size = bytes.byteLength;
  if (!(size >= 128 && size <= maxBytes)) return null;
  const declared = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
  return declared === size && bytes[36] === 0x61 && bytes[37] === 0x63 && bytes[38] === 0x73 && bytes[39] === 0x70 ? bytes : null;
}

/** Whether `bytes` begins with an ISO-BMFF `ftyp` box declaring AVIF (`avif` still or `avis` sequence). */
export function isAvifContainer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ftyp = readBoxHeader(bytes, view, 0, bytes.byteLength);
  if (!ftyp || ftyp.type !== 'ftyp' || ftyp.contentStart + 8 > ftyp.end) return false;
  const major = String.fromCharCode(
    bytes[ftyp.contentStart]!, bytes[ftyp.contentStart + 1]!, bytes[ftyp.contentStart + 2]!, bytes[ftyp.contentStart + 3]!,
  );
  if (major === 'avif' || major === 'avis') return true;
  // Skip major_brand (4) + minor_version (4), then scan 4-byte compatible_brands.
  for (let at = ftyp.contentStart + 8; at + 4 <= ftyp.end; at += 4) {
    const brand = String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
    if (brand === 'avif' || brand === 'avis') return true;
  }
  return false;
}

/**
 * Extracts the primary image's embedded ICC (`prof`/`rICC`) or wide-gamut SDR `nclx` profile from an
 * ISO-BMFF container (`meta -> pitm / iprp -> (ipco, ipma)`), shared by HEIC and AVIF. Always returns
 * an owned copy when a profile is found and never throws on malformed or truncated boxes.
 */
export function extractIsobmffColorProfile(bytes: Uint8Array, maxBytes = MAX_EMBEDDED_ICC_PROFILE_BYTES): Uint8Array | null {
  if (bytes.byteLength < 16) return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let meta = null as BoxRange | null;
    for (let offset = 0; offset + 8 <= bytes.byteLength;) {
      const box = readBoxHeader(bytes, view, offset, bytes.byteLength);
      if (!box) break;
      if (box.type === 'meta') { meta = box; break; }
      offset = box.end;
    }
    if (!meta || meta.contentStart + 4 > meta.end) return null;

    let primaryItemId = null as number | null;
    let iprp = null as BoxRange | null;
    // `meta` is a FullBox (4 bytes of version + flags before child boxes).
    for (let offset = meta.contentStart + 4; offset + 8 <= meta.end;) {
      const box = readBoxHeader(bytes, view, offset, meta.end);
      if (!box) break;
      if (box.type === 'pitm' && box.contentStart + 6 <= box.end) {
        const version = bytes[box.contentStart]!;
        if (version === 0) primaryItemId = view.getUint16(box.contentStart + 4, false);
        else if (box.contentStart + 8 <= box.end) primaryItemId = view.getUint32(box.contentStart + 4, false);
      } else if (box.type === 'iprp') {
        iprp = box;
      }
      offset = box.end;
    }
    if (!iprp) return null;

    const properties: BoxRange[] = [];
    const primaryIndices: number[] = [];
    for (let offset = iprp.contentStart; offset + 8 <= iprp.end;) {
      const box = readBoxHeader(bytes, view, offset, iprp.end);
      if (!box) break;
      if (box.type === 'ipco') {
        for (let propOffset = box.contentStart; propOffset + 8 <= box.end;) {
          const prop = readBoxHeader(bytes, view, propOffset, box.end);
          if (!prop) break;
          properties.push(prop);
          propOffset = prop.end;
        }
      } else if (box.type === 'ipma' && primaryItemId !== null && box.contentStart + 8 <= box.end) {
        const version = bytes[box.contentStart]!;
        const largeIndex = (bytes[box.contentStart + 3]! & 1) !== 0;
        const entryCount = view.getUint32(box.contentStart + 4, false);
        let at = box.contentStart + 8;
        for (let entry = 0; entry < entryCount && at < box.end; entry += 1) {
          const idSize = version < 1 ? 2 : 4;
          if (at + idSize + 1 > box.end) break;
          const itemId = version < 1 ? view.getUint16(at, false) : view.getUint32(at, false);
          at += idSize;
          const assocCount = bytes[at]!;
          at += 1;
          const indexSize = largeIndex ? 2 : 1;
          if (at + assocCount * indexSize > box.end) break;
          if (itemId === primaryItemId) {
            for (let assoc = 0; assoc < assocCount; assoc += 1) {
              const propIndex = largeIndex ? (view.getUint16(at + assoc * 2, false) & 0x7fff) : (bytes[at + assoc]! & 0x7f);
              if (propIndex > 0) primaryIndices.push(propIndex);
            }
          }
          at += assocCount * indexSize;
        }
      }
      offset = box.end;
    }

    const candidates: BoxRange[] = primaryIndices.length > 0
      ? primaryIndices.map(index => properties[index - 1]).filter((box): box is BoxRange => box !== undefined)
      : properties;

    let nclxProfile = null as Uint8Array | null;
    for (const prop of candidates) {
      if (prop.type !== 'colr' || prop.contentStart + 4 > prop.end) continue;
      const subtype = String.fromCharCode(
        bytes[prop.contentStart]!, bytes[prop.contentStart + 1]!, bytes[prop.contentStart + 2]!, bytes[prop.contentStart + 3]!,
      );
      if (subtype === 'prof' || subtype === 'rICC') {
        const icc = validIccProfile(bytes.slice(prop.contentStart + 4, prop.end), maxBytes);
        if (icc) return icc;
      } else if (subtype === 'nclx' && !nclxProfile && prop.contentStart + 8 <= prop.end) {
        nclxProfile = iccProfileForNclx({
          colorPrimaries: view.getUint16(prop.contentStart + 4, false),
          transferCharacteristics: view.getUint16(prop.contentStart + 6, false),
        });
      }
    }
    return nclxProfile ? nclxProfile.slice() : null;
  } catch {
    return null;
  }
}
