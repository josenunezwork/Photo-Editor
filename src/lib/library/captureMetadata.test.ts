import { describe, expect, it } from 'vitest';

import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';

import {
  MAX_CAPTURE_ASCII_COUNT,
  MAX_CAPTURE_SCAN_BYTES,
  MAX_CAPTURE_STRING_BYTES,
  MAX_IFD_ENTRIES,
  parseCaptureMetadata,
  readCaptureMetadata,
} from './captureMetadata';

// --- Fixture builders (crafted bytes; no real photos in the repo) ------------

const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;

interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  /** Inline four-byte value field, or the offset of an out-of-line value. */
  value: number;
  /** Out-of-line payload appended after the directories; sets `value` to its offset. */
  payload?: Uint8Array;
}

function asciiBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length + 1);
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = value.charCodeAt(index);
  }
  return bytes;
}

class TiffWriter {
  private readonly little: boolean;

  private readonly chunks: number[] = [];

  constructor(little: boolean) {
    this.little = little;
  }

  get length(): number {
    return this.chunks.length;
  }

  u8(value: number): void {
    this.chunks.push(value & 0xff);
  }

  u16(value: number): void {
    const high = (value >> 8) & 0xff;
    const low = value & 0xff;
    if (this.little) {
      this.chunks.push(low, high);
    } else {
      this.chunks.push(high, low);
    }
  }

