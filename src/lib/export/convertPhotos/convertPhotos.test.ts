import { expect, it } from 'vitest';

import { convertedNames } from '@/ui/dialogs/convertPhotos/convertedFiles';

import { readCameraData, withCameraData } from './cameraData';
import { photosPdf, saveToFolder } from './convertDelivery';
import { CONVERT_DEFAULTS, convertPlan, fitUnderLimit, pdfBytes, type ConvertSettings } from './convertPhotosModel';
import { createConvertSession, type ConvertWorker } from './convertSession';

const text = (value: string) => [...new TextEncoder().encode(value)];
const number = (value: number, bytes = 4) => Array.from({ length: bytes }, (_, at) => Math.floor(value / 256 ** (bytes - 1 - at)) & 255);

it('gives every file a name of its own', () => {
  const names = (settings: Partial<ConvertSettings>) => convertedNames(['a.HEIC', 'a.png', 'b.webp'], { ...CONVERT_DEFAULTS, ...settings });
  expect(names({})).toEqual(['a.jpg', 'a (2).jpg', 'b.jpg']);
  expect(names({ names: 'ending', ending: '-web', format: 'webp' })).toEqual(['a-web.webp', 'a-web (2).webp', 'b-web.webp']);
  expect(names({ names: 'numbered', numbered: 'trip-08' })).toEqual(['trip-08.jpg', 'trip-09.jpg', 'trip-10.jpg']);
  expect(names({ names: 'numbered', numbered: 'Rome 2026' })).toEqual(['Rome 2026-1.jpg', 'Rome 2026-2.jpg', 'Rome 2026-3.jpg']);
});

it('keeps to a size limit with a lower quality first, then fewer pixels, and says when neither is enough', async () => {
  const fit = (maxBytes: number) => fitUnderLimit({
    maxBytes, width: 4000, height: 3000, quality: 90,
    encode: async (width, height, quality) => ({ quality, bytes: 100 + Math.round(width * height * (0.02 + 0.2 * (quality! / 100) ** 2)) }),
  });
  const lower = await fit(1_200_000);
  expect(lower).toMatchObject({ width: 4000, height: 3000, over: false });
  expect(lower.made.quality).toBeLessThan(90);
  expect(lower.made.bytes).toBeGreaterThan(1_200_000 * 0.9);
  const smaller = await fit(200_000);
  expect(smaller.over).toBe(false);
  expect(smaller.width).toBeLessThan(4000);
  expect(smaller.made.bytes).toBeLessThanOrEqual(200_000);
  expect(await fit(50)).toMatchObject({ over: true });
});

it('says a PDF is as large as it is, or a little larger', async () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, ...number(0, 995), 0xff, 0xd9]);
  const { size } = await photosPdf(Array.from({ length: 30 }, () => ({ file: new Blob([jpeg]), width: 4000, height: 3000, aiMade: 'part' })));
  expect(size).toBeLessThanOrEqual(pdfBytes(30_000, 30));
  expect(size).toBeGreaterThan(pdfBytes(30_000, 30) * 0.7);
});

/** A turned photo of 4032 pixels with a place, and a directory for its thumbnail. */
const exifBlock = [
  ...text('MM'), ...number(42, 2), ...number(8),
  ...number(3, 2), ...number(0x0112, 2), ...number(3, 2), ...number(1), ...number(6, 2), 0, 0,
  ...number(0x8769, 2), ...number(4, 2), ...number(1), ...number(50),
  ...number(0x8825, 2), ...number(4, 2), ...number(1), ...number(68), ...number(68),
  ...number(1, 2), ...number(0xa002, 2), ...number(4, 2), ...number(1), ...number(4032), ...number(0),
  ...number(0, 2), ...number(0),
];

function heic(block: readonly number[]): Uint8Array {
  const box = (type: string, ...body: number[]) => [...number(8 + body.length), ...text(type), ...body];
  const exif = [...number(6), ...text('Exif\0\0'), ...block];
  const name = box('ftyp', ...text('heic'), ...number(0));
  const meta = (at: number) => box('meta', ...number(0),
    ...box('iinf', ...number(0), ...number(1, 2), ...box('infe', 2, 0, 0, 0, ...number(7, 2), 0, 0, ...text('Exif'), 0)),
    ...box('iloc', ...number(0), 0x44, 0, ...number(1, 2), ...number(7, 2), 0, 0, ...number(1, 2), ...number(at), ...number(exif.length)));
  return Uint8Array.from([...name, ...meta(name.length + meta(0).length + 8), ...box('mdat', ...exif)]);
}

