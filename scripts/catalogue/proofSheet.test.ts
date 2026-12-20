import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import * as decodeModule from '../marketplaceBatch/decode';
import type { MethodRunRow } from './methodRun';
import { methodContactSheet, writeMethodProofSheet } from './proofSheet';
import { methodExceptionReport } from './report';

function makePng(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return encodeRgba8Png({ width, height, data });
}

describe('writeMethodProofSheet', () => {
  it('writes PDF, PNG, and JPEG proof sheets from a method run receipt and refuses writing into --in', async () => {
    const root = await mkdtemp(join(tmpdir(), 'proof-sheet-cli-'));
    try {
      const input = join(root, 'in');
      const out = join(root, 'out');
      await mkdir(input);
      await mkdir(out);

      const rows: MethodRunRow[] = [];
      for (let i = 1; i <= 7; i += 1) {
        const srcName = `item-${i}.png`;
        const outName = `000${i}-${srcName}-result.png`;
        await writeFile(join(input, srcName), makePng(80, 80, [40 + i * 10, 80, 120]));
        await writeFile(join(out, outName), makePng(100, 100, [255, 255, 255]));
        rows.push({
          source: srcName,
          sourceSha256: '0'.repeat(64),
          originalUnchanged: true,
          status: 'written',
          failures: [],
          outputs: [{ path: outName, sha256: '1'.repeat(64), verified: true }],
        });
      }
      await writeFile(join(input, 'check-me.png'), makePng(80, 80, [180, 40, 40]));
      rows.push({
        source: 'check-me.png',
        sourceSha256: '0'.repeat(64),
        originalUnchanged: true,
        status: 'needs-check',
        failures: ['more-than-one-product'],
        outputs: [],
      });

      await writeFile(join(out, 'receipt.json'), JSON.stringify({ rows }, null, 2));
      const version = await handBuiltMethodVersion({
        ...HAND_BUILT_DEFAULTS,
        name: 'Shop Look',
        request: 'White square',
        size: { width: 600, height: 600 },
      });

      await expect(
        writeMethodProofSheet({
          method: version,
          input,
          out,
          file: join(input, 'proof.pdf'),
        }),
      ).rejects.toThrow(/input directory/i);

      const pdfOut = join(out, 'proof-sheet.pdf');
      const pdfReceipt = await writeMethodProofSheet({
        method: version,
        input,
        out,
        file: pdfOut,
        pairsPerPage: 6,
        photos: 'all',
        date: new Date('2026-11-18T12:00:00Z'),
      });
      expect(pdfReceipt).toMatchObject({
        format: 'pdf',
        pages: 3,
        written: 7,
        needsCheck: 1,
      });
      const pdfBytes = await readFile(pdfOut);
      const pdfText = pdfBytes.toString('latin1');
      expect(pdfText.startsWith('%PDF-1.7')).toBe(true);
      expect(pdfText).toContain('/Count 3');

      const pngOut = join(out, 'proof-sheet.png');
      const pngReceipt = await writeMethodProofSheet({
        method: version.definition,
        input,
        out,
        file: pngOut,
        pairsPerPage: 12,
        photos: 'written',
      });
      expect(pngReceipt).toMatchObject({
        format: 'png',
        pages: 1,
        written: 7,
        needsCheck: 0,
      });
      const pngBytes = await readFile(pngOut);
      expect(Array.from(pngBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

      const jpgOut = join(out, 'proof-sheet.jpg');
      const jpgReceipt = await writeMethodProofSheet({
        method: version,
        input,
        out,
        file: jpgOut,
        pairsPerPage: 12,
        photos: 'all',
      });
      expect(jpgReceipt).toMatchObject({
        format: 'jpeg',
        pages: 2,
      });
      const jpgBytes = await readFile(jpgOut);
      expect(Array.from(jpgBytes.subarray(0, 2))).toEqual([0xff, 0xd8]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('decodes WebP and DNG before-sources into proof-sheet pixels and closes fallback browser decoder once', async () => {
    const root = await mkdtemp(join(tmpdir(), 'proof-sheet-decode-parity-'));
    try {
      const input = join(root, 'in');
      const missingInput = join(root, 'missing-in');
      const out = join(root, 'out');
      await mkdir(input);
      await mkdir(missingInput);
      await mkdir(out);

      const webpBytes = await readFile(resolve('native/colour-wasm/testdata/webp-lossy.webp'));
      const dngBytes = writeSyntheticDng({
        patches: [[200, 60, 40], [60, 160, 80], [50, 80, 190], [128, 128, 128]],
        columns: 2,
        patchSize: 16,
      }).bytes;
      await writeFile(join(input, 'shot.webp'), webpBytes);
      await writeFile(join(input, 'raw.dng'), dngBytes);
      await writeFile(join(out, '0001-shot.webp-result.png'), makePng(100, 100, [255, 255, 255]));
      await writeFile(join(out, '0002-raw.dng-result.png'), makePng(100, 100, [255, 255, 255]));

      const rows: MethodRunRow[] = [
        {
          source: 'shot.webp',
          sourceSha256: '0'.repeat(64),
          originalUnchanged: true,
          status: 'written',
          failures: [],
          outputs: [{ path: '0001-shot.webp-result.png', sha256: '1'.repeat(64), verified: true }],
        },
        {
          source: 'raw.dng',
          sourceSha256: '0'.repeat(64),
          originalUnchanged: true,
          status: 'written',
          failures: [],
          outputs: [{ path: '0002-raw.dng-result.png', sha256: '1'.repeat(64), verified: true }],
        },
      ];
      const version = await handBuiltMethodVersion({
        ...HAND_BUILT_DEFAULTS,
        name: 'Shop Look',
        request: 'White square',
        size: { width: 600, height: 600 },
      });
      const fixedDate = new Date('2026-11-18T12:00:00Z');
      const withDecoded = join(out, 'decoded.png');
      const withoutDecoded = join(out, 'blank.png');

      await writeMethodProofSheet({
        method: version,
        input,
        out,
        file: withDecoded,
        projectName: 'parity',
        rows,
        date: fixedDate,
      });
      await writeMethodProofSheet({
        method: version,
        input: missingInput,
        out,
        file: withoutDecoded,
        projectName: 'parity',
        rows,
        date: fixedDate,
      });

      const decodedSheet = await readFile(withDecoded);
      const blankSheet = await readFile(withoutDecoded);
      // Rendered WebP and DNG before thumbnails must differ from the missing-source blank frame.
      expect(decodedSheet.equals(blankSheet)).toBe(false);

      const close = vi.fn(async () => {});
      const decodeToSrgb = vi.fn(async (): Promise<decodeModule.DecodeResult> => ({
        ok: true,
        source: { format: 'webp', width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(180), orientation: 1, alphaInput: false },
      }));
      const startSpy = vi.spyOn(decodeModule, 'startBrowserColorDecoder').mockResolvedValue({ decodeToSrgb, close });
      const previous = process.env.GIMPSHOP_COLOUR_DECODER;
      process.env.GIMPSHOP_COLOUR_DECODER = 'legacy';
      try {
        await writeMethodProofSheet({
          method: version,
          input,
          out,
          file: join(out, 'legacy.png'),
          projectName: 'parity',
          rows: [rows[0]!],
          date: fixedDate,
        });
        expect(startSpy).toHaveBeenCalledTimes(1);
        expect(decodeToSrgb).toHaveBeenCalledTimes(1);
        expect(close).toHaveBeenCalledTimes(1);
      } finally {
        if (previous === undefined) delete process.env.GIMPSHOP_COLOUR_DECODER;
        else process.env.GIMPSHOP_COLOUR_DECODER = previous;
        startSpy.mockRestore();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

it('shows each held photo under its reason, including originals with no draft and unavailable previews', () => {
  const source = {
    source: 'lockers/a & <b>.png', sourceSha256: '0'.repeat(64), originalUnchanged: true,
    status: 'needs-check' as const, failures: ['overlay-text'], outputs: [],
  };
  const rows: MethodRunRow[] = [
    source,
    { ...source, source: 'draft #1.jpg', failures: ['subject-fill:outside-band'],
      outputs: [{ path: 'needs-check/0001-draft #1.jpg-result.png', sha256: '1'.repeat(64), verified: true }] },
    { ...source, source: 'missing.jpg', sourceSha256: null, originalUnchanged: null, failures: ['source-unavailable'] },
    { ...source, source: 'out-of-tree.jpg', originalUnchanged: false },
    { ...source, source: 'accepted.png', status: 'written', failures: [] },
  ];
  const sheet = methodContactSheet(rows, methodExceptionReport('digest', rows), '/private/shop inputs', '/private/run');
  expect(sheet.match(/<figure>/gu)).toHaveLength(4);
  expect(sheet).toContain('overlay-text (2)');
  expect(sheet).toContain('subject-fill (1)');
  expect(sheet).toContain('src="../shop%20inputs/lockers/a%20%26%20%3Cb%3E.png"');
  expect(sheet).toContain('alt="Original for lockers/a &amp; &lt;b&gt;.png"');
  expect(sheet).toContain('src="needs-check/0001-draft%20%231.jpg-result.png"');
  expect(sheet).toContain('alt="Draft for draft #1.jpg"');
  expect(sheet.match(/Preview unavailable/gu)).toHaveLength(2);
  expect(sheet).not.toContain('accepted.png');
});
