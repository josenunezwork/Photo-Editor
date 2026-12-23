import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { deleteProject, saveProject } from '@/lib/library/libraryDb';
import { createFallbackCataloguePorts, runRoleProgramPhoto } from './catalogueLayerRunner';
import type { LayerProgram } from './layerProgramTypes';
import { projectRoleReviewQueue, readMethodReviewQueue } from './methodEscalation';
import { listProjectMethods } from './methodLibrary';
import { listProjectRoleMethods, saveProjectRoleMethod, saveProjectRoleQueue } from './projectRoleMethodLibrary';
import { previewRoleSample, reproduceApprovedRoleOutput, runProjectRoleBatch, type ProjectRoleBatchRow, type ProjectRolePhotoReader } from './projectRoleBatch';
import { prepareProjectRoleSample, readProjectRoleMethod, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { listRememberedProjectEdits } from './projectRoleMethodMemory';
import { createLocalStorageProgramMemoryStore, programMemoryStorageKeyForProject } from './roleProgramMemory';
import type { RoleProgram } from './roleProgramTypes';

const program: RoleProgram = {
  schema: 'layer-program-role-template-v1', templateId: 'reduce-exposure', name: 'Reduce Exposure',
  description: 'Darken the subject by 0.25 EV.', execution: 'device-local', parameters: [],
  pre: [{ id: 'tone', kind: 'adjust', intent: 'Darken by 0.25 EV.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } } }],
  reframe: null, post: [], policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
};

function product(level: number) {
  const width = 48;
  const height = 40;
  const data = new Uint8Array(width * height * 4).fill(255);
  const subjectMask = new Uint8Array(width * height);
  for (let y = 8; y < 32; y++) {
    for (let x = 10; x < 38; x++) {
      const index = y * width + x;
      subjectMask[index] = 255;
      data.set([level, level - 4, level + 8, 255], index * 4);
    }
  }
  return { source: { width, height, data }, subjectMask, peopleChecked: 'clear' as const };
}

async function approvedMethod(template = program) {
  const approvals = await Promise.all([90, 94, 98].map((level, index) =>
    prepareProjectRoleSample(template, { photoId: `sample-${index}`, ...product(level) })));
  expect(approvals.every(item => item.raster)).toBe(true);
  const method = await synthesizeProjectRoleMethod(template, approvals);
  if (!method) throw new Error('Sample approval was refused.');
  return { method, approvals };
}

afterEach(() => vi.unstubAllGlobals());

it('binds three native approvals to one immutable non-studio method and requires fresh evidence for a revision', async () => {
  const { method, approvals } = await approvedMethod();
  expect(method).toMatchObject({ version: 1, parentDigest: null, proof: { samples: approvals.map(item => ({ photoId: item.photoId })) } });
  expect(await synthesizeProjectRoleMethod(program, [approvals[0]!, approvals[0]!])).toBeNull();
  expect(await synthesizeProjectRoleMethod(program, [...approvals, approvals[0]!])).toBeNull();
  expect(await synthesizeProjectRoleMethod({ ...program, name: 'Different' }, approvals)).toBeNull();
  expect(await synthesizeProjectRoleMethod(program, approvals.map(item => ({ ...item })))).toBeNull();
  expect(await synthesizeProjectRoleMethod(program, approvals.slice(1), method)).toMatchObject({
    methodId: method.methodId, version: 2, parentDigest: method.contentDigest,
  });
  expect(await readProjectRoleMethod(JSON.parse(JSON.stringify(method)))).toEqual(method);
  expect(await readProjectRoleMethod({ ...method, proof: { ...method.proof, samples: [] } })).toBeNull();
  expect(await readProjectRoleMethod({ ...method, program: { ...program, name: 'Changed' } })).toBeNull();
});

it('screens ordinary, shifted, missing and person-present photos while preserving the neighbouring pixels', async () => {
  const { method } = await approvedMethod();
  const clean = product(96);
  const personMask = new Uint8Array(clean.subjectMask.length);
  personMask[0] = 1;
  const ports = createFallbackCataloguePorts();
  const render = vi.spyOn(ports, 'render');
  const adjacent = (8 * clean.source.width + 9) * 4;
  clean.source.data.set(clean.source.data.slice(adjacent + 4, adjacent + 8), adjacent);
  const cases = [
    { photoId: 'ordinary', ...clean, ports },
    { photoId: 'shifted', ...product(190), ports },
    { photoId: 'missing', source: clean.source, subjectMask: new Uint8Array(clean.subjectMask.length), peopleChecked: 'clear' as const, ports },
    { photoId: 'person', ...clean, personMask, ports },
    { photoId: 'unchecked', ...clean, peopleChecked: undefined, ports },
  ];
  const results = await Promise.all(cases.map(item => runProjectRoleMethodPhoto(method, item)));
  expect(render).toHaveBeenCalledTimes(2);
  expect(results.map(result => result.confidence.tier)).toEqual(['auto-pass', 'review-warn', 'escalate', 'escalate', 'escalate']);
  expect(results.slice(1).map(result => result.raster)).toEqual([null, null, null, null]);
  expect(results[4]?.confidence.reasons).toContain('people-unchecked');
  expect(results[3]?.confidence.reasons).toContain('person-detected');
  expect(results[2]?.confidence.reasons).toContain('required-role-missing');
  expect(results[1]?.confidence.reasons).toContain('outside-approved-range:exposureLog2');
  const rgba = results[0]!.raster!.data;
  let insideWrites = 0;
  let outsideWrites = 0;
  for (let i = 0; i < rgba.length; i++) {
    if (rgba[i] === clean.source.data[i]) continue;
    if (clean.subjectMask[i >> 2]) insideWrites++; else outsideWrites++;
  }
  expect(insideWrites).toBeGreaterThan(0);
  expect(outsideWrites).toBe(0);

  for (const target of ['preview', 'native-keep'] as const) {
    const actual = await runRoleProgramPhoto({ photoId: target, target, template: program, ...clean, strictProjectMethod: true });
    expect(actual.measurement.outsideMatteMaxDelta).toBe(0);
    expect(actual.raster.data).toEqual(rgba);
  }
  console.log('Role method: 5 confidence cases, 2 native renders, 2 scoped preview/native comparisons.');
});

it('holds a sample and a run whose program has an operation the device cannot draw, beside one it can', async () => {
  const glow = { ...structuredClone(program.pre[0]!), id: 'glow', node: { type: 'glow', params: { amount: 0.8, radius: 6, threshold: 0.2 } } } as RoleProgram['pre'][number];
  const template: RoleProgram = { ...program, pre: [...program.pre, glow] };
  const sample = await prepareProjectRoleSample(template, { photoId: 'glow', ...product(94) });
  expect(sample.raster).toBeNull();
  expect(sample.confidence).toMatchObject({ tier: 'escalate', reasons: ['operation-not-supported'] });
});

const protectedBackdrop: RoleProgram = {
  ...program, pre: [{ ...program.pre[0]!, where: { role: 'full-frame' }, protect: { role: 'subject' } }],
};

it.each([['an edit to the product', program], ['a backdrop edit protecting the product', protectedBackdrop]] as const)(
  'holds a matte that covers only half the product before preview or native rendering for %s',
  async (_description, template) => {
    const { method } = await approvedMethod(template);
    const input = product(96);
    const original = input.source.data.slice();
    const seam = 24;
    for (let y = 0; y < input.source.height; y++) {
      input.subjectMask.fill(0, y * input.source.width + seam, (y + 1) * input.source.width);
    }
    const ports = createFallbackCataloguePorts();
    const buildAtlas = vi.spyOn(ports, 'buildAtlas');
    const render = vi.spyOn(ports, 'render');
    const sample = await prepareProjectRoleSample(template, { ...input, photoId: 'partial-sample', ports });
    const result = await runProjectRoleMethodPhoto(method, { ...input, photoId: 'partial-repeat', ports });
    const attempts = await Promise.all((['preview', 'native-keep'] as const).map(target =>
      runRoleProgramPhoto({ ...input, photoId: target, target, template, strictProjectMethod: true, ports })));

    expect(buildAtlas).toHaveBeenCalledTimes(4);
    expect(result.confidence).toMatchObject({ tier: 'escalate', score: 0, reasons: expect.arrayContaining(['subject-unreliable']) });
    expect(sample.confidence.reasons).toContain('subject-unreliable');
    expect([sample.raster, result.raster]).toEqual([null, null]);
    expect(render).not.toHaveBeenCalled();
    for (const attempt of attempts) {
      expect(attempt.measurement.subjectReliable).toBe(false);
      expect(attempt.raster.data).toEqual(original);
    }
    expect(input.source.data).toEqual(original);
    console.log('Subject mask: 4 atlas checks, 0 renders, 0 changed bytes at preview and native size.');
  },
);

it('holds a matte recovered only for scene grounding before an automatic subject edit', async () => {
  const { method } = await approvedMethod();
  const width = 96, height = 80;
  const data = new Uint8Array(width * height * 4).fill(255);
  const rectangle = (left: number, top: number, right: number, bottom: number, rgba: readonly number[]) => {
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) data.set(rgba, (y * width + x) * 4);
    }
  };
  rectangle(46, 12, 76, 68, [96, 92, 104, 255]);
  rectangle(26, 38, 40, 46, [124, 112, 119, 255]);
  rectangle(42, 24, 62, 30, [196, 80, 62, 255]);
  const input = { source: { width, height, data }, photoId: 'overlaid-product', peopleChecked: 'clear' as const };
  const ports = createFallbackCataloguePorts();
  const buildAtlas = vi.spyOn(ports, 'buildAtlas');
  const render = vi.spyOn(ports, 'render');
  const result = await runProjectRoleMethodPhoto(method, { ...input, ports });

  expect(buildAtlas).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ raster: null, confidence: { tier: 'escalate',
    reasons: expect.arrayContaining(['subject-unreliable']) } });
  expect(render).not.toHaveBeenCalled();
  console.log('Recovered subject mask: 1 atlas check, 0 automatic renders.');
});

