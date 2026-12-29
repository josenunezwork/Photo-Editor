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
