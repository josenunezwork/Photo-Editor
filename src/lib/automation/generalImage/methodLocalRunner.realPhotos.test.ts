import { devPhotosPath } from '@/test/devPhotos';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it } from 'vitest';
import { buildLocalMethodMarkEvidence, encodeReplacementMarkPng, findBrandMark, learnBrandMarks } from './methodBrandMarks';
import { runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { CAPABILITY_SUBJECT_ROUTE } from './methodLocalSubject';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { buildMethodCapabilityBinding } from './methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from './capability/capabilityProof';
import {
  CORNER_LOGO_CAPABILITY,
  downsampleArea256,
  RED_OVERLAY_CAPABILITY,
} from './capability/capabilityTestFixtures';
import { openNodeCapabilitySandbox } from '@/../scripts/catalogue/capabilityNodeSandbox';

// Real-photo tests split out of `methodLocalRunner.test.ts` so the synthetic suite runs without reading
// development shop fixtures. The white studio Look and synthetic mark helper are copied here rather than
// imported from `methodLocalRunner.test.ts` so running this file does not execute that suite.
async function whiteMethod() {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background and centred product', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 120, height: 120, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.1 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ], recipe: { id: 'white', name: 'White', description: 'Local studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('subject-position'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.025 },
        { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0.04 },
        { ...await localMethodIdentity('background-evenness'), scope: 'background', unit: 'channel-rms', required: true, maximum: 4 },
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' },
  };
}

