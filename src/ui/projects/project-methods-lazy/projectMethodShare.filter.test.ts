import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import * as libraryDb from '@/lib/library/libraryDb';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import * as methodFlow from './projectMethodFlow';
import { saveProvenProjectMethod } from './projectMethodFlow';
import { handBuiltMethodVersion } from './projectMethodHandBuilt';
import { hasOtherProjectMethods, prepareImportedProjectLook, readOtherProjectMethods } from './projectMethodShare';

const project = (id: string, extra: Partial<LibraryProject> = {}): LibraryProject => ({
  id,
  name: `Project ${id}`,
  createdAt: 1,
  updatedAt: 10,
  documents: [],
  ...extra,
});

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('excludes soft-deleted projects and skips look-free or stale-only projects before reading saved methods', async () => {
  const version = await handBuiltMethodVersion({
    name: 'Studio White',
    request: 'Studio White',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'remove',
    size: { width: 32, height: 32 },
  });
  const { proof } = await sampleTestProof(version);

  const projects: LibraryProject[] = [
    project('active-with-look', { updatedAt: 40 }),
    project('active-no-look', { updatedAt: 30 }),
    project('active-stale-only', { updatedAt: 20 }),
    project('deleted-with-look', { updatedAt: 50, deletedAt: 100 }),
    project('archived-with-look', { updatedAt: 15, archivedAt: 90 }),
  ];

  const labelsSpy = vi.spyOn(libraryDb, 'readProjectLookLabels').mockResolvedValue(new Map([
    ['active-with-look', [{ methodId: version.methodId, name: 'Studio White', stale: false }]],
    ['active-stale-only', [{ methodId: 'stale-m', name: 'Old Look', stale: true }]],
    ['deleted-with-look', [{ methodId: version.methodId, name: 'Deleted Look', stale: false }]],
    ['archived-with-look', [{ methodId: version.methodId, name: 'Archived Look', stale: false }]],
  ]));

  const readSpy = vi.spyOn(methodFlow, 'readSavedProjectMethods').mockImplementation(async projectId => ({
    methods: [{
      methodId: version.methodId,
      name: `Look for ${projectId}`,
      versions: [{ version, proof, stale: false }],
    }],
  }));

  const looks = await readOtherProjectMethods('', projects);
  expect(labelsSpy).toHaveBeenCalledTimes(1);
  expect(labelsSpy).toHaveBeenCalledWith(['active-with-look', 'active-no-look', 'active-stale-only', 'archived-with-look']);
  expect(readSpy.mock.calls.map(call => call[0])).toEqual(['active-with-look', 'archived-with-look']);
  expect(looks.map(look => look.projectId)).toEqual(['active-with-look', 'archived-with-look']);

  labelsSpy.mockClear();
  readSpy.mockClear();

  expect(await hasOtherProjectMethods('', [project('deleted-only', { deletedAt: 100 })])).toBe(false);
  expect(labelsSpy).not.toHaveBeenCalled();
  expect(readSpy).not.toHaveBeenCalled();

  expect(await hasOtherProjectMethods('', [project('active-no-look'), project('active-stale-only')])).toBe(false);
  expect(labelsSpy).toHaveBeenCalledTimes(1);
  expect(readSpy).not.toHaveBeenCalled();
});

