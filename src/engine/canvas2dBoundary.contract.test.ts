import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';

/*
 * The engine composites on WebGL2; a 2D canvas is a lossy, premultiplied-alpha detour. This
 * contract fixes where one may appear in the lower layers: `getContext('2d')` only in the
 * allowlisted files below, and a `putImageData` + `convertToBlob|toBlob` pair (a straight-alpha
 * round trip through a 2D canvas) only in an allowlisted file too.
 *
 * Shrink-only: an allowlist entry whose file no longer matches fails, so the list can only get
 * shorter. Adding an entry needs a reason and is the owner-visible act of widening the boundary.
 */

const SRC_ROOT = resolve(import.meta.dirname, '..');
const SCANNED = ['engine', 'lib/export', 'model', 'tools'];

const CONTEXT_2D_ALLOWLIST: Readonly<Record<string, string>> = {
  'engine/CompositorReadback.ts': 'Readback flip of an already-composited frame for a 2D snapshot; no compositing.',
  'lib/export/exportEncoders.ts': 'Browser image encoders (AVIF/JPEG/WebP/PNG) accept only a canvas; this is the encode edge.',
  'lib/export/exportEncode.worker.ts': 'The same encode edge, inside the export worker (OffscreenCanvas).',
};

const ROUND_TRIP_ALLOWLIST: Readonly<Record<string, string>> = {
  'lib/export/exportEncoders.ts': 'putImageData then convertToBlob/toBlob is how the browser encoders are fed.',
};

/** Project screens that still read a photo's small picture through a <canvas>. No new names. */
const PAGE_CANVAS_STILL: readonly string[] = [
  'ui/projects/duplicates-lazy/projectDuplicateScan.ts', 'ui/projects/families-lazy/projectFamilyScan.ts', 'ui/projects/projectTileEnergy.ts',
];

const CONTEXT_2D = /getContext\(\s*['"`]2d['"`]/;
const PUT_IMAGE_DATA = /\bputImageData\b/;
const BLOB_ENCODE = /\b(?:convertToBlob|toBlob)\b/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.(?:ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

interface Scan { readonly files: number; readonly context2d: string[]; readonly roundTrip: string[] }

function scan(read: (path: string) => string = (path) => readFileSync(path, 'utf8')): Scan {
  const context2d: string[] = [];
  const roundTrip: string[] = [];
  let files = 0;
  for (const root of SCANNED) {
    for (const path of sourceFiles(join(SRC_ROOT, root))) {
      files += 1;
      const code = codeOnly(read(path));
      const name = relative(SRC_ROOT, path).split('\\').join('/');
      if (CONTEXT_2D.test(code)) context2d.push(name);
      if (PUT_IMAGE_DATA.test(code) && BLOB_ENCODE.test(code)) roundTrip.push(name);
    }
  }
  return { files, context2d: context2d.sort(), roundTrip: roundTrip.sort() };
}

describe('canvas-2D boundary', () => {
  const result = scan();

  it('scans a real population', () => {
    expect(result.files).toBeGreaterThan(50);
  });

  it("allows getContext('2d') only in the allowlisted files, and the allowlist has no stale entry", () => {
    expect(result.context2d).toEqual(Object.keys(CONTEXT_2D_ALLOWLIST).sort());
  });

  it('allows a putImageData + blob-encode round trip only in the allowlisted files, with no stale entry', () => {
    expect(result.roundTrip).toEqual(Object.keys(ROUND_TRIP_ALLOWLIST).sort());
  });

  /*
   * macOS shares a <canvas> made for reading with its window server. The first one in a page waits for that connection on the
   * page's own thread, and on one Mac it took five seconds: the window stood still at the first press that drew a layer's
   * small picture. An OffscreenCanvas reads the same pixels without it.
   */
  it('reads pixels back through an OffscreenCanvas, never through a <canvas> of the page', () => {
    const reading = sourceFiles(SRC_ROOT).filter((path) => {
      const source = readFileSync(path, 'utf8');
      if (!source.includes('willReadFrequently')) return false;
      const code = codeOnly(source);
      return code.includes('willReadFrequently') && /createElement\(\s*['"`]canvas['"`]/.test(code) && !code.includes('OffscreenCanvas');
    }).map((path) => relative(SRC_ROOT, path).split('\\').join('/'));
    expect(reading.filter((name) => !PAGE_CANVAS_STILL.includes(name))).toEqual([]);
  });

  it('flags a new 2D context or round trip (the scanner reaches both predicates)', () => {
    const fake = scan((path) => path.endsWith('Compositor.ts')
      ? "const c = canvas.getContext('2d'); c.putImageData(d, 0, 0); canvas.toBlob(cb);"
      : readFileSync(path, 'utf8'));
    expect(fake.context2d).toContain('engine/Compositor.ts');
    expect(fake.roundTrip).toContain('engine/Compositor.ts');
  });
});
