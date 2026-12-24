import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { deflateSync } from 'fflate';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { methodBrandMarkAnalysisProbe } from '@/lib/automation/generalImage/methodBrandMarks';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { writeProjectPhotoPrep } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { learnBrandMarks, type BrandMarkRaster, type BrandMarkSet } from '@/lib/marketplace/brandMarks';
import type { CatalogueRequest } from '@/ui/projects/consistency/catalogueWorkerRequests';
import { canvas, paintPillBadge, paintRect } from '@/test/brandMarksFixture';
import type { ProjectSampleSubjectRequest } from './projectMethodSampleSubject.worker';

vi.setConfig({ testTimeout: 120_000 });

/** Only the stored-photo decode is replaced; the source reader, witness, prepared cache and analysis are the real ones. */
const tiles = vi.hoisted(() => new Map<string, { width: number; height: number; data: Uint8Array }>());
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<object>(),
  loadProjectDocumentSnapshotResource: async (id: string) => tiles.get(id) ?? null,
  loadProjectDocumentFittedComposite: async (id: string) => {
    const pixels = tiles.get(id);
    return pixels ? { pixels, sourceWidth: pixels.width, sourceHeight: pixels.height } : null;
  },
}));

const product = (paint: (image: BrandMarkRaster) => void, width = 320, height = 320) => {
  const image = canvas(width, height);
  paint(image);
  return image;
};
const badged = (i: number) => product(image => {
  paintRect(image, 70 + i * 14, 35 + i * 8, 125, 215, [110 + i * 30, 120, 130]);
  paintPillBadge(image, 238, 292, 80, 27);
});
const PHOTOS: Readonly<Record<string, () => BrandMarkRaster>> = {
  plain: () => product(image => paintRect(image, 90, 60, 140, 200, [60, 90, 130])),
  blank: () => product(() => {}),
  'touches-edge': () => product(image => paintRect(image, 90, 120, 140, 200, [60, 90, 130])),
  busy: () => product(image => {
    for (let y = 0; y < 320; y += 16) for (let x = 0; x < 320; x += 16) {
      paintRect(image, x, y, 16, 16, [(x * 7 + y * 3) % 256, (x * 5 + y * 11) % 256, (x * 13 + y) % 256]);
    }
  }),
  cutout: () => product(image => {
    paintRect(image, 90, 60, 140, 200, [60, 90, 130]);
    for (let p = 0; p < image.rgba.length; p += 4) {
      const x = (p / 4) % 320, y = Math.floor(p / 4 / 320);
      if (x < 90 || x >= 230 || y < 60 || y >= 260) image.rgba[p + 3] = 0;
    }
  }),
  'cutout-at-edge': () => product(image => {
    paintRect(image, 90, 120, 140, 200, [60, 90, 130]);
    for (let p = 0; p < image.rgba.length; p += 4) {
      const x = (p / 4) % 320, y = Math.floor(p / 4 / 320);
      if (x < 90 || x >= 230 || y < 120) image.rgba[p + 3] = 0;
    }
  }),
  badge: () => badged(1),
  'badge-on-product': () => product(image => {
    paintRect(image, 60, 30, 260, 290, [96, 104, 112]);
    paintPillBadge(image, 238, 292, 80, 27);
  }),
  'red-words': () => product(image => {
    paintRect(image, 110, 70, 160, 250, [178, 182, 188]);
    for (let k = 0; k < 8; k++) {
      paintRect(image, 95 + k * 30, 165 + (k % 2) * 4, 18, 5, [215, 92, 90]);
      paintRect(image, 95 + k * 30, 170 + (k % 2) * 4, 5, 18, [215, 92, 90]);
    }
  }, 400, 400),
};
const ref = (name: string, id = name): LibraryDocumentRef => ({ id, title: name, width: 320, height: 320, layerCount: 1, thumbnail: null,
  addedAt: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: name } });
const project: LibraryProject = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1,
  documents: [...Object.keys(PHOTOS).map(name => ref(name)), ref('plain', 'prepared'), ref('plain', 'not an id'), ref('gone')] };

let markSet: BrandMarkSet;
const reply = vi.fn<(result: unknown) => void>();
const worker = globalThis as unknown as { onmessage: ((event: { data: ProjectSampleSubjectRequest | CatalogueRequest }) => void) | null };

