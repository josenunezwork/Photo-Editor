import { resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { deflateSync } from 'fflate';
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
import { loadedWith, lookAndEngineChains } from '@/test/loadedSources';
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
        "busy, consistency-snapshot": "{"width":320,"height":320,"kind":"scene","backdrop":null,"uneven":null,"mean":0.4677195294117836,"highlight":0.8941176470588236,"shadow":0,"neutral":{"warm":0,"green":0},"framing":null,"cropped":false,"sharpness":1,"smooth":false,"product":null,"glint":null,"lights":[240,240,240],"text":false}",
        "busy, snapshot": "{"width":320,"height":320,"background":135.73151999999521,"brightness":0.4677195294117836,"framing":null,"clipped":null,"busy":true,"cornerLogo":false,"subjectReason":"more-than-one-product","tiltDegrees":null}",
        "gone, consistency-snapshot": "null",
        "gone, snapshot": "null",
        "plain, consistency-snapshot": "{"width":320,"height":320,"kind":"plain","backdrop":[255,255,255],"uneven":0,"mean":0.8193275122551283,"highlight":1,"shadow":0.3411764705882353,"neutral":null,"framing":{"fill":0.63125,"x":0.5,"y":0.5},"cropped":false,"sharpness":1,"smooth":true,"product":{"spots":{"0":60,"1":90,"2":130,"3":60,"4":90,"5":130,"6":60,"7":90,"8":130,"9":60,"10":90,"11":130,"12":60,"13":90,"14":130,"15":60,"16":90,"17":130,"18":60,"19":90,"20":130,"21":60,"22":90,"23":130,"24":60,"25":90,"26":130,"27":60,"28":90,"29":130,"30":60,"31":90,"32":130,"33":60,"34":90,"35":130,"36":60,"37":90,"38":130,"39":60,"40":90,"41":130,"42":60,"43":90,"44":130,"45":60,"46":90,"47":130,"48":60,"49":90,"50":130,"51":60,"52":90,"53":130,"54":60,"55":90,"56":130,"57":60,"58":90,"59":130,"60":60,"61":90,"62":130,"63":60,"64":90,"65":130,"66":60,"67":90,"68":130,"69":60,"70":90,"71":130,"72":60,"73":90,"74":130,"75":60,"76":90,"77":130,"78":60,"79":90,"80":130,"81":60,"82":90,"83":130,"84":60,"85":90,"86":130,"87":60,"88":90,"89":130,"90":60,"91":90,"92":130,"93":60,"94":90,"95":130,"96":60,"97":90,"98":130,"99":60,"100":90,"101":130,"102":60,"103":90,"104":130,"105":60,"106":90,"107":130,"108":60,"109":90,"110":130,"111":60,"112":90,"113":130,"114":60,"115":90,"116":130,"117":60,"118":90,"119":130,"120":60,"121":90,"122":130,"123":60,"124":90,"125":130,"126":60,"127":90,"128":130,"129":60,"130":90,"131":130,"132":60,"133":90,"134":130,"135":60,"136":90,"137":130,"138":60,"139":90,"140":130,"141":60,"142":90,"143":130,"144":60,"145":90,"146":130,"147":60,"148":90,"149":130,"150":60,"151":90,"152":130,"153":60,"154":90,"155":130,"156":60,"157":90,"158":130,"159":60,"160":90,"161":130,"162":60,"163":90,"164":130,"165":60,"166":90,"167":130,"168":60,"169":90,"170":130,"171":60,"172":90,"173":130,"174":60,"175":90,"176":130,"177":60,"178":90,"179":130,"180":60,"181":90,"182":130,"183":60,"184":90,"185":130,"186":60,"187":90,"188":130,"189":60,"190":90,"191":130,"192":60,"193":90,"194":130,"195":60,"196":90,"197":130,"198":60,"199":90,"200":130,"201":60,"202":90,"203":130,"204":60,"205":90,"206":130,"207":60,"208":90,"209":130,"210":60,"211":90,"212":130,"213":60,"214":90,"215":130,"216":60,"217":90,"218":130,"219":60,"220":90,"221":130,"222":60,"223":90,"224":130,"225":60,"226":90,"227":130,"228":60,"229":90,"230":130,"231":60,"232":90,"233":130,"234":60,"235":90,"236":130,"237":60,"238":90,"239":130,"240":60,"241":90,"242":130,"243":60,"244":90,"245":130,"246":60,"247":90,"248":130,"249":60,"250":90,"251":130,"252":60,"253":90,"254":130,"255":60,"256":90,"257":130,"258":60,"259":90,"260":130,"261":60,"262":90,"263":130,"264":60,"265":90,"266":130,"267":60,"268":90,"269":130,"270":60,"271":90,"272":130,"273":60,"274":90,"275":130,"276":60,"277":90,"278":130,"279":60,"280":90,"281":130,"282":60,"283":90,"284":130,"285":60,"286":90,"287":130,"288":60,"289":90,"290":130,"291":60,"292":90,"293":130,"294":60,"295":90,"296":130,"297":60,"298":90,"299":130,"300":60,"301":90,"302":130,"303":60,"304":90,"305":130,"306":60,"307":90,"308":130,"309":60,"310":90,"311":130,"312":60,"313":90,"314":130,"315":60,"316":90,"317":130,"318":60,"319":90,"320":130,"321":60,"322":90,"323":130,"324":60,"325":90,"326":130,"327":60,"328":90,"329":130,"330":60,"331":90,"332":130,"333":60,"334":90,"335":130,"336":60,"337":90,"338":130,"339":60,"340":90,"341":130,"342":60,"343":90,"344":130,"345":60,"346":90,"347":130,"348":60,"349":90,"350":130,"351":60,"352":90,"353":130,"354":60,"355":90,"356":130,"357":60,"358":90,"359":130},"outline":{"0":149,"1":150,"2":150,"3":151,"4":153,"5":155,"6":158,"7":161,"8":164,"9":168,"10":173,"11":179,"12":185,"13":193,"14":201,"15":212,"16":224,"17":238,"18":255,"19":254,"20":247,"21":239,"22":234,"23":229,"24":224,"25":221,"26":218,"27":216,"28":215,"29":214,"30":213,"31":214,"32":215,"33":216,"34":218,"35":221,"36":224,"37":229,"38":234,"39":239,"40":247,"41":254,"42":255,"43":238,"44":224,"45":212,"46":201,"47":193,"48":185,"49":179,"50":173,"51":168,"52":164,"53":161,"54":158,"55":155,"56":153,"57":151,"58":150,"59":150,"60":149,"61":150,"62":150,"63":151,"64":153,"65":155,"66":158,"67":161,"68":164,"69":168,"70":173,"71":179,"72":185,"73":193,"74":201,"75":212,"76":224,"77":238,"78":255,"79":254,"80":247,"81":239,"82":234,"83":229,"84":224,"85":221,"86":218,"87":216,"88":215,"89":214,"90":213,"91":214,"92":215,"93":216,"94":218,"95":221,"96":224,"97":229,"98":234,"99":239,"100":247,"101":254,"102":255,"103":238,"104":224,"105":212,"106":201,"107":193,"108":185,"109":179,"110":173,"111":168,"112":164,"113":161,"114":158,"115":155,"116":153,"117":151,"118":150,"119":150},"reach":0.3767135623730951,"x":0.5,"y":0.5},"glint":[60,90,130],"lights":[60,90,130],"text":false}",
        "plain, snapshot": "{"width":320,"height":320,"background":1.7905676941154307e-12,"brightness":0.8193275122551285,"framing":{"fill":0.625,"x":0.5,"y":0.5},"clipped":null,"busy":false,"cornerLogo":false,"subjectReason":null,"tiltDegrees":0}",
      }
    `);
  });
});

describe('what the sample checking worker loads', () => {
  it('leaves out saved Look parsing, adjustment tables and engine programs', () => {
    const from = loadedWith(resolve('src/ui/projects/project-methods-lazy/projectMethodSampleSubject.worker.ts'));
    expect(from.size).toBeGreaterThan(40);
    expect(lookAndEngineChains(from)).toEqual([]);
  });
});