it('withholds a render that touches exterior pixels and refuses stale outputs at export', async () => {
  const { method } = await approvedMethod();
  const input = product(96);
  const defaults = createFallbackCataloguePorts();
  const ports = { ...defaults, render: async (...args: Parameters<typeof defaults.render>) => {
    const original = await defaults.render(...args);
    const data = original.data.slice();
    data[0] = 0;
    return { ...original, data };
  } };
  const held = await runProjectRoleMethodPhoto(method, { photoId: 'leak', ...input, ports });
  expect(held).toMatchObject({ raster: null, confidence: { reasons: ['outside-matte-delta'] } });
  const rows: ProjectRoleBatchRow[] = [];
  const read: ProjectRolePhotoReader = async id => {
    if (id === 'unavailable') throw new Error();
    return product(96);
  };
  await runProjectRoleBatch(method, ['available', 'unavailable'], read, row => { rows.push(row); });
  expect(rows[0]?.output).not.toBeNull();
  expect(rows[1]).toMatchObject({ output: null, confidence: { reasons: ['source-unavailable'] } });
  expect(await reproduceApprovedRoleOutput(method, rows[1]!, read)).toBeNull();
  expect(await reproduceApprovedRoleOutput(method, rows[0]!, async () => product(98))).toBeNull();
  expect(await reproduceApprovedRoleOutput(method, rows[0]!, read)).not.toBeNull();
});

