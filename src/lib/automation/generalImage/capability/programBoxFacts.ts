/** Size, date and kind of a file handed to a program, read from its first part: no picture is decoded for it, unless only the decoder knows how it is turned. */
import { bytesStartWith } from '@/lib/export/metadata';
import { readDateTaken } from '@/lib/export/convertPhotos/cameraData';
import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { isTiffSignature } from '@/lib/image/openableImageFile';

import { PROGRAM_BOX_LIMITS, startsAsPhotoshopFile, type ProgramBoxFacts, type ProgramBoxGiven } from '@/lib/automation/programBox/programBox';

/** In a JPEG and a PNG the camera data lies before the picture. */
const HEAD_BYTES = 512 * 1024;

function kindOf(head: Uint8Array, name: string): string {
  if (startsAsPhotoshopFile(head)) return 'psd';
  if (bytesStartWith(head, [0xff, 0xd8])) return 'jpg';
  if (bytesStartWith(head, PNG_SIGNATURE)) return 'png';
  if (bytesStartWith(head, [0x52, 0x49, 0x46, 0x46]) && bytesStartWith(head, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  return isTiffSignature(head) ? 'tif' : /\.([^./]+)$/u.exec(name)?.[1]?.toLowerCase() ?? '';
}

/** `decode`: the file as the program would get it. Null when the file is too large for the box: this runs in the app itself, whose memory nobody counts. */
export async function readProgramBoxFacts(file: Blob, name: string, decode: () => Promise<ProgramBoxGiven | null>): Promise<ProgramBoxFacts | null> {
  if (file.size > PROGRAM_BOX_LIMITS.itemBytes) return null;
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()), kind = kindOf(head, name), known = { bytes: file.size, taken: null, width: null, height: null, kind };
  // By its first bytes, not by its name: a download that broke off has no size to read, and a web page called .psd would get a made-up one.
  if (startsAsPhotoshopFile(head)) { const view = new DataView(head.buffer); return { ...known, width: view.getUint32(18), height: view.getUint32(14) }; }
  if (!['jpg', 'png', 'webp', 'tif'].includes(kind)) return known;
  const size = await probeImageDimensionsFast(file) ?? await decode();
  return {
    ...known, ...(size && 'width' in size ? { width: size.width, height: size.height } : {}),
    taken: readDateTaken(kind === 'jpg' || kind === 'png' ? head : new Uint8Array(await file.arrayBuffer())),
  };
}
