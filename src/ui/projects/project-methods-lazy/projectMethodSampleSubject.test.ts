import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readSmbLockerPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { createBrandMarkLearner, type BrandMarkRaster } from '@/lib/automation/generalImage/methodBrandMarks';
import { assessProjectSampleSubject } from './projectMethodSampleSubject';

const LOCKERS_DIR = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
  `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb/lockers`,
].find(dir => existsSync(join(dir, '11-18-single_tier.jpg')));

function makeLogoProductPhoto(width: number, height: number, variant: number): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 255;
    rgba[i + 1] = 255;
    rgba[i + 2] = 255;
    rgba[i + 3] = 255;
  }
  // Centered product silhouette, varied across photos so the learner sees distinct products.
  const prodW = Math.round(width * (0.20 + (variant % 4) * 0.03));
  const prodH = Math.round(height * (0.36 - (variant % 3) * 0.03));
  const px0 = Math.round((width - prodW) / 2);
  const py0 = Math.round((height - prodH) / 2);
  const cr = 55 + ((variant * 53) % 110);
  const cg = 70 + ((variant * 71) % 100);
  const cb = 85 + ((variant * 97) % 90);
  for (let y = py0; y < py0 + prodH; y++) {
    for (let x = px0; x < px0 + prodW; x++) {
      const p = (y * width + x) * 4;
      rgba[p] = cr;
      rgba[p + 1] = cg;
      rgba[p + 2] = cb;
    }
  }
  // Repeating bottom-right corner badge with high-contrast border + stripe structure.
  const bx0 = Math.round(width * 0.74);
  const by0 = Math.round(height * 0.87);
  const bw = Math.round(width * 0.22);
  const bh = Math.round(height * 0.09);
  for (let y = by0; y < by0 + bh; y++) {
    for (let x = bx0; x < bx0 + bw; x++) {
      const lx = x - bx0;
      const ly = y - by0;
      const isBorder = lx < 2 || lx >= bw - 2 || ly < 2 || ly >= bh - 2;
      const isStripe = ly >= 4 && ly < bh - 4 && (lx % 6 < 3);
      if (!isBorder && !isStripe) continue;
      const p = (y * width + x) * 4;
      rgba[p] = 20;
      rgba[p + 1] = 45;
      rgba[p + 2] = 115;
    }
  }
  return { width, height, rgba };
}

describe('assessProjectSampleSubject with learned brand marks', () => {
  it('clears a verified learned corner mark before subject assessment so logo photos do not read More than one product', () => {
    const photos = Array.from({ length: 6 }, (_, i) => makeLogoProductPhoto(320, 320, i));
    const learner = createBrandMarkLearner();
    for (const photo of photos) learner.add(photo);
    const markSet = learner.finish();
    expect(markSet.templates.length).toBeGreaterThanOrEqual(1);

    const target = photos[0]!;
    const withoutMarks = assessProjectSampleSubject(target, true, false);
    expect(withoutMarks.subjectRefusal?.reason).toBe('more-than-one-product');

    const withMarks = assessProjectSampleSubject(target, true, false, markSet);
    expect(withMarks.subjectRefusal).toBeNull();
    expect(withMarks.subjectConfidence).toBeGreaterThan(0);
    expect(withMarks.framing?.bounds.width).toBeGreaterThan(0);
  });

  it('passes real locker photos carrying the ACME badge when given the learned mark set', async () => {
    if (!LOCKERS_DIR) return;
    const files = (await readSmbLockerPhotoNames(join(LOCKERS_DIR, '..'))).filter(name => /\.jpe?g$/i.test(name)).slice(0, 16);
    const decoded = new Map<string, BrandMarkRaster>();
    const learner = createBrandMarkLearner();
    for (const name of files) {
      const buf = await readFile(join(LOCKERS_DIR, name));
      const img = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 512, maxResolutionInMP: 50 });
      const raster: BrandMarkRaster = {
        width: img.width,
        height: img.height,
        rgba: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength),
      };
      decoded.set(name, raster);
      learner.add(raster);
    }
    const markSet = learner.finish();
    expect(markSet.templates.length).toBeGreaterThanOrEqual(1);

    for (const name of ['11-18-single_tier.jpg', '13-18-triple_tier.jpg', '14-18-four_tier.jpg']) {
      const photo = decoded.get(name)!;
      const withoutMarks = assessProjectSampleSubject(photo, true, false);
      expect(withoutMarks.subjectRefusal?.reason, `${name} without markSet`).toBe('more-than-one-product');

      const withMarks = assessProjectSampleSubject(photo, true, false, markSet);
      expect(withMarks.subjectRefusal, `${name} with markSet`).toBeNull();
      expect(withMarks.subjectConfidence, `${name} confidence`).toBeGreaterThan(0);
    }
  }, 30_000);
});