beforeAll(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 0, quota: 3_000_000_000 }) } });
  vi.stubGlobal('onmessage', null);
  vi.stubGlobal('postMessage', reply);
  for (const [name, make] of Object.entries(PHOTOS)) {
    const image = make();
    tiles.set(name, { width: image.width, height: image.height, data: new Uint8Array(image.rgba) });
  }
  markSet = learnBrandMarks([0, 1, 2].map(badged));
  expect(markSet.templates.length).toBeGreaterThan(0);

  // A stored row with its own confidence: the worker can only answer with it by matching the witness and reading the row.
  const source = await readProjectMethodSource(project, 'prepared');
  const classical = deriveClassicalSubject(source);
  const { alpha, ...evidence } = classical.evidence;
  const pack = (mask: Uint8Array | null) => mask && { bytes: deflateSync(mask), length: mask.length };
  const witness = (await methodSampleWitness('prepared', source))!;
  expect(await writeProjectPhotoPrep(project, ref('plain', 'prepared'), { witness, mattes: { pixelDigest: witness.pixelDigest,
    classical: { evidence: { ...evidence, reason: 'low-confidence', confidence: 0.4321 }, alpha: pack(alpha),
      workingAlpha: pack(classical.workingAlpha), hasAlpha: classical.hasAlpha, busy: classical.busy } } })).toBe(true);
  await import('./projectMethodSampleSubject.worker');
});
afterAll(() => vi.unstubAllGlobals());

async function ask(data: ProjectSampleSubjectRequest | CatalogueRequest): Promise<string> {
  reply.mockClear();
  worker.onmessage!({ data });
  await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(1), { timeout: 60_000 });
  return JSON.stringify(reply.mock.calls[0]![0]);
}
const sample = (id: string, options: { anchorClipped?: boolean; marks?: boolean } = {}) => ask({ id, projectId: project.id,
  projectCreatedAt: project.createdAt, documents: project.documents, anchorClipped: options.anchorClipped ?? false,
  ...(options.marks ? { markSet } : {}) });

describe('sample checking worker', () => {
  it('answers every synthetic photo with the recorded bytes', async () => {
    const analyses = methodBrandMarkAnalysisProbe.analyses;
    const answers: Record<string, string> = {};
    for (const name of Object.keys(PHOTOS)) {
      answers[name] = await sample(name);
      answers[`${name}, clipped look`] = await sample(name, { anchorClipped: true });
      answers[`${name}, learned marks`] = await sample(name, { marks: true });
    }
    expect(methodBrandMarkAnalysisProbe.analyses - analyses).toBe(Object.keys(PHOTOS).length * 3);
    for (const id of ['prepared', 'not an id', 'gone']) answers[id] = await sample(id);
    expect(answers).toMatchInlineSnapshot(`
      {
        "badge": "{"subjectConfidence":0,"subjectRefusal":{"reason":"cropped-at-source-frame","route":"plain-background"}}",
        "badge, clipped look": "{"subjectConfidence":0,"subjectRefusal":{"reason":"cropped-at-source-frame","route":"plain-background"}}",
        "badge, learned marks": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":84,"y":43,"width":125,"height":215}},"subjectConfidence":0.95,"subjectRefusal":null}",
        "badge-on-product": "{"subjectConfidence":0,"subjectRefusal":{"reason":"no-subject","route":"source-alpha"}}",
        "badge-on-product, clipped look": "{"subjectConfidence":0,"subjectRefusal":{"reason":"no-subject","route":"source-alpha"}}",
        "badge-on-product, learned marks": "{"subjectConfidence":0,"subjectRefusal":{"reason":"no-subject","route":"source-alpha"}}",
        "blank": "{"subjectConfidence":null,"subjectRefusal":null}",
        "blank, clipped look": "{"subjectConfidence":null,"subjectRefusal":null}",
        "blank, learned marks": "{"subjectConfidence":null,"subjectRefusal":null}",
        "busy": "{"subjectConfidence":0,"subjectRefusal":{"reason":"more-than-one-product","route":"busy-scene"}}",
        "busy, clipped look": "{"subjectConfidence":0,"subjectRefusal":{"reason":"more-than-one-product","route":"busy-scene"}}",
        "busy, learned marks": "{"subjectConfidence":0,"subjectRefusal":{"reason":"more-than-one-product","route":"busy-scene"}}",
        "cutout": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":60,"width":140,"height":200}},"subjectConfidence":1,"subjectRefusal":null}",
        "cutout, clipped look": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":60,"width":140,"height":200}},"subjectConfidence":1,"subjectRefusal":null}",
        "cutout, learned marks": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":60,"width":140,"height":200}},"subjectConfidence":1,"subjectRefusal":null}",
        "cutout-at-edge": "{"subjectConfidence":0,"subjectRefusal":{"reason":"cropped-at-source-frame","route":"source-alpha"}}",
        "cutout-at-edge, clipped look": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":120,"width":140,"height":200},"clipped":{"left":false,"right":false,"top":false,"bottom":true}},"subjectConfidence":1,"subjectRefusal":null}",
        "cutout-at-edge, learned marks": "{"subjectConfidence":0,"subjectRefusal":{"reason":"cropped-at-source-frame","route":"source-alpha"}}",
        "gone": "null",
        "not an id": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":60,"width":140,"height":200}},"subjectConfidence":0.95,"subjectRefusal":null}",
        "plain": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":60,"width":140,"height":200}},"subjectConfidence":0.95,"subjectRefusal":null}",
        "plain, clipped look": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":60,"width":140,"height":200}},"subjectConfidence":0.95,"subjectRefusal":null}",
        "plain, learned marks": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":60,"width":140,"height":200}},"subjectConfidence":0.95,"subjectRefusal":null}",
        "prepared": "{"subjectConfidence":0.4321,"subjectRefusal":{"reason":"low-confidence","route":"plain-background"}}",
        "red-words": "{"subjectConfidence":0,"subjectRefusal":{"reason":"overlay-text","route":"mark-evidence"}}",
        "red-words, clipped look": "{"subjectConfidence":0,"subjectRefusal":{"reason":"overlay-text","route":"mark-evidence"}}",
        "red-words, learned marks": "{"subjectConfidence":0,"subjectRefusal":{"reason":"overlay-text","route":"mark-evidence"}}",
        "touches-edge": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":120,"width":140,"height":198}},"subjectConfidence":0.95,"subjectRefusal":null}",
        "touches-edge, clipped look": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":120,"width":140,"height":198}},"subjectConfidence":0.95,"subjectRefusal":null}",
        "touches-edge, learned marks": "{"framing":{"sourceSize":{"width":320,"height":320},"bounds":{"x":90,"y":120,"width":140,"height":198}},"subjectConfidence":0.95,"subjectRefusal":null}",
      }
    `);
  });

  it('answers catalogue measurements with the recorded bytes', async () => {
    const answers: Record<string, string> = {};
    for (const tileId of ['plain', 'busy', 'gone']) {
      for (const kind of ['snapshot', 'consistency-snapshot'] as const) answers[`${tileId}, ${kind}`] = await ask({ kind, tileId });
    }
    expect(answers).toMatchInlineSnapshot(`
      {
        "busy, consistency-snapshot": "{"width":320,"height":320,"kind":"scene","backdrop":null,"uneven":null,"mean":0.4677195294117836,"highlight":0.8941176470588236,"shadow":0,"neutral":{"warm":0,"green":0},"framing":null,"cropped":false,"sharpness":1}",
        "busy, snapshot": "{"width":320,"height":320,"background":135.73151999999521,"brightness":0.4677195294117836,"framing":null,"clipped":null,"busy":true,"cornerLogo":false,"subjectReason":"more-than-one-product","tiltDegrees":null}",
        "gone, consistency-snapshot": "null",
        "gone, snapshot": "null",
        "plain, consistency-snapshot": "{"width":320,"height":320,"kind":"plain","backdrop":[255,255,255],"uneven":0,"mean":0.8193275122551283,"highlight":1,"shadow":0.3411764705882353,"neutral":null,"framing":{"fill":0.625,"x":0.5,"y":0.5},"cropped":false,"sharpness":1}",
        "plain, snapshot": "{"width":320,"height":320,"background":1.7905676941154307e-12,"brightness":0.8193275122551285,"framing":{"fill":0.625,"x":0.5,"y":0.5},"clipped":null,"busy":false,"cornerLogo":false,"subjectReason":null,"tiltDegrees":0}",
      }
    `);
  });
});