const EMPTY_FILES = {
  jpeg: [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2, 0xff, 0xd9],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...number(13), ...text('IHDR'), ...number(0, 17), ...number(0), ...text('IEND'), ...number(0)],
  webp: [...text('RIFF'), ...number(0), ...text('WEBPVP8X'), 10, 0, 0, 0, ...number(0, 10)],
} as const;

it.each(['jpeg', 'png', 'webp'] as const)('carries place and camera data from an iPhone photo into a %s, true of the new file', async (format) => {
  const block = readCameraData(heic(exifBlock)) as Uint8Array;
  expect([...block]).toEqual(exifBlock);
  const made = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES[format])]), format, block, 1200, 1600);
  const upright = exifBlock.slice();
  upright.splice(18, 2, ...number(1, 2));
  upright.splice(46, 4, ...number(0));
  upright.splice(60, 4, ...number(1200));
  expect([...readCameraData(new Uint8Array(await made.arrayBuffer())) as Uint8Array]).toEqual(upright);
});

it.each([['a JPEG', 0x0201, 0x0202], ['strips', 0x0111, 0x0117]])('leaves no byte of the old small preview, kept as %s, in the new file', async (_, start, length) => {
  const secret = text('the photo as it was');
  const block = [
    ...text('MM'), ...number(42, 2), ...number(8), ...number(0, 2), ...number(14),
    ...number(2, 2), ...[[start, 44], [length, secret.length]].flatMap(([tag, value]) => [...number(tag!, 2), ...number(4, 2), ...number(1), ...number(value!)]), ...number(0),
    ...secret,
  ];
  const made = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES.jpeg)]), 'jpeg', Uint8Array.from(block), 1200, 1600);
  expect(await made.text()).toContain('Exif');
  expect(await made.text()).not.toContain('as it was');
});

it('keeps the camera data when the pointer to the small preview is damaged and points at that data', async () => {
  // One entry, the camera's name, and a next directory that is this one again.
  const block = [...text('MM'), ...number(42, 2), ...number(8), ...number(1, 2), ...number(0x010f, 2), ...number(2, 2), ...number(4), ...text('Cam\0'), ...number(8)];
  const made = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES.jpeg)]), 'jpeg', Uint8Array.from(block), 1200, 1600);
  expect(await made.text()).toContain('Cam');
});

/** A JPEG with Make, DateTimeOriginal and GPS place after a small JPEG preview, so damaged preview bounds can reach them. */
function midLayoutExif(previewLengthExtra = 0): Uint8Array {
  const secret = text('OLD_PREVIEW_SECRET');
  const thumb = [0xff, 0xd8, 0xff, 0xfe, ...number(secret.length + 2, 2), ...secret, 0xff, 0xd9];
  const thumbAt = 104, after = thumbAt + thumb.length + 4;
  const buf = new Uint8Array(after + 140);
  const view = new DataView(buf.buffer);
  const put = (at: number, tag: number, type: number, count: number, value: number) => {
    view.setUint16(at, tag); view.setUint16(at + 2, type); view.setUint32(at + 4, count);
    if (type === 3 && count === 1) view.setUint16(at + 8, value); else view.setUint32(at + 8, value);
  };
  buf.set(text('MM'), 0); view.setUint16(2, 42); view.setUint32(4, 8);
  // IFD0: Make, Orientation, ExifIFD, GPSIFD; next -> IFD1 at 62.
  view.setUint16(8, 4);
  put(10, 0x010f, 2, 9, after);
  put(22, 0x0112, 3, 1, 6);
  put(34, 0x8769, 4, 1, after + 12);
  put(46, 0x8825, 4, 1, after + 66);
  view.setUint32(58, 62);
  // IFD1: JPEG preview offset and length.
  view.setUint16(62, 2);
  put(64, 0x0201, 4, 1, thumbAt);
  put(76, 0x0202, 4, 1, thumb.length + previewLengthExtra);
  view.setUint32(88, 0);
  buf.set(thumb, thumbAt);
  buf.set(text('NikonPro\0'), after);
  // ExifIFD with DateTimeOriginal.
  view.setUint16(after + 12, 1);
  put(after + 14, 0x9003, 2, 20, after + 30);
  view.setUint32(after + 26, 0);
  buf.set(text('2026:05:01 12:34:56\0'), after + 30);
  // GPS IFD with latitude ref and coordinates.
  view.setUint16(after + 66, 2);
  buf.set([0, 1, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0], after + 68);
  put(after + 80, 0x0002, 5, 3, after + 96);
  view.setUint32(after + 92, 0);
  view.setUint32(after + 96, 37); view.setUint32(after + 100, 1);
  view.setUint32(after + 104, 46); view.setUint32(after + 108, 1);
  view.setUint32(after + 112, 30); view.setUint32(after + 116, 1);
  return buf;
}