it('does not send a queue or retain legacy provider fields when the queue is opened for review', () => {
  const result = readMethodReviewQueue({ schema: 'method-engine-queue-v1', methodDigest: 'a'.repeat(64), sent: 0, recipient: 'engine',
    totalCapMicros: 500_000, requests: [{ photo: 'one.jpg', check: 'overlay-text', image: '/local/one.jpg', goal: 'text', capMicros: 500_000 }] });
  expect(result).toEqual({ schema: 'method-engine-queue-v1', methodDigest: 'a'.repeat(64), sent: 0,
    requests: [{ photo: 'one.jpg', reasons: ['overlay-text'] }] });
  expect(readMethodReviewQueue({ ...result, sent: 1 })).toBeNull();
  expect(readMethodReviewQueue({ ...result, requests: [result?.requests[0], result?.requests[0]] })).toBeNull();
});

it('offers Keep-derived project memory without reading another project incarnation', async () => {
  const map = new Map<string, string>();
  const storage = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); } };
  const project = { id: 'project', createdAt: 22 };
  const keptMemory = createLocalStorageProgramMemoryStore(programMemoryStorageKeyForProject(project.id, project.createdAt), storage);
  const compiled: LayerProgram = { programId: 'sample', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [],
    pre: [{ ...program.pre[0]!, where: { part: 'product' } } as LayerProgram['pre'][number]], post: [], reframe: null, attempts: [] };
  const admitted = await keptMemory.admitKeptProgram({ program: compiled, goal: program.description,
    scene: { native: { width: 48, height: 40 }, working: { width: 48, height: 40 }, backdrop: 'plain', subject: null, tilt: null,
      corners: [], logoReference: false, upscale: false,
      parts: [{ id: 'product', kind: 'product', label: 'Product', reliable: true, box: { left: 2000, top: 2000, right: 8000, bottom: 8000 } }] },
    outsideMatteMaxDelta: 0, verdictState: 'clean', sharePreviews: true, keptByPerson: true, measuredChecksPassed: true });
  expect(admitted.status).not.toBe('rejected');
  expect(listRememberedProjectEdits(project, storage)).toHaveLength(1);
  expect(listRememberedProjectEdits({ ...project, createdAt: 23 }, storage)).toEqual([]);
});