/**
 * Every source file the worker loads with it, each with the file that imports it. Type-only imports are left out, as the build
 * drops them; so are `import()` calls, which cost nothing here unless the worker uses the function that makes them.
 */
function loadedWith(entry: string): Map<string, string> {
  const from = new Map([[entry, '']]);
  for (const file of from.keys()) {
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    });
    for (const statement of ts.createSourceFile(file, outputText, ts.ScriptTarget.ESNext).statements) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))) continue;
      if (!statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const fileName = statement.moduleSpecifier.text;
      const base = fileName.startsWith('@/') ? resolve('src', fileName.slice(2)) : fileName.startsWith('.') ? resolve(dirname(file), fileName) : null;
      const target = base && [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base].find(path => /\.tsx?$/u.test(path) && existsSync(path));
      if (target && !from.has(target)) from.set(target, file);
    }
  }
  return from;
}

describe('what the sample checking worker loads', () => {
  it('leaves out saved Look parsing, adjustment tables and engine programs', () => {
    const from = loadedWith(resolve('src/ui/projects/project-methods-lazy/projectMethodSampleSubject.worker.ts'));
    const chain = (file: string): string => {
      const importer = from.get(file);
      return (importer ? `${chain(importer)} > ` : '') + relative(resolve('src'), file);
    };
    expect(from.size).toBeGreaterThan(40);
    expect([
      'engine/ops/registry.ts',
      'engine/ops/presets.ts',
      'lib/automation/agent/creativePartner/treatmentMapping.ts',
      'lib/automation/generalImage/layerProgramContract.ts',
      'lib/automation/generalImage/methodLocalRunner.ts',
      'lib/automation/generalImage/methodProtocol.ts',
      'lib/automation/generalImage/methodRecipeProtocol.ts',
      'lib/automation/generalImage/methodSampleProof.ts',
      'lib/automation/generalImage/operationRegistry.ts',
      'lib/automation/recipe/recipeValidation.ts',
    ].map(name => resolve('src', name)).filter(file => from.has(file)).map(chain)).toEqual([]);
  });
});