  u32(value: number): void {
    const bytes = [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    this.chunks.push(...(this.little ? bytes.reverse() : bytes));
  }

  raw(bytes: Uint8Array): void {
    for (const byte of bytes) {
      this.chunks.push(byte);
    }
  }

  at(offset: number, writer: (scratch: TiffWriter) => void): void {
    const scratch = new TiffWriter(this.little);
    writer(scratch);
    const bytes = scratch.bytes();
    for (let index = 0; index < bytes.length; index += 1) {
      this.chunks[offset + index] = bytes[index] as number;
    }
  }

  bytes(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}

/**
 * Builds a TIFF stream: header, IFD0, an optional Exif sub-IFD, then every
 * out-of-line payload. Offsets are patched once the payload region is placed.
 */
function tiffStream(options: {
  little?: boolean;
  magic?: number;
  ifd0: IfdEntry[];
  exif?: IfdEntry[];
  /** Overrides the IFD0 offset written into the header (for malformed cases). */
  ifd0Offset?: number;
  /** Overrides the IFD0 entry count written to disk (for over-cap cases). */
  ifd0EntryCountOverride?: number;
}): Uint8Array {
  const little = options.little ?? true;
  const writer = new TiffWriter(little);

  writer.u16(little ? 0x4949 : 0x4d4d);
  writer.u16(options.magic ?? 42);
  writer.u32(options.ifd0Offset ?? 8);

  // TIFF left-justifies a value that fits inside the four-byte value field, so a
  // SHORT occupies the first two bytes — writing it as a u32 would silently zero
  // it out under `MM` byte order, which is exactly the bug this mirrors correctly.
  const writeEntry = (entry: IfdEntry): void => {
    writer.u16(entry.tag);
    writer.u16(entry.type);
    writer.u32(entry.count);
    if (entry.type === TYPE_SHORT) {
      writer.u16(entry.value);
      writer.u16(0);
    } else {
      writer.u32(entry.value);
    }
  };

  const ifd0Count = options.ifd0EntryCountOverride ?? options.ifd0.length;
  writer.u16(ifd0Count);
  const ifd0EntriesStart = writer.length;
  for (const entry of options.ifd0) {
    writeEntry(entry);
  }
  writer.u32(0); // no IFD1

  const exifStart = writer.length;
  if (options.exif) {
    writer.u16(options.exif.length);
    for (const entry of options.exif) {
      writeEntry(entry);
    }
    writer.u32(0);
  }

  // Place every out-of-line payload and patch its owning entry's value field.
  const patch = (entries: IfdEntry[], entriesStart: number): void => {
    entries.forEach((entry, index) => {
      if (!entry.payload) {
        return;
      }
      const payloadOffset = writer.length;
      writer.raw(entry.payload);
      if (writer.length % 2 === 1) {
        writer.u8(0);
      }
      writer.at(entriesStart + index * 12 + 8, (scratch) => {
        scratch.u32(payloadOffset);
      });
    });
  };

  patch(options.ifd0, ifd0EntriesStart);
  if (options.exif) {
    patch(options.exif, exifStart + 2);
  }

  // Point the Exif sub-IFD pointer entry (if present) at the real sub-IFD.
  options.ifd0.forEach((entry, index) => {
    if (entry.tag === 0x8769 && options.exif) {
      writer.at(ifd0EntriesStart + index * 12 + 8, (scratch) => {
        scratch.u32(exifStart);
      });
    }
  });

  return writer.bytes();
}

/** Wraps a TIFF stream in a minimal JPEG with an `Exif\0\0` APP1 segment. */
function jpegWithExif(tiff: Uint8Array, extraSegments: Uint8Array[] = []): Uint8Array {
  const header = [0xff, 0xd8];
  const leading: number[] = [];
  for (const segment of extraSegments) {
    leading.push(...segment);
  }
  const payloadLength = 6 + tiff.length + 2;
  const app1 = [
    0xff,
    0xe1,
    (payloadLength >> 8) & 0xff,
    payloadLength & 0xff,
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00,
    ...tiff,
  ];
  // SOS + a byte of "scan data" + EOI so the fixture is a plausible JPEG.
  return Uint8Array.from([...header, ...leading, ...app1, 0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9]);
}

/** A well-formed APPn filler segment of `payloadBytes` zero bytes. */
function fillerSegment(marker: number, payloadBytes: number): Uint8Array {
  const length = payloadBytes + 2;
  return Uint8Array.from([0xff, marker, (length >> 8) & 0xff, length & 0xff, ...new Array<number>(payloadBytes).fill(0)]);
}

/** The canonical happy-path entry set: make, model, orientation, Exif pointer. */
function standardIfd0(orientation = 6): IfdEntry[] {
  return [
    { tag: 0x010f, type: TYPE_ASCII, count: 9, value: 0, payload: asciiBytes('FUJIFILM') },
    { tag: 0x0110, type: TYPE_ASCII, count: 5, value: 0, payload: asciiBytes('X-T5') },
    { tag: 0x0112, type: TYPE_SHORT, count: 1, value: orientation },
    { tag: 0x8769, type: TYPE_LONG, count: 1, value: 0 },
  ];
}

function standardExifIfd(dateTimeOriginal = '2024:05:17 09:31:02'): IfdEntry[] {
  return [
    { tag: 0x9003, type: TYPE_ASCII, count: 20, value: 0, payload: asciiBytes(dateTimeOriginal) },
  ];
}

/**
 * The narrow slice of `Blob` {@link readCaptureMetadata} actually touches, so a
 * test can instrument `slice` without subclassing `Blob` (whose `size` is a
 * prototype getter and therefore cannot be shadowed by assignment).
 */
function asBlob(stub: {
  size: number;
  slice: (start?: number, end?: number) => Blob;
  arrayBuffer: () => Promise<ArrayBuffer>;
}): Blob {
  return stub as unknown as Blob;
}

/** Local-zone epoch ms for an EXIF wall-clock string (the parser's contract). */
function localEpoch(year: number, month: number, day: number, hour: number, minute: number, second: number): number {
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

// --- Happy path --------------------------------------------------------------

describe('parseCaptureMetadata — JPEG/APP1', () => {
  it('reads capture time, make, model, and orientation from a little-endian EXIF block', () => {
    const bytes = jpegWithExif(tiffStream({ little: true, ifd0: standardIfd0(), exif: standardExifIfd() }));

    expect(parseCaptureMetadata(bytes)).toEqual({
      capturedAt: localEpoch(2024, 5, 17, 9, 31, 2),
      make: 'FUJIFILM',
      model: 'X-T5',
      orientation: 6,
    });
  });

  it('reads the same facts from a big-endian (MM) EXIF block', () => {
    const bytes = jpegWithExif(tiffStream({ little: false, ifd0: standardIfd0(1), exif: standardExifIfd() }));

    expect(parseCaptureMetadata(bytes)).toEqual({
      capturedAt: localEpoch(2024, 5, 17, 9, 31, 2),
      make: 'FUJIFILM',
      model: 'X-T5',
      orientation: 1,
    });
  });

  it('skips intervening APPn segments to reach the EXIF APP1', () => {
    const bytes = jpegWithExif(
      tiffStream({ ifd0: standardIfd0(), exif: standardExifIfd() }),
      [fillerSegment(0xe0, 14), fillerSegment(0xed, 64)],
    );

    expect(parseCaptureMetadata(bytes)?.model).toBe('X-T5');
  });

  it('falls back to DateTimeDigitized, then to IFD0 DateTime', () => {
    const digitized = jpegWithExif(tiffStream({
      ifd0: standardIfd0(),
      exif: [{ tag: 0x9004, type: TYPE_ASCII, count: 20, value: 0, payload: asciiBytes('2021:01:02 03:04:05') }],
    }));
    expect(parseCaptureMetadata(digitized)?.capturedAt).toBe(localEpoch(2021, 1, 2, 3, 4, 5));

    const tiffDateTime = jpegWithExif(tiffStream({
      ifd0: [
        ...standardIfd0().filter((entry) => entry.tag !== 0x8769),
        { tag: 0x0132, type: TYPE_ASCII, count: 20, value: 0, payload: asciiBytes('1999:12:31 23:59:59') },
      ],
    }));
    expect(parseCaptureMetadata(tiffDateTime)?.capturedAt).toBe(localEpoch(1999, 12, 31, 23, 59, 59));
  });

  it('reads a four-byte-or-shorter ASCII value stored inline in the entry', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        // "AB\0" packed into the value field itself (little-endian byte order).
        { tag: 0x0110, type: TYPE_ASCII, count: 3, value: 0x00004241 },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ model: 'AB' });
  });
});