it('saves immutable methods and a held queue beside existing look rows and cleans both up with the project', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const { method, approvals } = await approvedMethod();
  const project = { id: 'shop', createdAt: 1, updatedAt: 1, name: 'Shop',
    documents: [...method.proof.samples.map(sample => sample.photoId), 'held'].map(id => ({
      id, title: id, width: 48, height: 40, layerCount: 1, addedAt: 1, thumbnail: null,
      source: { kind: 'snapshot' as const, tileDocumentId: id },
    })) };
  await saveProject(project);
  const original = await listProjectRoleMethods(project);
  expect(original).toMatchObject({ methods: [] });
  const canWrite = () => true;
  expect(await saveProjectRoleMethod(project, original!.incarnation, method, () => false)).toBe(false);
  expect(await saveProjectRoleMethod(project, original!.incarnation, method, canWrite)).toBe(true);
  const queue = projectRoleReviewQueue(method.contentDigest, [{ photoId: 'held', confidence: { reasons: ['subject-unreliable', 'no-measured-change'] } }])!;
  expect(await saveProjectRoleQueue(project, original!.incarnation, method, queue, canWrite)).toBe(true);
  const current = await listProjectRoleMethods(project);
  expect(current?.methods).toEqual([method]);
  expect(current?.queues.get(method.contentDigest)).toEqual(queue);
  expect(await listProjectMethods(project.id)).toMatchObject({ status: 'ready', methods: [] });
  const next = await synthesizeProjectRoleMethod(program, approvals.slice(1), method);
  const competing = await synthesizeProjectRoleMethod(program, approvals.slice(0, 1), method);
  expect(await saveProjectRoleMethod(project, original!.incarnation, next!, canWrite)).toBe(true);
  expect(await saveProjectRoleMethod(project, original!.incarnation, competing!, canWrite)).toBe(false);
  await deleteProject(project.id);
  await saveProject(project);
  expect((await listProjectRoleMethods(project))?.methods).toEqual([]);
  expect(await saveProjectRoleMethod(project, original!.incarnation, method, canWrite)).toBe(false);
});

