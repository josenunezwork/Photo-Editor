import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRAND_MARK_LEARN_MAX_EDGE, type BrandMarkRaster } from '@/lib/automation/generalImage/methodBrandMarks';
import * as projectDocuments from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { learnProjectBrandMarks } from './projectMethodBrandMarks';

const LOCKERS_DIR = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
  '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb/lockers',
].find(dir => existsSync(join(dir, '01-61362GY-A_f1.jpg')));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeSyntheticCornerLogoPhoto(width: number, height: number, productVariant: number): BrandMarkRaster {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 255;
    rgba[i + 1] = 255;
    rgba[i + 2] = 255;
    rgba[i + 3] = 255;
  }
  // Distinct centered product silhouettes across variants so the learner sees distinct witnesses.
  const prodW = Math.round(width * (0.28 + (productVariant % 4) * 0.05));
  const prodH = Math.round(height * (0.48 - (productVariant % 3) * 0.04));
  const px0 = Math.round((width - prodW) / 2);
  const py0 = Math.round((height - prodH) / 2);
  const cr = 50 + ((productVariant * 47) % 130);
  const cg = 60 + ((productVariant * 83) % 120);
  const cb = 70 + ((productVariant * 113) % 110);
  for (let y = py0; y < py0 + prodH; y++) {
    for (let x = px0; x < px0 + prodW; x++) {
      const p = (y * width + x) * 4;
      rgba[p] = cr;
      rgba[p + 1] = cg;
      rgba[p + 2] = cb;
    }
  }
  // Repeating bottom-right corner badge with high-contrast bar + stripe structure.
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

describe('projectMethodBrandMarks shared learner', () => {
  it('uses fitted composites up to BRAND_MARK_LEARN_MAX_EDGE, never fetches data URLs, and never downgrades to 256 px thumbnails', async () => {
    const photos = Array.from({ length: 6 }, (_, i) => makeSyntheticCornerLogoPhoto(320, 320, i));
    const byTile = new Map(photos.map((photo, i) => [`tile-${i}`, photo]));
    const fittedSpy = vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async (tileId, maxEdge) => {
      expect(maxEdge).toBe(BRAND_MARK_LEARN_MAX_EDGE);
      const photo = byTile.get(tileId);
      if (!photo) return null;
      return {
        pixels: { width: photo.width, height: photo.height, data: new Uint8Array(photo.rgba) },
        sourceWidth: photo.width,
        sourceHeight: photo.height,
      };
    });
    const fetchSpy = vi.fn(() => Promise.reject(new TypeError('Refused to connect to data: URL under CSP')));
    vi.stubGlobal('fetch', fetchSpy);

    const project: LibraryProject = {
      id: 'proj-shared-learner',
      name: 'Shared Learner',
      createdAt: 1,
      updatedAt: 1,
      documents: photos.map((photo, i) => ({
        id: `doc-${i}`,
        title: `Photo ${i}`,
        width: photo.width,
        height: photo.height,
        layerCount: 1,
        thumbnail: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
        addedAt: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` },
      })),
    };

    const readSource = vi.fn(async () => {
      throw new Error('Should not need full readSource when fitted composite is available');
    });

    const sampleSet = await learnProjectBrandMarks(project, undefined, undefined, '1'.repeat(64));
    const jobSet = await learnProjectBrandMarks(project, readSource, undefined, '2'.repeat(64));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readSource).not.toHaveBeenCalled();
    expect(fittedSpy).toHaveBeenCalledTimes(12);
    expect(sampleSet.templates.length).toBeGreaterThanOrEqual(1);
    expect(jobSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses }))).toEqual(
      sampleSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses })),
    );
  });

  it('learns the SALSBURY badge on the sixteen 320 px lockers identically across the sample and job paths', async () => {
    if (!LOCKERS_DIR) return;
    const files = (await readdir(LOCKERS_DIR)).filter(name => /\.(jpe?g)$/i.test(name)).sort().slice(0, 16);
    expect(files).toHaveLength(16);

    const byTile = new Map<string, BrandMarkRaster>();
    for (let i = 0; i < files.length; i++) {
      const buf = await readFile(join(LOCKERS_DIR, files[i]!));
      const decoded = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 512, maxResolutionInMP: 50 });
      byTile.set(`locker-tile-${i}`, {
        width: decoded.width,
        height: decoded.height,
        rgba: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
      });
    }

    vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockImplementation(async (tileId, maxEdge) => {
      expect(maxEdge).toBe(BRAND_MARK_LEARN_MAX_EDGE);
      const photo = byTile.get(tileId);
      if (!photo) return null;
      return {
        pixels: { width: photo.width, height: photo.height, data: new Uint8Array(photo.rgba) },
        sourceWidth: photo.width,
        sourceHeight: photo.height,
      };
    });
    const fetchSpy = vi.fn(() => Promise.reject(new TypeError('CSP blocks fetch(dataUrl)')));
    vi.stubGlobal('fetch', fetchSpy);

    const project: LibraryProject = {
      id: 'proj-lockers-16',
      name: 'Lockers 16',
      createdAt: 1,
      updatedAt: 1,
      documents: files.map((name, i) => {
        const photo = byTile.get(`locker-tile-${i}`)!;
        return {
          id: `locker-${i}`,
          title: name,
          width: photo.width,
          height: photo.height,
          layerCount: 1,
          thumbnail: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          addedAt: 1,
          source: { kind: 'snapshot' as const, tileDocumentId: `locker-tile-${i}` },
        };
      }),
    };

    const readSource = vi.fn(async (_proj: LibraryProject, id: string) => {
      const index = Number(id.replace('locker-', ''));
      const photo = byTile.get(`locker-tile-${index}`)!;
      return {
        ...photo,
        identity: id,
        revision: '1',
        decoder: 'test-srgb',
        orientation: 1,
        profile: 'srgb' as const,
      };
    });

    const sampleSet = await learnProjectBrandMarks(project, undefined, undefined, '3'.repeat(64));
    const jobSet = await learnProjectBrandMarks(project, readSource, undefined, '4'.repeat(64));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sampleSet.templates.length).toBeGreaterThanOrEqual(1);
    expect(sampleSet.templates.some(t => t.corner === 'bottom-right' && t.members >= 10)).toBe(true);
    expect(jobSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses }))).toEqual(
      sampleSet.templates.map(t => ({ id: t.id, corner: t.corner, members: t.members, witnesses: t.witnesses })),
    );
  }, 30_000);

  it('prevents the sample step and job run from diverging onto separate brand-mark learners', async () => {
    const [dialogSrc, flowSrc, coordinatorSrc, marksSrc, markUiSrc] = await Promise.all([
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/ProjectMethodsDialog.tsx'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/projectMethodFlow.ts'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/automationRuntime/AutomationJobCoordinatorProvider.tsx'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/projectMethodBrandMarks.ts'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/ui/projects/project-methods-lazy/projectMethodBrandMarkUi.ts'), 'utf8'),
    ]);

    expect(dialogSrc).toContain('learnProjectBrandMarks');
    expect(dialogSrc).not.toContain('learnProjectThumbnailBrandMarks');
    expect(flowSrc).toContain('learnProjectBrandMarks');
    expect(coordinatorSrc).toContain('learnProjectBrandMarks');

    expect(marksSrc).not.toMatch(/\bfetch\s*\(/);
    expect(marksSrc).not.toContain('localThumbnailDataUrl');
    expect(marksSrc).toContain('loadProjectDocumentFittedComposite');

    expect(markUiSrc).not.toContain('createBrandMarkLearner');
    expect(markUiSrc).not.toContain('learnProjectThumbnailBrandMarks');
  });
});
