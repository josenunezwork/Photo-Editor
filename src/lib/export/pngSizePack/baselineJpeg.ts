import { dimensions } from './contract';
import { JpegTables } from './jpegTables';

export interface JpegInfo { format: 'jpeg'; width: number; height: number }

// Uint8Array adapter of graphicsPack/decode:jpegInfo; semantic parity is tested.
/** Validate the complete single-scan baseline container before jpeg-js allocates. */
export function jpegInfo(bytes: Uint8Array): JpegInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2, width = 0, height = 0, components = 0, scans = 0, segments = 0, ended = false;
  let jfif = false;
  const ids = new Set<number>(), quantization = new Set<number>(), tables = new JpegTables();
  while (offset < bytes.length) {
    if (++segments > 4096 || bytes[offset++] !== 255) throw new Error('jpeg-invalid-marker');
    while (offset < bytes.length && bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) {
      if (offset !== bytes.length || !scans) throw new Error('jpeg-trailing-or-empty');
      ended = true; break;
    }
    if (offset + 2 > bytes.length || marker === undefined) throw new Error('jpeg-truncated');
    const length = view.getUint16(offset), next = offset + length;
    if (length < 2 || next > bytes.length) throw new Error('jpeg-invalid-segment');
    const chunk = bytes.subarray(offset + 2, next);
    if (marker >= 0xe0 && marker <= 0xef) {
      // EXIF/XMP/ICC/Adobe and unknown APP markers require interpretation this
      // pack does not perform. JFIF alone explicitly identifies native YCbCr.
      if (marker !== 0xe0 || jfif || width || chunk.length < 14 || !['J', 'F', 'I', 'F', '\0'].every((c, i) => chunk[i] === c.charCodeAt(0))
        || chunk[5] !== 1 || chunk[6]! > 2 || chunk[7]! > 2
        || chunk.length !== 14 + 3 * chunk[12]! * chunk[13]!) throw new Error('jpeg-metadata-unsupported');
      jfif = true;
    } else if (marker === 0xc0) {
      if (width || chunk.length < 6 || chunk[0] !== 8) throw new Error('jpeg-invalid-frame');
      height = (chunk[1]! << 8) | chunk[2]!; width = (chunk[3]! << 8) | chunk[4]!; components = chunk[5]!;
      dimensions(width, height, 'source');
      if (![1, 3].includes(components) || chunk.length !== 6 + components * 3) throw new Error('jpeg-components-unsupported');
      for (let i = 0; i < components; i++) {
        const id = chunk[6 + i * 3]!, sampling = chunk[7 + i * 3]!, table = chunk[8 + i * 3]!;
        if (ids.has(id) || (sampling >> 4) < 1 || (sampling >> 4) > 4 || (sampling & 15) < 1 || (sampling & 15) > 4 || table > 3) {
          throw new Error('jpeg-invalid-components');
        }
        ids.add(id); quantization.add(table);
      }
      if (components === 3 && [...ids].join(',') !== '1,2,3') throw new Error('jpeg-colour-model-ambiguous');
      if (components === 3 && !jfif) throw new Error('jpeg-jfif-required-for-colour');
    } else if (marker === 0xda) {
      if (!width || scans || chunk.length < 4 || chunk[0] !== components || chunk.length !== 4 + 2 * chunk[0]!
        || chunk[chunk.length - 3] !== 0 || chunk[chunk.length - 2] !== 63 || chunk[chunk.length - 1] !== 0) {
        throw new Error('jpeg-invalid-scan');
      }
      for (const table of quantization) tables.requireQuantization(table);
      const scanIds = new Set<number>();
      for (let i = 0; i < chunk[0]!; i++) {
        const id = chunk[1 + i * 2]!;
        const table = chunk[2 + i * 2]!;
        if (!ids.has(id) || scanIds.has(id)) throw new Error('jpeg-invalid-scan-component');
        tables.requireHuffman(table);
        scanIds.add(id);
      }
      scans++; offset = next;
      while (offset < bytes.length) {
        if (bytes[offset] !== 255) { offset++; continue; }
        const second = bytes[offset + 1];
        if (second === 0 || (second !== undefined && second >= 0xd0 && second <= 0xd7)) { offset += 2; continue; }
        break;
      }
      continue;
    } else if (marker === 0xdb || marker === 0xc4) {
      if (scans) throw new Error('jpeg-table-after-scan');
      if (marker === 0xdb) tables.defineQuantization(chunk);
      else tables.defineHuffman(chunk);
    } else if (![0xdd, 0xfe].includes(marker)) {
      throw new Error('jpeg-unsupported-marker');
    } else if (marker === 0xdd && length !== 4) throw new Error('jpeg-invalid-restart-interval');
    offset = next;
  }
  if (!ended || !width) throw new Error('jpeg-missing-end-or-frame');
  if (!jfif) throw new Error('jpeg-jfif-required');
  return { format: 'jpeg', width, height };
}