function studioProductWithCornerMark(options: {
  width?: number;
  height?: number;
  productBox?: { x: number; y: number; w: number; h: number; rgb?: readonly [number, number, number] };
  secondProductBox?: { x: number; y: number; w: number; h: number };
  withMark?: boolean;
  fullBleedBackdrop?: boolean;
} = {}): LocalMethodSource {
  const width = options.width ?? 240, height = options.height ?? 240;
  const rgba = new Uint8Array(width * height * 4);
  const bg = options.fullBleedBackdrop ? [95, 102, 112, 255] : [255, 255, 255, 255];
  for (let i = 0; i < width * height; i++) rgba.set(bg, i * 4);
  const pb = options.productBox ?? { x: 64, y: 40, w: 112, h: 140 };
  const prgb = options.productBox?.rgb ?? [62, 78, 98];
  for (let y = pb.y; y < pb.y + pb.h; y++) {
    for (let x = pb.x; x < pb.x + pb.w; x++) rgba.set([prgb[0], prgb[1], prgb[2], 255], (y * width + x) * 4);
  }
  if (options.secondProductBox) {
    const b2 = options.secondProductBox;
    for (let y = b2.y; y < b2.y + b2.h; y++) {
      for (let x = b2.x; x < b2.x + b2.w; x++) rgba.set([48, 56, 68, 255], (y * width + x) * 4);
    }
  }
  if (options.withMark !== false) {
    const mx = width - 56, my = height - 22, mw = 48, mh = 16;
    for (let y = my; y < my + mh; y++) {
      for (let x = mx; x < mx + mw; x++) {
        const border = x === mx || x === mx + mw - 1 || y === my || y === my + mh - 1;
        const innerText = y >= my + 5 && y < my + 11 && x >= mx + 8 && x < mx + mw - 8 && ((x - mx) % 6) < 4;
        const rgb = innerText ? [255, 255, 255] : border ? [12, 42, 82] : [20, 88, 156];
        rgba.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
      }
    }
  }
  return { width, height, rgba, identity: 'studio', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

const paintBox = (buf: Uint8Array, bw: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
  for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
    buf.set([rgb[0], rgb[1], rgb[2], 255], (y * bw + x) * 4);
  }
};

describe('brand marks, overlay text, enlargement cap, and keep-size policies (real SMB photos)', () => {
  it('centres reported locker photos horizontally after clearing the old badge without speck-induced left shift', async () => {
    const lockersDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
      devPhotosPath('smb/lockers'),
    ].find(dir => existsSync(join(dir, '78-66165gy-u_f.jpg')) && existsSync(join(dir, '17-72024BL-U_f1.jpg')));
    if (!lockersDir) return;
    const decodeJpeg = async (file: string) => {
      const dec = jpeg.decode(await readFile(join(lockersDir, file)), { useTArray: true, maxResolutionInMP: 100 });
      return { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
    };
    const files = (await readSmbLockerPhotoNames(join(lockersDir, '..'))).filter(f => f.endsWith('.jpg'));
    const imgs = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
    // Learn from the locker catalogue (first 25 JPEGs + target photos with corner badges include enough distinct witnesses).
    const targets = ['10-54368TN-A_f.jpg', '17-72024BL-U_f1.jpg', '77-64358gy-u_f.jpg', '78-66165gy-u_f.jpg'];
    for (const f of new Set([...files.slice(0, 25), ...targets])) imgs.set(f, await decodeJpeg(f));
    const markSet = learnBrandMarks([...imgs.values()]);

    const logoRgba = new Uint8Array(80 * 20 * 4);
    for (let i = 0; i < 80 * 20; i++) logoRgba.set([24, 48, 96, 255], i * 4);
    const replacementMark = await encodeReplacementMarkPng({
      width: 80, height: 20, rgba: logoRgba, corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
    });
    const base = await whiteMethod();
    for (const file of targets) {
      const img = imgs.get(file)!;
      const markEvidence = await buildLocalMethodMarkEvidence(img, markSet);
      expect(markEvidence?.mark?.onPlainBackground, `${file} mark verified`).toBe(true);
      const method = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: img.width, height: img.height },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
          logos: { policy: 'replace' as const, mark: replacementMark },
          maxEnlargement: 1,
          whenTooSmall: 'keep-size' as const,
        },
      };
      const res = await runLocalMethod(method, {
        ...img, identity: file, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb', markEvidence,
      });
      expect(res.status, file).toBe('checks-passed');
      if (res.status === 'checks-passed') {
        const pb = res.candidate.transform.placedBox;
        const dx = (pb.left + pb.right) / 2 - img.width / 2;
        expect(Math.abs(dx), `${file} horizontal offset`).toBeLessThanOrEqual(1);
      }
    }
  }, 30_000);

  it('recognises the real owner reference photo that already carries the replacement logo as ready with one logo and product untouched', async () => {
    // Real owner reference photo test when fixtures are present on disk.
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-see-through-4tier-3wide-new-logo.png')) && existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    if (refDir) {
      const base = await whiteMethod();
      const oldSamples = [0, 1, 2].map(i => studioProductWithCornerMark({
        width: 240, height: 240, productBox: { x: 40 + i * 14, y: 24 + i * 8, w: 120, h: 160, rgb: [60 + i * 35, 80, 120 - i * 20] },
      }));
      const oldSet = learnBrandMarks(oldSamples);
      const refPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-see-through-4tier-3wide-new-logo.png'))));
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const refMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
      });
      const refMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
          logos: { policy: 'replace' as const, mark: refMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      };
      const refSource: LocalMethodSource = {
        width: refPng.width, height: refPng.height, rgba: refPng.data,
        identity: 'owner-reference', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      };
      const refEv = await buildLocalMethodMarkEvidence(refSource, oldSet);
      const refRes = await runLocalMethod(refMethod, { ...refSource, markEvidence: refEv });
      expect(refRes.status).toBe('checks-passed');
      if (refRes.status === 'checks-passed') {
        expect(refRes.receipt.derived?.markAction).toBe('kept');
        const lb = refRes.candidate.logo!.box;
        expect(1000 - (lb.x + lb.width)).toBe(15);
        expect(1000 - (lb.y + lb.height)).toBe(21);
        // Existing corner logo is excluded from the product matte; locker stays centred.
        expect(refRes.candidate.mask[945 * 1000 + 820]).toBe(0);
        const pb = refRes.candidate.transform.placedBox;
        expect(Math.abs((pb.left + pb.right) / 2 - 500)).toBeLessThanOrEqual(1);
      }
    }
  }, 30_000);

  it('holds real designer locker photo (80-designer-*) marketing copy in a plain margin as margin-text', async () => {
    // Real designer locker photo (80-designer-*) when present on disk: held as margin-text, not overlay-text.
    const lockersDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
      devPhotosPath('smb/lockers'),
    ].find(dir => existsSync(join(dir, '80-designer-single-tier-3wide-31365gry_f.jpg')));
    if (lockersDir) {
      const base = await whiteMethod();
      const method400 = { ...base, artifact: { ...base.artifact, targetProfile: { ...base.artifact.targetProfile, width: 400, height: 400 } } };
      const dec = jpeg.decode(await readFile(join(lockersDir, '80-designer-single-tier-3wide-31365gry_f.jpg')), { useTArray: true, maxResolutionInMP: 100 });
      const img = { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
      const res80 = await runLocalMethod(method400, {
        ...img, identity: 'designer-80', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(res80.status).toBe('needs-check');
      expect(res80.receipt.failures).toEqual(['margin-text']);
    }
  });

  it('pins real-photo exports for both explicit and implicit logo keep', async () => {
    const base = await whiteMethod();
    const lockersDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
      devPhotosPath('smb/lockers'),
    ].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));
    const lockers1000Dir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers-1000'),
      devPhotosPath('smb/lockers-1000'),
    ].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));
    if (lockersDir && lockers1000Dir) {
      // Re-pinned for a28b8a4d0d (merge a1e2f31bf5, cx/mtcedge, declared identity-change for shadow-keep Looks): the rim
      // pass drops sharpening halos and kept shade is carried under the soft edge, so 23-344 pixels per photo near the
      // matte rim get darker (max 14 levels); status, framing, matte and mark evidence are unchanged.
      const expectedDigests: Readonly<Record<string, string>> = {
        '01-61362GY-A_f1.jpg': '8d2625b628f0101257fb26fbc09f9d8d97a47092fcb9b2bd7eeddd31d2606c36',
        '06-66016TN-A_f.jpg': 'cf18eb0adb6cd8e4ec3a3bd7dd570c601e104e5c08f975b701ad019a982074c4',
        '10-54368TN-A_f.jpg': '8894119cc377de0c54930946c25e08cce3c928a5deaa8366e025cf34732c098e',
        '29-41361SW_f.jpg': '54420b2a615069e0e0b528ac2bd3d6fe7b30754253081d5c098dc2fcafc28f5a',
        '34-46368WF_f.jpg': 'bae03e9658b599ee1615344dac572436e5b03130522f4dd1d3b413250e18d084',
        '78-66165gy-u_f.jpg': '934a524c2a21a293b4e1d1b1e8aa946757c5570ef1d04c23956e3c65c084e22d',
        '79-92368gy-u_f2.jpg': 'b2b6a553a5b2b528075bb980f67601d0617a40b7f5da8db774cf26c877858453',
      };
      const decodePhoto = async (path: string) => {
        const buf = await readFile(path);
        if (path.endsWith('.png')) {
          const p = await decodePngPixels(new Uint8Array(buf));
          return { width: p.width, height: p.height, rgba: p.data };
        }
        const d = jpeg.decode(buf, { useTArray: true, maxResolutionInMP: 100 });
        return { width: d.width, height: d.height, rgba: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength) };
      };
      const allFiles = (await readSmbLockerPhotoNames(join(lockersDir, '..'))).filter(f => /\.(jpg|png)$/i.test(f));
      const loaded = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
      for (const f of allFiles) {
        const upgraded = f !== '64-18-23364BLU_f.jpg' && existsSync(join(lockers1000Dir, f))
          ? join(lockers1000Dir, f)
          : join(lockersDir, f);
        loaded.set(f, await decodePhoto(upgraded));
      }
      const catSet = learnBrandMarks([...loaded.values()]);
      const mk1000 = (logos?: { policy: 'keep' }) => ({
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
          checks: [
            ...base.artifact.checks.map(c =>
              c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
                : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
          ],
          ...(logos ? { logos } : {}),
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      });
      const methodAbsent = mk1000(undefined);
      const methodKeep = mk1000({ policy: 'keep' });
      for (const [file, expectedDigest] of Object.entries(expectedDigests)) {
        const img = loaded.get(file)!;
        const ev = await buildLocalMethodMarkEvidence(img, catSet);
        const src: LocalMethodSource = {
          ...img, identity: file, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb', markEvidence: ev,
        };
        const rA = await runLocalMethod(methodAbsent, src);
        const rK = await runLocalMethod(methodKeep, src);
        expect(rA.status, `${file} absent`).toBe('checks-passed');
        expect(rK.status, `${file} keep`).toBe('checks-passed');
        expect.soft(rA.receipt.outputPixelDigest, `${file} absent digest`).toBe(expectedDigest);
        expect.soft(rK.receipt.outputPixelDigest, `${file} keep digest`).toBe(expectedDigest);
      }
      // Under keep-size with default keepSizeMinFill (0.5), 320px locker thumbnails are held instead of left tiny in a 1000px frame.
      for (const smallFile of ['17-72024BL-U_f1.jpg', '22-OpenAccess_G11.jpg']) {
        const img = loaded.get(smallFile)!;
        const res = await runLocalMethod(methodAbsent, {
          ...img,
          identity: smallFile,
          revision: '1',
          decoder: 'test-srgb',
          orientation: 1,
          profile: 'srgb',
          markEvidence: await buildLocalMethodMarkEvidence(img, catSet),
        });
        expect(res.status, `${smallFile} keep-size`).toBe('needs-check');
        expect(res.receipt.failures, `${smallFile} failures`).toEqual(['source-enlargement-required']);
      }
    }
  }, 60_000);

  it('never erases an accessory outside mark.box on the real owner reference photo when clearing a corner logo', async () => {
    // Case C: real owner reference photo with a 4x8 light-gray accessory at (745, 951) outside mark.box in the admitted matte
    // must never return Ready with the accessory erased.
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-see-through-4tier-3wide-new-logo.png')) && existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    if (refDir) {
      const base = await whiteMethod();
      const refPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-see-through-4tier-3wide-new-logo.png'))));
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const refMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
      });
      const refMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(hp => hp.op === 'frame-subject' ? { ...hp, margin: 0.05 } : hp),
          logos: { policy: 'replace' as const, mark: refMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      };
      const cleanRun = await runLocalMethod(refMethod, {
        width: refPng.width, height: refPng.height, rgba: refPng.data,
        identity: 'ref-clean', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(cleanRun.status).toBe('checks-passed');
      if (cleanRun.status === 'checks-passed') {
        const modRgba = refPng.data.slice();
        const modAlpha = cleanRun.candidate.mask.slice();
        for (let y = 951; y < 959; y++) for (let x = 745; x < 749; x++) {
          modRgba.set([200, 200, 200, 255], (y * 1000 + x) * 4);
          modAlpha[y * 1000 + x] = 240;
        }
        const modDigest = await sha256Bytes(modRgba);
        const modRun = await runLocalMethod(refMethod, {
          width: 1000, height: 1000, rgba: modRgba,
          identity: 'ref-accessory', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
          evidence: { width: 1000, height: 1000, pixelDigest: modDigest, alpha: modAlpha, confidence: 0.99, route: 'admitted-matte' },
        });
        // Accessory at (745, 951) is never silently zeroed to return Ready.
        expect(modRun.status).toBe('needs-check');
      }
    }
  }, 30_000);

  it('excuses text only inside the matched replacement logo on the real owner reference photo, rejects crimson/altered variants, and matches JPEG Q70', async () => {
    // 5. Real owner reference photo when on disk: JPEG Q70 still Ready; crimson & altered lettering -> logo-differs.
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-see-through-4tier-3wide-new-logo.png')) && existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    if (refDir) {
      const base = await whiteMethod();
      const refPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-see-through-4tier-3wide-new-logo.png'))));
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const refMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
      });
      const refMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(hp => hp.op === 'frame-subject' ? { ...hp, margin: 0.05 } : hp),
          logos: { policy: 'replace' as const, mark: refMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'keep-size' as const,
        },
      };
      // Real reference re-saved as JPEG quality 70 -> Ready!
      const refEnc70 = jpeg.encode({ width: refPng.width, height: refPng.height, data: Buffer.from(refPng.data) }, 70);
      const refDec70 = jpeg.decode(refEnc70.data, { useTArray: true });
      const refJpg70 = new Uint8Array(refDec70.data.buffer, refDec70.data.byteOffset, refDec70.data.byteLength);
      const refJpgRes = await runLocalMethod(refMethod, {
        width: refPng.width, height: refPng.height, rgba: refJpg70,
        identity: 'ref-jpg70', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(refJpgRes.status).toBe('checks-passed');

      // Real reference with crimson-recoloured corner logo -> logo-differs!
      const refCrimson = refPng.data.slice();
      for (let y = 920; y < 990; y++) for (let x = 740; x < 995; x++) {
        const p = (y * 1000 + x) * 4;
        const r = refCrimson[p]!, g = refCrimson[p + 1]!, b = refCrimson[p + 2]!;
        if (255 - Math.min(r, g, b) > 20 && b > r + 4) {
          const d = 255 - Math.min(r, g, b);
          refCrimson[p] = Math.min(255, Math.round(255 - d * 0.25));
          refCrimson[p + 1] = Math.max(0, Math.round(255 - d * 0.92));
          refCrimson[p + 2] = Math.max(0, Math.round(255 - d * 0.85));
        }
      }
      const refCrimsonRes = await runLocalMethod(refMethod, {
        width: 1000, height: 1000, rgba: refCrimson,
        identity: 'ref-crimson', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(refCrimsonRes.status).toBe('needs-check');
      expect(refCrimsonRes.receipt.failures).toEqual(['logo-differs']);

      // Real reference with altered corner lettering -> logo-differs!
      const refAltered = refPng.data.slice();
      paintBox(refAltered, 1000, 830, 932, 16, 20, [255, 255, 255]);
      const refAlteredRes = await runLocalMethod(refMethod, {
        width: 1000, height: 1000, rgba: refAltered,
        identity: 'ref-altered', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      });
      expect(refAlteredRes.status).toBe('needs-check');
      expect(refAlteredRes.receipt.failures).toEqual(['logo-differs']);
    }
  }, 30_000);

  it('re-running a 22% replace-logo look on real 5-locker outputs keeps the logo unchanged with markAction kept', async () => {
    const base = await whiteMethod();
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-logo-2026-crop.png')));
    const lockers1000Dir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers-1000'),
      devPhotosPath('smb/lockers-1000'),
    ].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));

    // Real 5-locker round-trip at default 22% / 1000px when SMB fixtures are present on disk.
    if (refDir && lockers1000Dir) {
      const cropPng = await decodePngPixels(new Uint8Array(await readFile(join(refDir, 'lockers-logo-2026-crop.png'))));
      const realMark = await encodeReplacementMarkPng({
        width: cropPng.width, height: cropPng.height, rgba: cropPng.data,
        corner: 'bottom-right', size: 0.22, insetX: 0.02, insetY: 0.02,
      });
      const realMethod = {
        ...base,
        artifact: {
          ...base.artifact,
          targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
          helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.1 } : h),
          logos: { policy: 'replace' as const, mark: realMark },
          maxEnlargement: 1.25,
          whenTooSmall: 'needs-check' as const,
        },
      };
      const names = [
        '01-61362GY-A_f1.jpg',
        '02-62362TN-A_f.jpg',
        '03-63362BL-A_f1.jpg',
        '05-66362GY-A_f.jpg',
        '06-66016TN-A_f.jpg',
      ];
      const realInputs: LocalMethodSource[] = await Promise.all(names.map(async name => {
        const dec = jpeg.decode(await readFile(join(lockers1000Dir, name)), { useTArray: true, formatAsRGBA: true });
        return {
          width: dec.width,
          height: dec.height,
          rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength),
          identity: `locker-${name}`,
          revision: '1',
          decoder: 'test-srgb',
          orientation: 1,
          profile: 'srgb',
        };
      }));
      const realOldSet = learnBrandMarks(realInputs);
      expect(realOldSet.templates.length).toBeGreaterThanOrEqual(1);
      const firstOutputs: Array<{ name: string; rgba: Uint8Array; logoBox: { x: number; y: number; width: number; height: number } }> = [];
      for (const [i, src] of realInputs.entries()) {
        const ev = await buildLocalMethodMarkEvidence(src, realOldSet);
        const first = await runLocalMethod(realMethod, { ...src, markEvidence: ev });
        expect(first.status, `first run ${names[i]}`).toBe('checks-passed');
        if (first.status === 'checks-passed') {
          expect(first.receipt.derived?.markAction).toBe('replaced');
          firstOutputs.push({ name: names[i]!, rgba: first.candidate.preview.rgba.slice(), logoBox: first.candidate.logo!.box });
        }
      }
      const rerunSet = learnBrandMarks(firstOutputs.map(o => ({ width: 1000, height: 1000, rgba: o.rgba })));
      for (const out of firstOutputs) {
        const src: LocalMethodSource = {
          width: 1000, height: 1000, rgba: out.rgba,
          identity: `locker-rerun-${out.name}`, revision: '2', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
        };
        for (const [label, markSet] of [['old-set', realOldSet], ['rerun-set', rerunSet]] as const) {
          const ev = await buildLocalMethodMarkEvidence(src, markSet);
          const rerun = await runLocalMethod(realMethod, { ...src, markEvidence: ev });
          expect(rerun.status, `${out.name} (${label})`).toBe('checks-passed');
          if (rerun.status === 'checks-passed') {
            expect(rerun.receipt.derived?.markAction, `${out.name} (${label})`).toBe('kept');
            // Logo pixels unchanged and no second logo drawn in any other corner.
            const { x, y, width, height } = out.logoBox;
            let maxDiff = 0;
            for (let ly = y; ly < y + height; ly++) {
              for (let lx = x; lx < x + width; lx++) {
                const p = (ly * 1000 + lx) * 4;
                for (let c = 0; c < 3; c++) {
                  maxDiff = Math.max(maxDiff, Math.abs(rerun.candidate.preview.rgba[p + c]! - out.rgba[p + c]!));
                }
              }
            }
            expect(maxDiff, `${out.name} (${label}) logo pixels`).toBe(0);
            expect(rerun.candidate.logo?.box).toEqual(out.logoBox);
            // Old badge absent in every corner.
            expect(findBrandMark({ width: 1000, height: 1000, rgba: rerun.candidate.preview.rgba }, realOldSet)).toBeNull();
          }
        }
      }
    }
  }, 60_000);
});