describe('parseCaptureMetadata — bare TIFF container', () => {
  it('walks a TIFF stream that is not wrapped in a JPEG', () => {
    const bytes = tiffStream({ ifd0: standardIfd0(3), exif: standardExifIfd('2020:02:29 12:00:00') });

    expect(parseCaptureMetadata(bytes)).toEqual({
      capturedAt: localEpoch(2020, 2, 29, 12, 0, 0),
      make: 'FUJIFILM',
      model: 'X-T5',
      orientation: 3,
    });
  });
});

// --- Nothing to read ---------------------------------------------------------

describe('parseCaptureMetadata — absent metadata', () => {
  it('returns null for a JPEG with no APP1 EXIF segment', () => {
    const bytes = Uint8Array.from([0xff, 0xd8, ...fillerSegment(0xe0, 14), 0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9]);
    expect(parseCaptureMetadata(bytes)).toBeNull();
  });

  it('returns null for PNG, WebP, and empty buffers', () => {
    expect(parseCaptureMetadata(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeNull();
    expect(parseCaptureMetadata(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBeNull();
    expect(parseCaptureMetadata(new Uint8Array(0))).toBeNull();
  });

  it('returns null rather than an empty object when no wanted tag is present', () => {
    const bytes = jpegWithExif(tiffStream({
      // ImageWidth — a real tag this parser deliberately does not extract.
      ifd0: [{ tag: 0x0100, type: TYPE_SHORT, count: 1, value: 4000 }],
    }));

    expect(parseCaptureMetadata(bytes)).toBeNull();
  });
});

// --- Hostile / malformed input (fail closed, never throw) --------------------

describe('parseCaptureMetadata — hostile input', () => {
  it('rejects a bad TIFF magic number', () => {
    const bytes = jpegWithExif(tiffStream({ magic: 0x2a2a, ifd0: standardIfd0(), exif: standardExifIfd() }));
    expect(parseCaptureMetadata(bytes)).toBeNull();
  });

  it('rejects an IFD0 offset that points outside the stream', () => {
    const bytes = jpegWithExif(tiffStream({ ifd0Offset: 0x7fff_0000, ifd0: standardIfd0(), exif: standardExifIfd() }));
    expect(parseCaptureMetadata(bytes)).toBeNull();
  });

  it('rejects an IFD claiming more than the entry cap', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: standardIfd0(),
      ifd0EntryCountOverride: MAX_IFD_ENTRIES + 1,
    }));

    expect(parseCaptureMetadata(bytes)).toBeNull();
  });

  it('rejects an entry count that overruns the buffer without allocating for it', () => {
    const bytes = jpegWithExif(tiffStream({ ifd0: standardIfd0(), ifd0EntryCountOverride: MAX_IFD_ENTRIES }));
    expect(parseCaptureMetadata(bytes)).toBeNull();
  });

  it('ignores an ASCII entry whose claimed count exceeds the hard cap', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x010f, type: TYPE_ASCII, count: 0xffff_ffff, value: 8 },
        { tag: 0x0110, type: TYPE_ASCII, count: MAX_CAPTURE_ASCII_COUNT + 1, value: 8 },
        { tag: 0x0112, type: TYPE_SHORT, count: 1, value: 2 },
      ],
    }));

    // Only the well-formed orientation survives; neither huge claim allocates.
    expect(parseCaptureMetadata(bytes)).toEqual({ orientation: 2 });
  });

  it('ignores an ASCII entry whose value offset points outside the stream', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x010f, type: TYPE_ASCII, count: 32, value: 0x0fff_ff00 },
        { tag: 0x0112, type: TYPE_SHORT, count: 1, value: 8 },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ orientation: 8 });
  });

  it('truncates a long ASCII value to the string byte cap instead of trusting the count', () => {
    const long = 'M'.repeat(MAX_CAPTURE_ASCII_COUNT - 1);
    const bytes = jpegWithExif(tiffStream({
      ifd0: [{ tag: 0x0110, type: TYPE_ASCII, count: MAX_CAPTURE_ASCII_COUNT, value: 0, payload: asciiBytes(long) }],
    }));

    expect(parseCaptureMetadata(bytes)?.model).toHaveLength(MAX_CAPTURE_STRING_BYTES);
  });

  it('rejects an ASCII value carrying non-printable bytes', () => {
    const hostile = Uint8Array.from([0x41, 0x1b, 0x5b, 0x33, 0x31, 0x6d, 0x00]);
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x0110, type: TYPE_ASCII, count: hostile.length, value: 0, payload: hostile },
        { tag: 0x0112, type: TYPE_SHORT, count: 1, value: 1 },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ orientation: 1 });
  });

  it('terminates when the Exif sub-IFD pointer loops back to IFD0', () => {
    // Pointer value 8 == IFD0's own offset. One descent, no recursion, no hang.
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x0112, type: TYPE_SHORT, count: 1, value: 5 },
        { tag: 0x8769, type: TYPE_LONG, count: 1, value: 8 },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ orientation: 5 });
  });

  it('ignores an Exif sub-IFD pointer aimed outside the stream', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x0112, type: TYPE_SHORT, count: 1, value: 4 },
        { tag: 0x8769, type: TYPE_LONG, count: 1, value: 0x7fff_0000 },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ orientation: 4 });
  });

  it('survives truncation at every prefix length of a valid file', () => {
    const bytes = jpegWithExif(tiffStream({ ifd0: standardIfd0(), exif: standardExifIfd() }));

    for (let length = 0; length < bytes.length; length += 1) {
      expect(() => parseCaptureMetadata(bytes.subarray(0, length))).not.toThrow();
    }
  });

  it('never throws on random bytes with a JPEG or TIFF magic prefix', () => {
    // Deterministic LCG so a failure is reproducible without a seed report.
    let seed = 0x1234_5678;
    const noise = (length: number): Uint8Array => {
      const bytes = new Uint8Array(length);
      for (let index = 0; index < length; index += 1) {
        seed = (seed * 1_103_515_245 + 12_345) & 0x7fff_ffff;
        bytes[index] = (seed >>> 8) & 0xff;
      }
      return bytes;
    };

    for (let trial = 0; trial < 200; trial += 1) {
      const jpeg = noise(512);
      jpeg[0] = 0xff;
      jpeg[1] = 0xd8;
      expect(() => parseCaptureMetadata(jpeg)).not.toThrow();

      const tiff = noise(512);
      tiff[0] = 0x49;
      tiff[1] = 0x49;
      tiff[2] = 42;
      tiff[3] = 0;
      expect(() => parseCaptureMetadata(tiff)).not.toThrow();
    }
  });
});