const jpegWithExif = (block: Uint8Array) => Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe1, ...number(2 + 6 + block.length, 2), ...text('Exif\0\0'), ...block, 0xff, 0xda, 0, 2, 0xff, 0xd9,
]);

it('keeps maker, date and place when a damaged preview length runs over them, and drops the old preview', async () => {
  // long300-mid: preview length runs 300 bytes past the JPEG preview across Make, DateTimeOriginal and GPS.
  const longBlock = midLayoutExif(300);
  const carried = readCameraData(jpegWithExif(longBlock));
  expect(carried).toBeInstanceOf(Uint8Array);
  const made = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES.jpeg)]), 'jpeg', carried as Uint8Array, 1200, 800);
  const out = readCameraData(new Uint8Array(await made.arrayBuffer())) as Uint8Array;
  const body = new TextDecoder().decode(out);
  expect(body).toContain('NikonPro');
  expect(body).toContain('2026:05:01 12:34:56');
  expect(new DataView(out.buffer, out.byteOffset).getUint32(out.length - 44)).toBe(37);
  expect(body).not.toContain('OLD_PREVIEW_SECRET');

  // loopSelf0 with an orphaned preview sitting in the block: keeps maker, date and place and erases the orphaned preview.
  const loopBlock = midLayoutExif(0);
  new DataView(loopBlock.buffer).setUint32(58, 8);
  const loopCarried = readCameraData(jpegWithExif(loopBlock));
  expect(loopCarried).toBeInstanceOf(Uint8Array);
  const loopMade = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES.jpeg)]), 'jpeg', loopCarried as Uint8Array, 1200, 800);
  const loopText = await loopMade.text();
  expect(loopText).toContain('NikonPro');
  expect(loopText).toContain('2026:05:01 12:34:56');
  expect(loopText).not.toContain('OLD_PREVIEW_SECRET');
});

it('keeps maker, date and place beside the small oddities healthy cameras write', async () => {
  const plain = midLayoutExif(0), odd = (change: (view: DataView, bytes: Uint8Array) => Uint8Array | void) => {
    const bytes = plain.slice(); return change(new DataView(bytes.buffer), bytes) ?? bytes;
  };
  const gps = plain.length - 74;
  for (const block of [
    // The place table is the last thing in the block and has no pointer behind its entries.
    odd((view, bytes) => {
      const short = new Uint8Array(gps + 26 + 24); short.set(bytes.subarray(0, gps + 26)); short.set(bytes.subarray(gps + 30, gps + 54), gps + 26);
      new DataView(short.buffer).setUint32(gps + 22, gps + 26); void view; return short;
    }),
    // Blanks where the pointer behind the preview's table should be, and a padding entry of no type.
    odd(view => { view.setUint32(88, 0x20202020); }),
    odd(view => { view.setUint16(22, 0); view.setUint16(24, 0); }),
  ]) {
    const carried = readCameraData(jpegWithExif(block));
    expect(carried).toBeInstanceOf(Uint8Array);
    const made = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES.jpeg)]), 'jpeg', carried as Uint8Array, 1200, 800);
    const body = await made.text();
    expect(body).toContain('NikonPro');
    expect(body).toContain('2026:05:01 12:34:56');
    expect(body).toContain('\0\0\0\x25\0\0\0\x01\0\0\0\x2e');
    expect(body).not.toContain('OLD_PREVIEW_SECRET');
  }
});