describe('saved capabilities inside runLocalMethod (Ruling 2: pre-subject exclusion-mask host guards)', () => {
  const openNode = (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => openNodeCapabilitySandbox(def);
  const smbRoot = [
    resolve(process.cwd(), 'tests/fixtures/photos/smb'),
    devPhotosPath('smb'),
  ].find(dir => existsSync(join(dir, 'lockers')) && existsSync(join(dir, 'mailboxes')));

  async function loadRealPhoto(filePath: string, identity: string): Promise<LocalMethodSource> {
    const buf = await readFile(filePath);
    if (filePath.toLowerCase().endsWith('.png')) {
      const p = await decodePngPixels(new Uint8Array(buf));
      return { width: p.width, height: p.height, rgba: p.data, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
    }
    const d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
    return {
      width: d.width,
      height: d.height,
      rgba: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength),
      identity,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    };
  }

  it.skipIf(!smbRoot)('real SMB photos: CORNER_LOGO_CAPABILITY clears plain corner logo on 01, RED_OVERLAY_CAPABILITY is refused over mailbox metal, and room scene 59 is refused', async () => {
    const base = await whiteMethod();
    const mk1000 = (capabilities: Parameters<typeof buildMethodCapabilityBinding>[0] extends never ? never : readonly Awaited<ReturnType<typeof buildMethodCapabilityBinding>>[]) => ({
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        checks: [
          ...base.artifact.checks.map(c =>
            c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
              : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
        ],
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
        capabilities,
      },
    });

    // 1. Proven example capability #1: CORNER_LOGO_CAPABILITY on real lockers (plain corner logo on 01-61362GY-A_f1.jpg).
    const lockers1000 = join(smbRoot!, 'lockers-1000');
    const lockersOrig = join(smbRoot!, 'lockers');
    const pickLocker = (name: string) => existsSync(join(lockers1000, name)) ? join(lockers1000, name) : join(lockersOrig, name);
    const l01 = await loadRealPhoto(pickLocker('01-61362GY-A_f1.jpg'), '01-61362GY-A_f1.jpg');
    const l06 = await loadRealPhoto(pickLocker('06-66016TN-A_f.jpg'), '06-66016TN-A_f.jpg');
    const l10 = await loadRealPhoto(pickLocker('10-54368TN-A_f.jpg'), '10-54368TN-A_f.jpg');
    const l01Original = l01.rgba.slice();

    const cornerBinding = await buildMethodCapabilityBinding({
      capabilityId: CORNER_LOGO_CAPABILITY.capabilityId,
      name: CORNER_LOGO_CAPABILITY.name,
      sentence: CORNER_LOGO_CAPABILITY.description,
      runtime: 'capability-js-v1',
      stdRevision: CORNER_LOGO_CAPABILITY.stdRevision,
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: CORNER_LOGO_CAPABILITY.stage,
      inputKind: CORNER_LOGO_CAPABILITY.inputKind,
      outputKind: CORNER_LOGO_CAPABILITY.outputKind,
      regionBound: CORNER_LOGO_CAPABILITY.regionBound,
      limits: CORNER_LOGO_CAPABILITY.limits,
      source: CORNER_LOGO_CAPABILITY.source,
      setReducerSource: CORNER_LOGO_CAPABILITY.setReducerSource,
      proofDigest: 'c'.repeat(64),
    });
    const cornerSession = openNodeCapabilitySandbox(CORNER_LOGO_CAPABILITY);
    try {
      const setPhotos = [l01, l06, l10];
      const setRgba = new Uint8Array(setPhotos.length * 256 * 256 * 4);
      setPhotos.forEach((p, idx) => {
        setRgba.set(downsampleArea256(p.width, p.height, p.rgba), idx * 256 * 256 * 4);
      });
      const { summary } = await cornerSession.reduceSet({ count: setPhotos.length, width: 256, height: 256, rgba: setRgba });
      const cornerLook = mk1000([cornerBinding]);
      const res01 = await runLocalMethod(cornerLook, l01, {}, undefined, {
        capabilitySessions: new Map([[cornerBinding.capabilityId, { session: cornerSession, setSummary: summary }]]),
      });
      expect(res01.status).toBe('checks-passed');
      expect(l01.rgba).toEqual(l01Original);
      if (res01.status === 'checks-passed') {
        expect(res01.candidate.source.rgba).toEqual(l01Original);
        expect(res01.receipt.checks.find(c => c.metric === 'source-preservation')?.status).toBe('pass');
      }

      // Also verify with learned markEvidence from the same set: must validate against uncleaned source, not fail with invalid-mark-evidence.
      const l01MarkSet = learnBrandMarks([l01, l06, l10]);
      const ev01 = await buildLocalMethodMarkEvidence(l01, l01MarkSet);
      expect(ev01?.mark).toBeTruthy();
      const res01WithMark = await runLocalMethod(cornerLook, { ...l01, markEvidence: ev01 }, {}, undefined, {
        capabilitySessions: new Map([[cornerBinding.capabilityId, { session: cornerSession, setSummary: summary }]]),
      });
      expect(res01WithMark.receipt.failures).not.toContain('invalid-mark-evidence');
      expect(res01WithMark.status).toBe('checks-passed');
    } finally {
      await cornerSession.close();
    }

    // 2. Proven example capability #2: RED_OVERLAY_CAPABILITY masks red overlay text printed across mailbox metal ->
    //    MUST be refused by the product-interior host guard (never allowed to erase inside the product).
    const redOverlayBinding = await buildMethodCapabilityBinding({
      capabilityId: RED_OVERLAY_CAPABILITY.capabilityId,
      name: RED_OVERLAY_CAPABILITY.name,
      sentence: RED_OVERLAY_CAPABILITY.description,
      runtime: 'capability-js-v1',
      stdRevision: RED_OVERLAY_CAPABILITY.stdRevision,
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: RED_OVERLAY_CAPABILITY.stage,
      inputKind: RED_OVERLAY_CAPABILITY.inputKind,
      outputKind: RED_OVERLAY_CAPABILITY.outputKind,
      regionBound: RED_OVERLAY_CAPABILITY.regionBound,
      limits: RED_OVERLAY_CAPABILITY.limits,
      source: RED_OVERLAY_CAPABILITY.source,
      proofDigest: 'd'.repeat(64),
    });
    const mailboxOverlay = await loadRealPhoto(
      join(smbRoot!, 'mailboxes', '03-surface-mounted-4c-horizontal-mailbox-unit-includes-3706d-cc.jpg'),
      'mailbox-03',
    );
    const redRes = await runLocalMethod(mk1000([redOverlayBinding]), mailboxOverlay, {}, undefined, { openCapabilitySandbox: openNode });
    expect(redRes.status).toBe('needs-check');
    expect(redRes.receipt.failures).toEqual(['capability-mask-touched-product']);

    // 3. Room scene 59-High_School_3_Tier.jpg: any non-empty exclusion mask over a room scene is refused as not-on-plain-background.
    const room59 = await loadRealPhoto(join(lockersOrig, '59-High_School_3_Tier.jpg'), '59-High_School_3_Tier.jpg');
    const boxCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-room-patch',
      name: 'Patch Room Corner',
      sentence: 'Masks a corner patch.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'corners', maxChangedFraction: 0.05 },
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 16 * 1024 * 1024, maxFuel: 5_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        for (let y = 10; y < 40; y++) {
          for (let x = 10; x < 40; x++) { out[y * w + x] = 255; }
        }
        return out;
      }`,
      proofDigest: 'e'.repeat(64),
    });
    const roomRes = await runLocalMethod(mk1000([boxCap]), room59, {}, undefined, { openCapabilitySandbox: openNode });
    expect(roomRes.status).toBe('needs-check');
    expect(roomRes.receipt.failures).toEqual(['capability-mask-not-on-plain-background']);

    // 4. Designer locker 80-designer-single-tier + 95-vented-double-tier: valid plain-margin exclusion promotes to checks-passed with untouched source.rgba.
    const locker80 = await loadRealPhoto(pickLocker('80-designer-single-tier-3wide-31365gry_f.jpg'), '80-designer-single-tier');
    const locker80Orig = locker80.rgba.slice();
    const locker82 = await loadRealPhoto(pickLocker('82-designer-double-tier-3wide-32365gry_f.jpg'), '82-designer-double-tier');
    const locker85 = await loadRealPhoto(pickLocker('85-designer-double-tier-s-style-3wide-37355gry_f.jpg'), '85-designer-double-tier-s');
    const locker95 = await loadRealPhoto(pickLocker('95-vented-double-tier-3wide-72358tn-u_f.jpg'), '95-vented-double-tier');
    const locker95Orig = locker95.rgba.slice();
    const lockerMarkSet = learnBrandMarks([l01, l06, l10, locker80, locker82, locker85, locker95]);
    const ev80 = await buildLocalMethodMarkEvidence(locker80, lockerMarkSet);
    const ev95 = await buildLocalMethodMarkEvidence(locker95, lockerMarkSet);

    // Without exclusion mask, 80 is held for margin-text and 95 is held for edge-text-or-marks.
    const base1000 = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        checks: [
          ...base.artifact.checks.map(c =>
            c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
              : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
        ],
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
      },
    };
    expect((await runLocalMethod(base1000, { ...locker80, markEvidence: ev80 })).status).toBe('needs-check');
    expect((await runLocalMethod(base1000, { ...locker95, markEvidence: ev95 })).status).toBe('needs-check');

    const marginCaptionCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-exclude-margin-captions',
      name: 'Ignore Margin Captions',
      sentence: 'Ignores grey caption lines on the plain white margin beside the product.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.12 },
      limits: { maxCodeBytes: 16_384, maxMemoryBytes: 64 * 1024 * 1024, maxFuel: 45_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const W = photo.width; const H = photo.height; const rgba = photo.rgba; const N = W * H;
        const out = std.u8(N);
        if (W < 200 || H < 200) { return out; }
        const ink = std.u8(N);
        for (let i = 0; i < N; i++) {
          const p = i * 4;
          const minC = std.min(rgba[p], std.min(rgba[p + 1], rgba[p + 2]));
          const maxC = std.max(rgba[p], std.max(rgba[p + 1], rgba[p + 2]));
          if (255 - minC > 24 && (maxC - minC) <= 35) { ink[i] = 255; }
        }
        const openR = std.max(2, std.min(6, std.round(std.min(W, H) * 0.005)));
        const thickCore = std.erode(ink, W, H, openR);
        const cc = std.labelComponents(ink, W, H);
        if (cc.count < 6) { return out; }
        const allFg = std.u8(N);
        for (let i = 0; i < N; i++) {
          const p = i * 4;
          if (255 - std.min(rgba[p], std.min(rgba[p + 1], rgba[p + 2])) > 16) { allFg[i] = 255; }
        }
        const allCc = std.labelComponents(allFg, W, H);
        let mainId = 0; let mainPx = 0;
        for (let id = 1; id <= allCc.count; id++) {
          if (allCc.pixels[id] > mainPx) { mainPx = allCc.pixels[id]; mainId = id; }
        }
        if (mainId === 0 || mainPx < std.floor(N * 0.04)) { return out; }
        const mx0 = allCc.minX[mainId]; const my0 = allCc.minY[mainId];
        const mx1 = allCc.maxX[mainId]; const my1 = allCc.maxY[mainId];
        const pad = std.max(12, std.round(std.min(W, H) * 0.025));
        const coreHits = std.i32(cc.count + 1);
        for (let i = 0; i < N; i++) {
          if (thickCore[i] > 0) { const cid = cc.labels[i]; if (cid > 0) { coreHits[cid]++; } }
        }
        const maxGlyphH = std.ceil(H * 0.055); const maxGlyphW = std.ceil(W * 0.055);
        const cand = std.u8(cc.count + 1);
        for (let id = 1; id <= cc.count; id++) {
          if (cc.touchesFrame[id] !== 0) { continue; }
          const x0 = cc.minX[id]; const y0 = cc.minY[id]; const x1 = cc.maxX[id]; const y1 = cc.maxY[id];
          if (!(x1 < mx0 - pad || x0 > mx1 + pad || y1 < my0 - pad || y0 > my1 + pad)) { continue; }
          if (y0 >= std.floor(H * 0.85) && (x1 < std.ceil(W * 0.36) || x0 >= std.floor(W * 0.64))) { continue; }
          if (x1 - x0 + 1 > maxGlyphW || y1 - y0 + 1 > maxGlyphH || coreHits[id] > 0) { continue; }
          cand[id] = 1;
        }
        for (let i = 0; i < N; i++) {
          const cid = cc.labels[i];
          if (cid > 0 && cand[cid] === 1 && allCc.labels[i] !== mainId) { out[i] = 255; }
        }
        return out;
      }`,
      proofDigest: '0'.repeat(64),
    });
    const res80 = await runLocalMethod(mk1000([marginCaptionCap]), { ...locker80, markEvidence: ev80 }, {}, undefined, { openCapabilitySandbox: openNode });
    expect(res80.status, JSON.stringify(res80.receipt.failures)).toBe('checks-passed');
    expect(locker80.rgba).toEqual(locker80Orig);
    if (res80.status === 'checks-passed') {
      expect(res80.candidate.source.rgba).toEqual(locker80Orig);
      expect(res80.receipt.checks.find(c => c.metric === 'source-preservation')?.status).toBe('pass');
    }

    const speckCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-clean-specks-95',
      name: 'Clean Bottom Crop Specks',
      sentence: 'Ignores stray 1 px crop specks near the bottom margin.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'border-band', maxChangedFraction: 0.02 },
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 16 * 1024 * 1024, maxFuel: 10_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const w = photo.width; const h = photo.height;
        const out = std.u8(w * h);
        const rgba = photo.rgba;
        for (let y = h - 24; y < h - 4; y++) {
          for (let x = 250; x < 600; x++) {
            const p = (y * w + x) * 4;
            if (rgba[p] < 245 || rgba[p + 1] < 245 || rgba[p + 2] < 245) {
              out[y * w + x] = 255;
            }
          }
        }
        return out;
      }`,
      proofDigest: 'f'.repeat(64),
    });
    const res95 = await runLocalMethod(mk1000([speckCap]), { ...locker95, markEvidence: ev95 }, {}, undefined, { openCapabilitySandbox: openNode });
    expect(res95.status, JSON.stringify(res95.receipt.failures)).toBe('checks-passed');
    expect(locker95.rgba).toEqual(locker95Orig);
    if (res95.status === 'checks-passed') {
      expect(res95.candidate.source.rgba).toEqual(locker95Orig);
      expect(res95.receipt.checks.find(c => c.metric === 'source-preservation')?.status).toBe('pass');
    }
  }, 60_000);
});

describe('saved capabilities inside runLocalMethod (Ruling 3: post-subject subject-mask admission)', () => {
  const smbRoot = [
    resolve(process.cwd(), 'tests/fixtures/photos/smb'),
    devPhotosPath('smb'),
  ].find(dir => existsSync(join(dir, 'lockers')) && existsSync(join(dir, 'mailboxes')));

  async function loadRealPhoto(filePath: string, identity: string): Promise<LocalMethodSource> {
    const buf = await readFile(filePath);
    if (filePath.toLowerCase().endsWith('.png')) {
      const p = await decodePngPixels(new Uint8Array(buf));
      return { width: p.width, height: p.height, rgba: p.data, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
    }
    const d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
    return {
      width: d.width,
      height: d.height,
      rgba: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength),
      identity,
      revision: '1',
      decoder: 'test-srgb',
      orientation: 1,
      profile: 'srgb',
    };
  }

  it.skipIf(!smbRoot)('real SMB photos: post-subject subject-mask promotes 47-CellPhoneLockerLocks (5 pieces) and mailboxes/12 (12 pieces) to checks-passed while abstaining cleanly on single-product 01', async () => {
    const base = await whiteMethod();
    const lockers1000 = join(smbRoot!, 'lockers-1000');
    const lockersOrig = join(smbRoot!, 'lockers');
    const pickLocker = (name: string) => existsSync(join(lockers1000, name)) ? join(lockers1000, name) : join(lockersOrig, name);

    const locker47 = await loadRealPhoto(pickLocker('47-CellPhoneLockerLocks.jpg'), '47-CellPhoneLockerLocks.jpg');
    const mailbox12 = await loadRealPhoto(
      join(smbRoot!, 'mailboxes', '12-expansion-wedge-anchor-mounting-kit-to-install-courier-box-t.jpg'),
      'mailboxes/12',
    );
    const mb06 = await loadRealPhoto(join(smbRoot!, 'mailboxes', '06-traditional-mailbox-decorative-vertical-style.jpg'), 'mailboxes/06');
    const mb07 = await loadRealPhoto(join(smbRoot!, 'mailboxes', '07-rear-cover-locking-for-aluminum-mailbox-standard-system-with.jpg'), 'mailboxes/07');
    const mb10 = await loadRealPhoto(join(smbRoot!, 'mailboxes', '10-standard-pedestal-bolt-mounted-for-roadside-mailbox-and-mail.jpg'), 'mailboxes/10');
    const mailboxMarkSet = learnBrandMarks([mb06, mb07, mb10, mailbox12]);
    const ev12 = await buildLocalMethodMarkEvidence(mailbox12, mailboxMarkSet);
    const l01 = await loadRealPhoto(pickLocker('01-61362GY-A_f1.jpg'), '01-61362GY-A_f1.jpg');
    const l06 = await loadRealPhoto(pickLocker('06-66016TN-A_f.jpg'), '06-66016TN-A_f.jpg');
    const l10 = await loadRealPhoto(pickLocker('10-54368TN-A_f.jpg'), '10-54368TN-A_f.jpg');
    const lockerMarkSet = learnBrandMarks([l01, l06, l10, locker47]);
    const ev47 = await buildLocalMethodMarkEvidence(locker47, lockerMarkSet);
    const ev01 = await buildLocalMethodMarkEvidence(l01, lockerMarkSet);

    const base1000 = {
      ...base,
      artifact: {
        ...base.artifact,
        targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
        helpers: base.artifact.helpers.map(h => h.op === 'frame-subject' ? { ...h, margin: 0.05 } : h),
        checks: [
          ...base.artifact.checks.map(c =>
            c.metric === 'subject-position' || c.metric === 'subject-fill' ? { ...c, tolerance: 0.05 }
              : c.metric === 'background-evenness' ? { ...c, maximum: 6 } : c),
        ],
        maxEnlargement: 1.25,
        whenTooSmall: 'keep-size' as const,
      },
    };

    // Baseline without capability: both multi-piece studio kits fail with more-than-one-product.
    const base47 = await runLocalMethod(base1000, { ...locker47, markEvidence: ev47 });
    const base12 = await runLocalMethod(base1000, { ...mailbox12, markEvidence: ev12 });
    expect(base47.status).toBe('needs-check');
    expect(base47.receipt.failures).toEqual(['more-than-one-product']);
    expect(base12.status).toBe('needs-check');
    expect(base12.receipt.failures).toEqual(['more-than-one-product']);

    const studioSetCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-studio-product-set',
      name: 'Keep Studio Kit Together',
      sentence: 'Keeps multi-piece studio hardware sets grouped as one product.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'post-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'subject-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.80 },
      limits: { maxCodeBytes: 16_384, maxMemoryBytes: 64 * 1024 * 1024, maxFuel: 45_000_000, maxMilliseconds: 500 },
      source: `function run(photo, std, summary) {
        const W = photo.width; const H = photo.height; const rgba = photo.rgba; const N = W * H;
        const out = std.u8(N);
        if (W < 64 || H < 64) { return out; }
        let bCount = 0; let rSum = 0; let gSum = 0; let bSum = 0; let darkBorderPx = 0;
        for (let x = 0; x < W; x++) {
          const p0 = x * 4; const p1 = ((H - 1) * W + x) * 4;
          rSum += rgba[p0] + rgba[p1]; gSum += rgba[p0 + 1] + rgba[p1 + 1]; bSum += rgba[p0 + 2] + rgba[p1 + 2];
          if (rgba[p0] < 180 || rgba[p0 + 1] < 180 || rgba[p0 + 2] < 180) { darkBorderPx++; }
          if (rgba[p1] < 180 || rgba[p1 + 1] < 180 || rgba[p1 + 2] < 180) { darkBorderPx++; }
          bCount += 2;
        }
        for (let y = 1; y < H - 1; y++) {
          const p0 = (y * W) * 4; const p1 = (y * W + (W - 1)) * 4;
          rSum += rgba[p0] + rgba[p1]; gSum += rgba[p0 + 1] + rgba[p1 + 1]; bSum += rgba[p0 + 2] + rgba[p1 + 2];
          if (rgba[p0] < 180 || rgba[p0 + 1] < 180 || rgba[p0 + 2] < 180) { darkBorderPx++; }
          if (rgba[p1] < 180 || rgba[p1 + 1] < 180 || rgba[p1 + 2] < 180) { darkBorderPx++; }
          bCount += 2;
        }
        const bgR = rSum / bCount; const bgG = gSum / bCount; const bgB = bSum / bCount;
        if (std.min(bgR, std.min(bgG, bgB)) < 235 || darkBorderPx > std.floor(bCount * 0.02)) { return out; }
        const fg = std.u8(N);
        for (let i = 0; i < N; i++) {
          const p = i * 4;
          if (rgba[p + 3] < 128) { continue; }
          const dMax = std.max(bgR - rgba[p], std.max(bgG - rgba[p + 1], bgB - rgba[p + 2]));
          if (dMax > 22) { fg[i] = 255; }
        }
        const closed = std.erode(std.dilate(fg, W, H, 1), W, H, 1);
        const cc = std.labelComponents(closed, W, H);
        if (cc.count < 2) { return out; }
        const erodeR = std.max(2, std.round(std.min(W, H) * 0.005));
        const core = std.erode(closed, W, H, erodeR);
        const coreCountByComp = std.i32(cc.count + 1);
        for (let i = 0; i < N; i++) {
          if (core[i] > 0) { const cid = cc.labels[i]; if (cid > 0) { coreCountByComp[cid]++; } }
        }
        let largestPx = 0;
        for (let id = 1; id <= cc.count; id++) {
          if (cc.touchesFrame[id] !== 0) { continue; }
          if (cc.pixels[id] > largestPx) { largestPx = cc.pixels[id]; }
        }
        if (largestPx < std.floor(N * 0.004)) { return out; }
        const minPiecePx = std.max(45, std.floor(N * 0.0008));
        const keepComp = std.u8(cc.count + 1);
        let keptCount = 0;
        for (let id = 1; id <= cc.count; id++) {
          const px = cc.pixels[id];
          if (px < minPiecePx) { continue; }
          if (cc.touchesFrame[id] !== 0) {
            if (px >= std.floor(largestPx * 0.05)) { return out; }
            continue;
          }
          const x0 = cc.minX[id]; const y0 = cc.minY[id]; const x1 = cc.maxX[id]; const y1 = cc.maxY[id];
          const cw = x1 - x0 + 1; const ch = y1 - y0 + 1;
          const inCornerX = (x0 < std.floor(W * 0.12) && x1 < std.ceil(W * 0.40))
            || (x1 >= W - std.floor(W * 0.12) && x0 >= std.floor(W * 0.60));
          const inCornerY = (y1 >= H - std.floor(H * 0.14) && y0 >= std.floor(H * 0.82))
            || (y0 < std.floor(H * 0.12) && y1 < std.ceil(H * 0.18));
          if (inCornerX && inCornerY && ch <= std.ceil(H * 0.14) && cw <= std.ceil(W * 0.36) && px <= std.floor(N * 0.035)) {
            continue;
          }
          if (coreCountByComp[id] < std.max(3, std.floor(px * 0.06))) { continue; }
          if (px * 1000 < largestPx * 15) { continue; }
          keepComp[id] = 1;
          keptCount++;
        }
        if (keptCount < 2 || keptCount > 16) { return out; }
        for (let i = 0; i < N; i++) {
          const cid = cc.labels[i];
          if (fg[i] > 0 && cid > 0 && keepComp[cid] === 1) { out[i] = 255; }
        }
        return out;
      }`,
      proofDigest: '7'.repeat(64),
    });

    const setLook = { ...base1000, artifact: { ...base1000.artifact, capabilities: [studioSetCap] } };
    const session = openNodeCapabilitySandbox(await (await import('./methodLocalRunner')).buildCapabilityDefinitionFromBinding(studioSetCap));
    try {
      const capMap = new Map([[studioSetCap.capabilityId, { session }]]);
      const res47 = await runLocalMethod(setLook, { ...locker47, markEvidence: ev47 }, {}, undefined, { capabilitySessions: capMap });
      expect(res47.status, JSON.stringify(res47.receipt.failures)).toBe('checks-passed');
      expect(res47.receipt.subject?.route).toBe(CAPABILITY_SUBJECT_ROUTE);

      const res12 = await runLocalMethod(setLook, { ...mailbox12, markEvidence: ev12 }, {}, undefined, { capabilitySessions: capMap });
      expect(res12.status, JSON.stringify(res12.receipt.failures)).toBe('checks-passed');
      expect(res12.receipt.subject?.route).toBe(CAPABILITY_SUBJECT_ROUTE);

      // Single-product 01: capability abstains (0 non-zero pixels), built-in subject finder stays in control.
      const res01 = await runLocalMethod(setLook, { ...l01, markEvidence: ev01 }, {}, undefined, { capabilitySessions: capMap });
      expect(res01.status).toBe('checks-passed');
      expect(res01.receipt.subject?.route).not.toBe(CAPABILITY_SUBJECT_ROUTE);
    } finally {
      await session.close();
    }
  }, 60_000);
});
