import type { AiMade } from '@/lib/aiMadeType';
import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';

import { MAX_READ_XMP_BYTES, jpegAiMark, psdResourcesAiMark, readFileAiMark, readXmpAiMark, scanJpegAiMark, webpAiMark } from './fileAiMark';
import { bytesStartWith, MAX_PNG_CHUNK_SCAN, PNG_HEADER_BYTES } from './metadata';

// A whole file's note, read in small slices. Apart from fileAiMark.ts, because only windows that load on demand ask for it.

const textDecoder = new TextDecoder();

async function readPngBlobAiMark(blob: Blob): Promise<AiMade | undefined> {
  const frontLen = Math.min(blob.size, 262_144);
  const front = new Uint8Array(await blob.slice(0, frontLen).arrayBuffer());
  if (front.byteLength < PNG_HEADER_BYTES || !bytesStartWith(front, PNG_SIGNATURE)) return undefined;
  const view = new DataView(front.buffer, front.byteOffset, front.byteLength);
  let offset = 8;
  let scanned = 0;
  let hitIdat = false;
  for (; scanned < MAX_PNG_CHUNK_SCAN && offset + 12 <= front.byteLength; scanned += 1) {
    const length = view.getUint32(offset, false);
    const end = offset + 12 + length;
    const type = String.fromCharCode(front[offset + 4]!, front[offset + 5]!, front[offset + 6]!, front[offset + 7]!);
    if (type === 'IDAT') { hitIdat = true; break; }
    if (type === 'IEND') return undefined;
    if (!Number.isSafeInteger(end) || end > blob.size) return undefined;
    if (end > front.byteLength) break;
    if ((type === 'iTXt' || type === 'tEXt') && length <= MAX_READ_XMP_BYTES) {
      const mark = readXmpAiMark(textDecoder.decode(front.subarray(offset + 8, offset + 8 + length)));
      if (mark) return mark;
    }
    offset = end;
  }
  while (!hitIdat && scanned < MAX_PNG_CHUNK_SCAN && offset + 12 <= blob.size) {
    scanned += 1;
    const header = new Uint8Array(await blob.slice(offset, offset + 8).arrayBuffer());
    if (header.byteLength < 8) return undefined;
    const length = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(0, false);
    const end = offset + 12 + length;
    if (!Number.isSafeInteger(end) || end > blob.size) return undefined;
    const type = String.fromCharCode(header[4]!, header[5]!, header[6]!, header[7]!);
    if (type === 'IDAT') { hitIdat = true; break; }
    if (type === 'IEND') return undefined;
    if ((type === 'iTXt' || type === 'tEXt') && length <= MAX_READ_XMP_BYTES) {
      const data = new Uint8Array(await blob.slice(offset + 8, offset + 8 + length).arrayBuffer());
      const mark = readXmpAiMark(textDecoder.decode(data));
      if (mark) return mark;
    }
    offset = end;
  }
  return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(0, blob.size - 262_144)).arrayBuffer())));
}

/**
 * Reads the AI mark from a Blob/File using bounded slices so 24 MP+ photos never allocate full-file buffers.
 */
export async function readBlobAiMark(blob: Blob): Promise<AiMade | undefined> {
  if (blob.size < 8) return undefined;
  if (blob.size <= 512 * 1024) return readFileAiMark(new Uint8Array(await blob.arrayBuffer()));
  const head = new Uint8Array(await blob.slice(0, 34).arrayBuffer());
  if (bytesStartWith(head, PNG_SIGNATURE)) return readPngBlobAiMark(blob);
  if (head[0] === 0xff && head[1] === 0xd8) {
    const first = scanJpegAiMark(new Uint8Array(await blob.slice(0, 524_288).arrayBuffer()));
    if (first === 'part' || first === 'all') return first;
    if (first === 'done') return undefined;
    return jpegAiMark(new Uint8Array(await blob.slice(0, Math.min(blob.size, 2 * 1024 * 1024)).arrayBuffer()));
  }
  if (bytesStartWith(head, [0x52, 0x49, 0x46, 0x46]) && bytesStartWith(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    const front = webpAiMark(new Uint8Array(await blob.slice(0, 65_536).arrayBuffer()));
    if (front) return front;
    return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(0, blob.size - 262_144)).arrayBuffer())));
  }
  if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) {
    const little = head[0] === 0x49;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    if (view.getUint16(2, little) !== 42) return undefined;
    const ifdOffset = view.getUint32(4, little);
    if (ifdOffset < 8 || ifdOffset + 2 > blob.size) return undefined;
    const ifdSlice = new Uint8Array(await blob.slice(ifdOffset, Math.min(blob.size, ifdOffset + 65_536)).arrayBuffer());
    const ifdView = new DataView(ifdSlice.buffer, ifdSlice.byteOffset, ifdSlice.byteLength);
    const count = Math.min(ifdView.getUint16(0, little), 512);
    for (let index = 0; index < count; index += 1) {
      const entry = 2 + index * 12;
      if (entry + 12 > ifdSlice.byteLength) return undefined;
      if (ifdView.getUint16(entry, little) !== 700) continue;
      const byteCount = ifdView.getUint32(entry + 4, little);
      if (byteCount === 0 || byteCount > MAX_READ_XMP_BYTES) return undefined;
      if (byteCount <= 4) return readXmpAiMark(textDecoder.decode(ifdSlice.subarray(entry + 8, entry + 8 + byteCount)));
      const dataAt = ifdView.getUint32(entry + 8, little);
      if (dataAt + byteCount > blob.size) return undefined;
      return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(dataAt, dataAt + byteCount).arrayBuffer())));
    }
    return undefined;
  }
  if (bytesStartWith(head, [0x38, 0x42, 0x50, 0x53]) && head.byteLength >= 34) {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const version = view.getUint16(4, false);
    if (version !== 1 && version !== 2) return undefined;
    const resStart = 30 + view.getUint32(26, false);
    if (!Number.isSafeInteger(resStart) || resStart + 4 > blob.size) return undefined;
    const lenBytes = new Uint8Array(await blob.slice(resStart, resStart + 4).arrayBuffer());
    const resLen = new DataView(lenBytes.buffer, lenBytes.byteOffset, lenBytes.byteLength).getUint32(0, false);
    const sliceLen = Math.min(resLen, 1024 * 1024, blob.size - (resStart + 4));
    if (sliceLen < 12) return undefined;
    const resBytes = new Uint8Array(await blob.slice(resStart + 4, resStart + 4 + sliceLen).arrayBuffer());
    return psdResourcesAiMark(resBytes, 0, resBytes.byteLength);
  }
  if (bytesStartWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    const tail = readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(0, blob.size - 262_144)).arrayBuffer())));
    if (tail) return tail;
    return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(0, 262_144).arrayBuffer())));
  }
  let skip = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  while (skip < head.byteLength && (head[skip] === 0x20 || head[skip] === 0x09 || head[skip] === 0x0a || head[skip] === 0x0d)) skip += 1;
  if (head[skip] === 0x3c) {
    const front = readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(skip, Math.min(blob.size, skip + 65_536)).arrayBuffer())));
    if (front) return front;
    return readXmpAiMark(textDecoder.decode(new Uint8Array(await blob.slice(Math.max(skip + 65_536, blob.size - 65_536)).arrayBuffer())));
  }
  return undefined;
}