// --- Field validation --------------------------------------------------------

describe('parseCaptureMetadata — field validation', () => {
  it('drops an orientation outside the 1–8 range', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x0112, type: TYPE_SHORT, count: 1, value: 9 },
        { tag: 0x0110, type: TYPE_ASCII, count: 5, value: 0, payload: asciiBytes('X-T5') },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ model: 'X-T5' });
  });

  it('drops an orientation stored with the wrong field type', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x0112, type: TYPE_LONG, count: 1, value: 3 },
        { tag: 0x0110, type: TYPE_ASCII, count: 5, value: 0, payload: asciiBytes('X-T5') },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ model: 'X-T5' });
  });

  it('drops unparseable, blank, and calendar-impossible capture times', () => {
    for (const date of ['    :  :     :  :  ', '2024-05-17 09:31:02', '2024:13:01 00:00:00', '2024:02:31 10:00:00', 'not a date']) {
      const bytes = jpegWithExif(tiffStream({
        ifd0: [{ tag: 0x0112, type: TYPE_SHORT, count: 1, value: 1 }, { tag: 0x8769, type: TYPE_LONG, count: 1, value: 0 }],
        exif: [{ tag: 0x9003, type: TYPE_ASCII, count: date.length + 1, value: 0, payload: asciiBytes(date) }],
      }));

      expect(parseCaptureMetadata(bytes)).toEqual({ orientation: 1 });
    }
  });

  it('accepts a leap-day capture time', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [{ tag: 0x8769, type: TYPE_LONG, count: 1, value: 0 }],
      exif: standardExifIfd('2024:02:29 06:00:00'),
    }));

    expect(parseCaptureMetadata(bytes)?.capturedAt).toBe(localEpoch(2024, 2, 29, 6, 0, 0));
  });

  it('trims surrounding whitespace and drops all-whitespace strings', () => {
    const bytes = jpegWithExif(tiffStream({
      ifd0: [
        { tag: 0x010f, type: TYPE_ASCII, count: 14, value: 0, payload: asciiBytes('  Canon Inc.  ') },
        { tag: 0x0110, type: TYPE_ASCII, count: 5, value: 0, payload: asciiBytes('    ') },
      ],
    }));

    expect(parseCaptureMetadata(bytes)).toEqual({ make: 'Canon Inc.' });
  });
});