it('returns a held source row when a sample file is unavailable', async () => {
  const { sample } = await previewRoleSample(program, 'missing', async () => { throw new Error(); });
  expect(sample).toMatchObject({ raster: null, confidence: { reasons: ['source-unavailable'] } });
  expect(await synthesizeProjectRoleMethod(program, [sample])).toBeNull();
});


it('holds an over-limit fixed upscale before the native renderer runs', async () => {
  const template: RoleProgram = { ...program, pre: [], reframe: { kind: 'upscale', width: 720, height: 600, scale: 2 } };
  const ports = createFallbackCataloguePorts();
  const render = vi.spyOn(ports, 'render');
  const sample = await prepareProjectRoleSample(template, { ...product(96), photoId: 'small', ports });
  expect(sample).toMatchObject({ raster: null, confidence: { reasons: ['enlargement-exceeded'] } });
  expect(render).not.toHaveBeenCalled();
});

it('grounds a native photograph above the scene encoder limit using a bounded analysis raster', async () => {
  const width = 2096, height = 2016;
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 500; y < 1500; y++) {
    for (let x = 600; x < 1500; x++) data.set([108, 94, 126, 255], (y * width + x) * 4);
  }
  const sample = await prepareProjectRoleSample(program, { source: { width, height, data }, photoId: 'above-scene-limit', peopleChecked: 'clear' });
  expect(sample.raster).toMatchObject({ width, height });
  expect(sample.raster?.data.slice(0, 4)).toEqual(data.slice(0, 4));
  expect(sample.raster?.data[(1000 * width + 1000) * 4]).toBeLessThan(108);
}, 60_000);

it('streams 24 ready, 3 review and 3 hard holds through the same 30-photo runner', async () => {
  const { method } = await approvedMethod();
  const photos = [
    ...Array.from({ length: 24 }, (_, index) => [`ready-${index}`, product(90 + index % 9)] as const),
    ...Array.from({ length: 3 }, (_, index) => [`review-${index}`, product(187 + index)] as const),
    ...Array.from({ length: 2 }, (_, index) => [`missing-${index}`, {
      source: { width: 48, height: 40, data: new Uint8Array(48 * 40 * 4).fill(255) },
      peopleChecked: 'clear' as const,
    }] as const),
    ['person', { ...product(96), peopleChecked: 'detected' as const }] as const,
  ];
  const byId = new Map<string, Awaited<ReturnType<ProjectRolePhotoReader>>>(photos);
  const rows: ProjectRoleBatchRow[] = [];
  let outputs = 0;
  await runProjectRoleBatch(method, [...byId.keys()], async id => byId.get(id)!, (row, result) => {
    rows.push(row);
    if (result) outputs++;
  });
  const ready = rows.filter(row => row.confidence.tier === 'auto-pass');
  const review = rows.filter(row => row.confidence.tier === 'review-warn');
  const held = rows.filter(row => row.confidence.tier === 'escalate');
  expect([ready.length, review.length, held.length, outputs]).toEqual([24, 3, 3, 24]);
  expect(held.find(row => row.photoId === 'person')).toMatchObject({ output: null, confidence: { reasons: ['person-detected'] } });
  const queue = projectRoleReviewQueue(method.contentDigest, [...review, ...held]);
  expect(queue?.requests.map(row => row.photo)).toEqual(['review-0', 'review-1', 'review-2', 'missing-0', 'missing-1', 'person']);
  console.log('Role method batch: 30 checks, 24 outputs, 3 review warnings, 3 hard holds, 6 queued.');
});
