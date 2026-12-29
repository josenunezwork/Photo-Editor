/**
 * A JPEG that was cut short, as by a broken copy or download. Chromium's `createImageBitmap` refuses any JPEG
 * without its end mark, even one that lacks nothing else. With the mark put back the same decoder reads every
 * row that is there, with the photo's own profile and turning, and fills the rest with one flat color.
 * Loaded only after a decode failed.
 */
export interface JpegWithoutEnd {
  /** The same photo with its end mark, for the decoders. What the document records stays the picked file. */
  readonly closed: File;
  readonly note: string;
}

const MARKER = { end: 0xd9, scan: 0xda, firstRestart: 0xd0, lastRestart: 0xd7 } as const;
/** Edge of the picture the blank part is measured on. */
const MEASURE_EDGE = 200;
/** The browser leaves the last row of blocks blank even when it is there, so less than this says nothing. */
const SMALLEST_NAMED_SHARE = 0.02;
const NOTHING_READ_SHARE = 0.99;

/** Where the readable part of a JPEG without its end stops; null for a JPEG that has its end, one with no picture data yet, and anything else. */
export function jpegCutAt(bytes: Uint8Array): number | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  let inScan = false;
  while (at < bytes.length) {
    const mark: number = inScan ? bytes.indexOf(0xff, at) : at;
    if (mark < 0) return bytes.length;
    if (bytes[mark] !== 0xff) return null;
    let code: number = mark + 1;
    while (bytes[code] === 0xff) code += 1;
    const marker: number | undefined = bytes[code];
    if (marker === MARKER.end) return null;
    if (inScan && (marker === 0 || (marker !== undefined && marker >= MARKER.firstRestart && marker <= MARKER.lastRestart))) {
      at = code + 1;
      continue;
    }
    // A table or scan header that the cut goes through is left out: its length would swallow the end mark.
    const next: number = code + 1 + ((bytes[code + 1] ?? 0) << 8 | (bytes[code + 2] ?? 0));
    if (marker === undefined || code + 2 >= bytes.length || next >= bytes.length) return inScan ? mark : null;
    inScan ||= marker === MARKER.scan;
    at = next;
  }
  return null;
}

/** The share of the picture that is not in the file: `<img>` leaves it transparent. Rejects when `<img>` cannot draw the file. */
async function blankShare(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    // Not `decode()`, which refuses this file as `createImageBitmap` does.
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    const scale = Math.min(1, MEASURE_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let blank = 0;
    for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha]! < 128) blank += 1;
    return blank / (data.length / 4);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** What can still be read of a JPEG that was cut short, and what to say about it; null when the file is anything else or shows nothing. */
export async function readJpegWithoutEnd(file: File): Promise<JpegWithoutEnd | null> {
  const cutAt = jpegCutAt(new Uint8Array(await file.arrayBuffer()));
  if (cutAt === null) return null;
  const blank = await blankShare(file);
  if (blank > NOTHING_READ_SHARE) return null;
  return {
    closed: new File([file.slice(0, cutAt), new Uint8Array([0xff, MARKER.end])], file.name, { type: file.type, lastModified: file.lastModified }),
    note: `The end of this photo is missing. What could be read was opened.${blank < SMALLEST_NAMED_SHARE ? '' : ` About ${Math.round(blank * 100).toString()}% of it is blank.`}`,
  };
}