it('falls back to scanning remaining projects when readProjectLookLabels throws', async () => {
  const version = await handBuiltMethodVersion({
    name: 'Fallback Look',
    request: 'Fallback Look',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  const { proof } = await sampleTestProof(version);

  const projects: LibraryProject[] = [
    project('deleted-proj', { deletedAt: 100 }),
    project('fallback-proj', { updatedAt: 20 }),
  ];

  vi.spyOn(libraryDb, 'readProjectLookLabels').mockRejectedValue(new Error('idb busy'));
  const readSpy = vi.spyOn(methodFlow, 'readSavedProjectMethods').mockResolvedValue({
    methods: [{
      methodId: version.methodId,
      name: 'Fallback Look',
      versions: [{ version, proof, stale: false }],
    }],
  });

  const looks = await readOtherProjectMethods('', projects);
  expect(looks.map(look => look.projectId)).toEqual(['fallback-proj']);
  expect(readSpy.mock.calls.map(call => call[0])).toEqual(['fallback-proj']);
  expect(await hasOtherProjectMethods('', projects)).toBe(true);
});

it('reads only projects with saved looks in IndexedDB and omits soft-deleted projects', async () => {
  const built = await handBuiltMethodVersion({
    name: 'IndexedDB Look',
    request: 'IndexedDB Look',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  const { context, proof } = await sampleTestProof(built);

  await saveProject(project('with-look', { updatedAt: 30 }));
  await saveProject(project('no-look-1', { updatedAt: 20 }));
  await saveProject(project('no-look-2', { updatedAt: 10 }));
  await saveProject(project('deleted-look', { updatedAt: 40 }));
  expect(await saveProvenProjectMethod('with-look', context, proof)).toBe('saved');
  expect(await saveProvenProjectMethod('deleted-look', context, proof)).toBe('saved');
  await saveProject(project('deleted-look', { updatedAt: 40, deletedAt: 500 }));

  const readSpy = vi.spyOn(methodFlow, 'readSavedProjectMethods');
  const looks = await readOtherProjectMethods('');
  expect(looks.map(look => look.projectId)).toEqual(['with-look']);
  expect(readSpy.mock.calls.map(call => call[0])).toEqual(['with-look']);
});

it('shows only the latest version\'s sample picture: a newer version without one has none, not the older version\'s', async () => {
  const version = await handBuiltMethodVersion({
    name: 'Studio White',
    request: 'Studio White',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'remove',
    size: { width: 32, height: 32 },
  });
  const { proof } = await sampleTestProof(version);
  const olderPicture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  vi.spyOn(libraryDb, 'readProjectLookLabels').mockResolvedValue(new Map([
    ['other', [{ methodId: version.methodId, name: 'Studio White', stale: false }]],
  ]));
  const older = { version, proof, stale: false, samplePreviewDataUrl: olderPicture };
  const read = vi.spyOn(methodFlow, 'readSavedProjectMethods');
  const pictureOf = async (versions: (typeof older | Omit<typeof older, 'samplePreviewDataUrl'>)[]) => {
    read.mockResolvedValueOnce({ methods: [{ methodId: version.methodId, name: 'Studio White', versions }] });
    return (await readOtherProjectMethods('', [project('other')])).map(look => look.samplePreviewDataUrl);
  };

  expect(await pictureOf([older])).toEqual([olderPicture]);
  expect(await pictureOf([older, { version, proof, stale: false }])).toEqual([null]);
});

it('says that a copied look leaves its lighting match behind, and only then', async () => {
  const settings = { name: 'Matched', request: 'White', margin: 0.1, background: '#ffffff', shadow: 'keep' as const, size: { width: 45, height: 45 } };
  const matched = await handBuiltMethodVersion({ ...settings, referenceTone: { profileDigest: 'a'.repeat(64),
    tone: { mode: 'reference', evidence: 'project-photo', photoId: 'photo', luminance: 0.3, linearRgb: null } } });
  expect((await prepareImportedProjectLook(matched.definition))?.lightingLeftOut).toBe(true);
  expect((await prepareImportedProjectLook((await handBuiltMethodVersion(settings)).definition))?.lightingLeftOut).toBeUndefined();
});

it('names what a look written by an older version loses, and nothing when only a step\'s fingerprint is old', async () => {
  const { definition } = await handBuiltMethodVersion({ name: 'Mug', request: 'White', margin: 0.1, background: '#ffffff', shadow: 'keep',
    size: { width: 45, height: 45 }, whenTooSmall: 'keep-size' });
  if (definition.schema !== 'general-image-method-v6') throw new Error('unexpected schema');
  const { artifact } = definition;
  const look = (step: { revision?: string; digest?: string }, written: object = {}) => prepareImportedProjectLook({ ...definition,
    artifact: { ...artifact, helpers: artifact.helpers.map((helper, index) => index ? helper : { ...helper, ...step }), ...written } });
  const written = { subjectPrompt: 'the red mug',
    checks: artifact.checks.map(check => check.metric === 'subject-position' ? { ...check, tolerance: 0.01 } : check) };

  expect((await look({ revision: 'older-1' }, written))?.partsLeftOut).toEqual(['product', 'checks']);
  expect((await look({ revision: 'older-1' }))?.partsLeftOut).toBeUndefined();
  expect((await look({ digest: 'b'.repeat(64) }, written))?.partsLeftOut).toBeUndefined();
});