// --- Blob entry point --------------------------------------------------------

describe('readCaptureMetadata', () => {
  it('reads capture metadata from a Blob', async () => {
    const bytes = jpegWithExif(tiffStream({ ifd0: standardIfd0(), exif: standardExifIfd() }));
    const blob = new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'image/jpeg' });

    await expect(readCaptureMetadata(blob)).resolves.toEqual({
      capturedAt: localEpoch(2024, 5, 17, 9, 31, 2),
      make: 'FUJIFILM',
      model: 'X-T5',
      orientation: 6,
    });
  });

  it('inspects at most the bounded prefix of a large file', async () => {
    const bytes = jpegWithExif(tiffStream({ ifd0: standardIfd0(), exif: standardExifIfd() }));
    // 1 MiB of trailing "pixel data" the reader must never pull into memory.
    const tail = new Uint8Array(1024 * 1024);
    const blob = new Blob(
      [uint8ArrayToArrayBuffer(bytes), uint8ArrayToArrayBuffer(tail)],
      { type: 'image/jpeg' },
    );
    const sliced: number[] = [];
    // A stand-in rather than a real Blob subclass: `Blob.prototype.size` is a
    // getter, so it cannot be shadowed by assignment.
    const instrumented = asBlob({
      size: blob.size,
      slice: (start?: number, end?: number) => {
        sliced.push(end ?? blob.size);
        return blob.slice(start, end);
      },
      arrayBuffer: () => blob.arrayBuffer(),
    });

    await expect(readCaptureMetadata(instrumented)).resolves.toMatchObject({ model: 'X-T5' });
    expect(sliced).toEqual([MAX_CAPTURE_SCAN_BYTES]);
  });

  it('finds the taken date of a TIFF whose main directory lies behind the pixels', async () => {
    // As macOS writes it: header, Exif directory, pixels, main directory with the date of the last edit.
    const pixelsEnd = 1024 * 1024;
    const file = new Uint8Array(pixelsEnd + 256);
    const view = new DataView(file.buffer);
    const entry = (at: number, tag: number, type: number, count: number, value: number) => {
      view.setUint16(at, tag, true);
      view.setUint16(at + 2, type, true);
      view.setUint32(at + 4, count, true);
      view.setUint32(at + 8, value, true);
    };
    file.set([0x49, 0x49, 42, 0]);
    view.setUint32(4, pixelsEnd, true);
    view.setUint16(8, 1, true);
    entry(10, 0x9003, TYPE_ASCII, 20, 26);
    file.set(asciiBytes('2026:07:04 15:30:12'), 26);
    view.setUint16(pixelsEnd, 2, true);
    entry(pixelsEnd + 2, 0x0132, TYPE_ASCII, 20, pixelsEnd + 30);
    entry(pixelsEnd + 14, 0x8769, TYPE_LONG, 1, 8);
    file.set(asciiBytes('2026:12:01 09:00:00'), pixelsEnd + 30);

    await expect(readCaptureMetadata(new Blob([file]))).resolves.toEqual({
      capturedAt: localEpoch(2026, 7, 4, 15, 30, 12),
    });
  });

  it('resolves null instead of throwing when the blob cannot be read', async () => {
    const broken = asBlob({
      size: 128,
      slice: () => {
        throw new Error('read failed');
      },
      arrayBuffer: () => Promise.reject(new Error('read failed')),
    });

    await expect(readCaptureMetadata(broken)).resolves.toBeNull();
  });
});