it('leaves camera data out when damaged tables overlap kept records with the preview', async () => {
  // Preview offset pointing directly onto IFD0, and Make offset redirected into the preview.
  const onMain = midLayoutExif(0);
  new DataView(onMain.buffer).setUint32(64 + 8, 8);
  expect(readCameraData(jpegWithExif(onMain))).toBe('left-out');
  const direct = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES.jpeg)]), 'jpeg', onMain, 1200, 800);
  expect(await direct.text()).not.toContain('OLD_PREVIEW_SECRET');

  const makeInPreview = midLayoutExif(0);
  new DataView(makeInPreview.buffer).setUint32(10 + 8, 104);
  expect(readCameraData(jpegWithExif(makeInPreview))).toBe('left-out');
  const direct2 = await withCameraData(new Blob([Uint8Array.from(EMPTY_FILES.jpeg)]), 'jpeg', makeInPreview, 1200, 800);
  expect(await direct2.text()).not.toContain('OLD_PREVIEW_SECRET');
});

it('works on a few photos at once, and goes on after one that breaks its worker', async () => {
  let atWork = 0;
  let most = 0;
  const session = createConvertSession(() => {
    const worker: ConvertWorker = {
      onmessage: null, onerror: null, terminate: () => undefined,
      postMessage: ({ id, file }) => {
        most = Math.max(most, atWork += 1);
        setTimeout(() => {
          atWork -= 1;
          if (file.name === 'broken') worker.onerror!({} as ErrorEvent);
          else worker.onmessage!({ data: { id, photo: {} } } as MessageEvent);
        });
      },
    };
    return worker;
  }, 4);
  session.add(['1', '2', 'broken', '4', '5', '6', '7', '8', '9'].map((name) => new File(['photo'], name)));
  session.follow(convertPlan(CONVERT_DEFAULTS, 9, false));
  await session.answers(new AbortController().signal);
  expect(most).toBe(4);
  expect(session.photos().filter((photo) => photo.made)).toHaveLength(8);
  expect(session.photos().find((photo) => photo.failure)?.file.name).toBe('broken');
});

it('keeps saving the remaining photos when one write to the folder is refused', async () => {
  const originalLocks = navigator.locks;
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_name: string, fn: () => unknown) => fn() },
  });
  const written: string[] = [];
  const directory = {
    name: 'Exports',
    getFileHandle: async (name: string, opts?: { create?: boolean }) => {
      if (!opts?.create) throw new DOMException('missing', 'NotFoundError');
      if (name === 'locked.jpg') throw new DOMException('read only', 'NotAllowedError');
      let size = 0;
      let staged = 0;
      return {
        getFile: async () => ({ size }),
        createWritable: async () => ({
          write: async (file: File) => { staged = file.size; },
          close: async () => { size = staged; written.push(name); },
          abort: async () => undefined,
        }),
      };
    },
    removeEntry: async () => undefined,
  } as unknown as FileSystemDirectoryHandle;
  try {
    const progress: number[] = [];
    const result = await saveToFolder(directory, [
      { name: 'locked.jpg', blob: new Blob(['a']) },
      { name: 'ok1.jpg', blob: new Blob(['b']) },
      { name: 'ok2.jpg', blob: new Blob(['c']) },
    ], new AbortController().signal, (n) => progress.push(n));
    expect(result).toEqual({ saved: 2, failed: 1, stopped: false });
    expect(written).toEqual(['ok1.jpg', 'ok2.jpg']);
    expect(progress).toEqual([1, 2]);

    // A read-only folder stops early after repeated initial permission denials instead of retrying every file.
    let attempts = 0;
    const readOnlyDir = {
      name: 'ReadOnly',
      getFileHandle: async () => {
        attempts += 1;
        throw new DOMException('read only', 'NotAllowedError');
      },
      removeEntry: async () => undefined,
    } as unknown as FileSystemDirectoryHandle;
    const many = Array.from({ length: 10 }, (_, i) => ({ name: `p${i}.jpg`, blob: new Blob(['x']) }));
    const denied = await saveToFolder(readOnlyDir, many, new AbortController().signal, () => undefined);
    expect(denied).toEqual({ saved: 0, failed: 10, stopped: false });
    expect(attempts).toBeLessThanOrEqual(3);
  } finally {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: originalLocks });
  }
});
