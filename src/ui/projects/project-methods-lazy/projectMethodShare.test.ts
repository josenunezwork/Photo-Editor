import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import jpeg from 'jpeg-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  buildApprovedMarginTextSetting,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
  encodeApprovedMarginMarkPng,
  encodeReplacementMarkPng,
  withLookPresentation,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { prepareProjectLookReproof } from './projectMethodReproof';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import * as localRunner from '@/lib/automation/generalImage/methodLocalRunner';
import { listProjectMethods, saveProjectRecipeMethod } from '@/lib/automation/generalImage/methodLibrary';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import {
  acceptMethodSampleTrial,
  createMethodSampleProof,
  methodSampleWitness,
  runMethodSampleTrial,
  type MethodProofContext,
} from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestProof, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import * as libraryDb from '@/lib/library/libraryDb';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { localMethodPixels } from '@/test/localMethodFixture';
import { executeMethodWork } from '@/../scripts/catalogue/methodWorker';
import { runMethodFiles } from '@/../scripts/catalogue/methodRun';
import * as methodFlow from './projectMethodFlow';
import { readSavedProjectMethods, saveProvenProjectMethod, type ProjectSampleTrial } from './projectMethodFlow';
import { handBuiltMethodVersion, newProjectMethodVersion } from './projectMethodHandBuilt';
import {
  hasOtherProjectMethods,
  MAX_PROJECT_LOOK_FILE_BYTES,
  openProjectLookFile,
  parseProjectLookFileText,
  prepareImportedProjectLook,
  projectLookFileName,
  readOtherProjectMethods,
  sampleTrialPreviewDataUrl,
  serializeProjectLookFile,
} from './projectMethodShare';

const tempRoots: string[] = [];

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(tempRoots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

it('pins the exact CLI look file format with zero photo thumbnails, names, paths, witnesses, or project metadata', async () => {
  await saveProject({
    id: 'mailboxes-proj',
    name: 'Mailboxes Catalogue',
    createdAt: 1,
    updatedAt: 2,
    documents: [{
      id: 'photo-secret-01',
      title: '01-secret-mailbox-photo.jpg',
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-secret-01' },
    }],
  });

  const built = await handBuiltMethodVersion({
    name: 'Shop Square 32',
    request: 'Derived from /Users/shop/private/01-secret-mailbox-photo.jpg in Mailboxes Catalogue',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'remove',
    size: { width: 32, height: 32 },
  });
  if (built.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
  const seededDefinition = parseStoredGeneralImageMethodDefinition({
    ...built.definition,
    guidance: 'Checked against /Users/shop/private/01-secret-mailbox-photo.jpg',
    artifact: {
      ...built.definition.artifact,
      recipe: {
        ...built.definition.artifact.recipe,
        description: '01-secret-mailbox-photo.jpg',
        tags: ['photo-secret-01'],
      },
    },
  })!;
  const version = await newProjectMethodVersion(seededDefinition, 'on-device');
  const { context, proof } = await sampleTestProof(version);
  const previewPixels = localMethodPixels();
  const samplePreview = sampleTrialPreviewDataUrl([{
    refId: 'photo-secret-01',
    witness: context.samples[0]!,
    reason: null,
    trial: {
      sample: context.samples[0]!,
      result: {
        status: 'checks-passed',
        candidate: { preview: previewPixels },
      },
    } as unknown as ProjectSampleTrial['trial'],
  }]);
  expect(samplePreview).toMatch(/^data:image\/png;base64,/);

  expect(await saveProvenProjectMethod('mailboxes-proj', context, proof, {
    sourceProjectName: 'Secret Supplier Project',
    samplePreviewDataUrl: samplePreview!,
  })).toBe('saved');

  const saved = (await readSavedProjectMethods('mailboxes-proj'))!.methods[0]!;
  const entry = saved.versions[0]!;
  const exportedText = await serializeProjectLookFile(saved, entry);

  for (const forbidden of [
    'data:image/',
    '01-secret-mailbox-photo.jpg',
    '/Users/shop',
    'photo-secret-01',
    'tile-secret-01',
    'mailboxes-proj',
    'Mailboxes Catalogue',
    'Secret Supplier Project',
    version.methodId,
    context.samples[0]!.originalByteDigest,
    context.samples[0]!.pixelDigest,
    'sampleProof',
    'samplePreviewDataUrl',
    'sourceProjectName',
  ]) {
    expect(exportedText).not.toContain(forbidden);
  }

  const parsedJson = JSON.parse(exportedText) as Record<string, unknown>;
  expect(Object.keys(parsedJson).sort()).toEqual([
    'appliesWhen',
    'artifact',
    'excludes',
    'guidance',
    'name',
    'parameters',
    'purpose',
    'referenceSlots',
    'schema',
  ]);
  expect(parsedJson.schema).toBe('general-image-method-v6');
  expect(parsedJson.name).toBe('Shop Square 32');
  expect(parsedJson.guidance).toBe('');
  expect(parsedJson.referenceSlots).toEqual([]);
  const artifact = parsedJson.artifact as Record<string, unknown>;
  expect(Object.keys(artifact).sort()).toEqual([
    'capabilityRevision',
    'checks',
    'execution',
    'helpers',
    'kind',
    'limits',
    'logos',
    'maxEnlargement',
    'onCheckFailure',
    'recipe',
    'referenceProfileDigest',
    'targetProfile',
  ]);
  expect(artifact.logos).toEqual({ policy: 'keep' });
  expect(artifact.maxEnlargement).toBe(1.25);
  expect(artifact.referenceProfileDigest).toBeNull();
  expect(artifact.targetProfile).toEqual({
    width: 32,
    height: 32,
    background: '#ffffff',
    tone: { mode: 'preserve' },
    shadow: 'remove',
  });

  // Prove the exact saved file runs directly through the command-line method pipeline.
  const root = await mkdtemp(join(tmpdir(), 'lookshare-cli-'));
  tempRoots.push(root);
  const input = join(root, 'in');
  const out = join(root, 'out');
  await mkdir(input);
  await writeFile(join(input, 'item.png'), encodeRgba8Png({ ...previewPixels, data: previewPixels.rgba }));
  const cliReceipt = await runMethodFiles({
    method: JSON.parse(exportedText),
    input,
    out,
    jobs: 1,
    execute: executeMethodWork,
  });
  expect(cliReceipt).toMatchObject({ count: 1, written: 1, needsCheck: 0, providerRequests: 0, providerSpend: 0 });
  expect((await readFile(join(out, '0001-item.png-result.png'))).byteLength).toBeGreaterThan(0);
});

it('writes declared defaults only for text parameters when exporting an engine-written look', async () => {
  const built = await handBuiltMethodVersion({
    name: 'Engine Mailbox 32',
    request: 'White background',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  if (built.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
  const engineDefinition = parseStoredGeneralImageMethodDefinition({
    ...built.definition,
    parameters: [
      ...built.definition.parameters,
      { name: 'clientNote', type: 'text', maxLength: 120, default: 'Declared default note' },
    ],
    artifact: {
      ...built.definition.artifact,
      subjectPrompt: 'aluminum mailbox',
    },
  })!;
  const version = await newProjectMethodVersion(engineDefinition, 'gpt-5.4');
  const { proof } = await sampleTestProof(version);
  const entry = {
    version,
    proof: {
      ...proof,
      parameters: {
        margin: 0.15,
        clientNote: 'Typed secret supplier note in Mailboxes Catalogue',
      },
    },
  };

  const exportedText = await serializeProjectLookFile({ name: 'Engine Mailbox 32' }, entry);
  expect(exportedText).not.toContain('Typed secret supplier note');
  const parsed = JSON.parse(exportedText) as {
    parameters: readonly Record<string, unknown>[];
    artifact: { subjectPrompt?: string };
  };
  expect(parsed.artifact.subjectPrompt).toBe('aluminum mailbox');
  expect(parsed.parameters).toEqual([
    { name: 'margin', type: 'number', min: 0.05, max: 0.45, default: 0.15 },
    { name: 'clientNote', type: 'text', maxLength: 120, default: 'Declared default note' },
  ]);
});

it('opens valid and stale-fingerprint CLI look files for sample trial and rejects invalid or oversized files', async () => {
  const version = await handBuiltMethodVersion({
    name: 'Locker Square 280',
    request: 'Locker look',
    margin: 0.12,
    background: '#f2f2f2',
    shadow: 'keep',
    size: { width: 280, height: 280 },
  });
  if (version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
  const currentJson = JSON.stringify(version.definition, null, 2);
  const opened = await openProjectLookFile(new Blob([currentJson], { type: 'application/json' }));
  expect(opened.status).toBe('ready');
  if (opened.status !== 'ready') throw new Error('Expected valid look file');
  expect(opened.look.name).toBe('Locker Square 280');
  expect(opened.look.settings).toMatchObject({
    name: 'Locker Square 280',
    margin: 0.12,
    background: '#f2f2f2',
    shadow: 'keep',
    size: { width: 280, height: 280 },
  });
  expect(opened.look.next).toMatchObject({ version: 1, parentDigest: null });
  expect(opened.look.sourceProjectName).toBeUndefined();

  // A CLI file from an earlier editor build still imports settings for fresh sample trial.
  const staleCliMethod = structuredClone(version.definition);
  (staleCliMethod.artifact.helpers[0] as { digest: string }).digest = '0'.repeat(64);
  const openedStale = await parseProjectLookFileText(JSON.stringify(staleCliMethod));
  expect(openedStale.status).toBe('ready');
  if (openedStale.status !== 'ready') throw new Error('Expected stale CLI file settings to import');
  expect(openedStale.look.settings).toMatchObject({ margin: 0.12, background: '#f2f2f2', size: { width: 280, height: 280 } });
  expect(openedStale.look.next).not.toBeNull();

  expect((await parseProjectLookFileText('not-json')).status).toBe('invalid');
  expect((await parseProjectLookFileText(JSON.stringify({ id: 'recipe', steps: [] }))).status).toBe('invalid');
  expect((await openProjectLookFile(new Blob(['x'.repeat(MAX_PROJECT_LOOK_FILE_BYTES + 1)]))).status).toBe('too-large');
  expect(projectLookFileName('Mailboxes Catalogue!')).toBe('mailboxes-catalogue.look.json');
});

it('lists looks saved in other projects with project name, settings summary, and sample result thumbnail', async () => {
  await saveProject({ id: 'mailboxes', name: 'Mailboxes Catalogue', createdAt: 1, updatedAt: 10, documents: [] });
  await saveProject({ id: 'lockers', name: 'Lockers Catalogue', createdAt: 2, updatedAt: 20, documents: [] });

  expect(await hasOtherProjectMethods('lockers')).toBe(false);

  const built = await handBuiltMethodVersion({
    name: 'Catalogue 32',
    request: 'Catalogue 32',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  const { context, proof } = await sampleTestProof(built);
  const previewUrl = sampleTrialPreviewDataUrl([{
    refId: 'sample-1',
    witness: context.samples[0]!,
    reason: null,
    trial: {
      sample: context.samples[0]!,
      result: { status: 'checks-passed', candidate: { preview: localMethodPixels() } },
    } as unknown as ProjectSampleTrial['trial'],
  }]);
  expect(await saveProvenProjectMethod('mailboxes', context, proof, { samplePreviewDataUrl: previewUrl! })).toBe('saved');

  expect(await hasOtherProjectMethods('lockers')).toBe(true);
  expect(await hasOtherProjectMethods('mailboxes')).toBe(false);

  const otherLooks = await readOtherProjectMethods('lockers');
  expect(otherLooks).toHaveLength(1);
  expect(otherLooks[0]).toMatchObject({
    projectId: 'mailboxes',
    projectName: 'Mailboxes Catalogue',
    name: 'Catalogue 32',
    samplePreviewDataUrl: previewUrl,
  });
  expect(otherLooks[0]!.settingsSummary).toContain('32 × 32 px');

  const imported = await prepareImportedProjectLook(otherLooks[0]!.version.definition, {
    name: otherLooks[0]!.name,
    parameters: otherLooks[0]!.proof.parameters,
    sourceProjectName: otherLooks[0]!.projectName,
  });
  expect(imported).toMatchObject({
    name: 'Catalogue 32',
    sourceProjectName: 'Mailboxes Catalogue',
  });
});

it('never falls back to original photo thumbnails or runLocalMethod, bounds sibling reads to 3, and stops on abort', async () => {
  const originalThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const built = await handBuiltMethodVersion({
    name: 'No Stored Preview',
    request: 'No Stored Preview',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  const { context, proof } = await sampleTestProof(built);
  await saveProject({
    id: 'source-proj',
    name: 'Source Shop',
    createdAt: 1,
    updatedAt: 10,
    documents: context.samples.map((sample, index) => ({
      id: sample.id,
      title: `original-${index}.jpg`,
      width: 80,
      height: 80,
      layerCount: 1,
      thumbnail: originalThumb,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `tile-${index}` },
    })),
  });
  await saveProject({ id: 'dest-proj', name: 'Dest Shop', createdAt: 2, updatedAt: 20, documents: [] });
  expect(await saveProvenProjectMethod('source-proj', context, proof)).toBe('saved');

  const runnerSpy = vi.spyOn(localRunner, 'runLocalMethod');
  const withoutPreview = await readOtherProjectMethods('dest-proj');
  expect(withoutPreview).toHaveLength(1);
  expect(withoutPreview[0]!.samplePreviewDataUrl).toBeNull();
  expect(runnerSpy).not.toHaveBeenCalled();

  const siblingProjects: LibraryProject[] = Array.from({ length: 8 }, (_unused, i) => ({
    id: `sib-${i}`,
    name: `Sibling ${i}`,
    createdAt: 1,
    updatedAt: 100 - i,
    documents: [],
  }));
  let inFlight = 0;
  let maxInFlight = 0;
  const visited: string[] = [];
  const abortController = new AbortController();
  vi.spyOn(libraryDb, 'readProjectLookLabels').mockResolvedValue(
    new Map(siblingProjects.map(project => [project.id, [{ methodId: 'm1', name: 'Look', stale: false }]])),
  );
  const readSpy = vi.spyOn(methodFlow, 'readSavedProjectMethods').mockImplementation(async projectId => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    visited.push(projectId);
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    inFlight -= 1;
    return { methods: [] };
  });

  await readOtherProjectMethods('dest-proj', siblingProjects);
  expect(maxInFlight).toBe(3);
  expect(visited).toHaveLength(8);

  visited.length = 0;
  readSpy.mockImplementation(async projectId => {
    visited.push(projectId);
    if (visited.length === 3) abortController.abort();
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    return { methods: [] };
  });
  const abortedResult = await readOtherProjectMethods('dest-proj', siblingProjects, abortController.signal);
  expect(abortedResult).toEqual([]);
  expect(visited).toHaveLength(3);
});

it('ignores stale looks and looks whose settings cannot be read in hasOtherProjectMethods so it matches the picker', async () => {
  const built = await handBuiltMethodVersion({
    name: 'Catalogue 32',
    request: 'Catalogue 32',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 32, height: 32 },
  });
  const { proof } = await sampleTestProof(built);
  const stale = await staleSampleTestLook(built, proof);
  const projects: LibraryProject[] = [
    { id: 'current', name: 'Current', createdAt: 1, updatedAt: 30, documents: [] },
    { id: 'stale-only', name: 'Stale Shop', createdAt: 1, updatedAt: 20, documents: [] },
    { id: 'bad-settings', name: 'Bad Settings Shop', createdAt: 1, updatedAt: 10, documents: [] },
  ];

  vi.spyOn(libraryDb, 'readProjectLookLabels').mockResolvedValue(new Map([
    ['stale-only', [{ methodId: stale.version.methodId, name: 'Stale Look', stale: true }]],
    ['bad-settings', [{ methodId: built.methodId, name: 'Unreadable Settings Look', stale: false }]],
  ]));
  const readSpy = vi.spyOn(methodFlow, 'readSavedProjectMethods').mockImplementation(async projectId => {
    if (projectId === 'stale-only') {
      return {
        methods: [{
          methodId: stale.version.methodId,
          name: 'Stale Look',
          versions: [{ version: stale.version, proof: stale.proof, stale: true }],
        }],
      };
    }
    if (projectId === 'bad-settings') {
      return {
        methods: [{
          methodId: built.methodId,
          name: 'Unreadable Settings Look',
          versions: [{
            version: built,
            proof: { ...proof, parameters: { margin: 999 } },
            stale: false,
          }],
        }],
      };
    }
    return { methods: [] };
  });

  expect(await readOtherProjectMethods('current', projects)).toEqual([]);
  expect(await hasOtherProjectMethods('current', projects)).toBe(false);

  readSpy.mockImplementation(async projectId => {
    if (projectId === 'bad-settings') {
      return {
        methods: [{
          methodId: built.methodId,
          name: 'Usable Look',
          versions: [{ version: built, proof, stale: false }],
        }],
      };
    }
    return { methods: [] };
  });
  expect(await readOtherProjectMethods('current', projects)).toHaveLength(1);
  expect(await hasOtherProjectMethods('current', projects)).toBe(true);
});

it('defaults every real look path (new, retried stale, imported from file/project, CLI) to maxEnlargement 1.25, preserves explicit 1.0, and passes all 7 clean mailboxes while holding mailboxes/17 until keep-size', async () => {
  // 1) New look made in the dialog (handBuiltMethodVersion without explicit maxEnlargement)
  const newLook = await handBuiltMethodVersion({
    name: 'Mailboxes 1000',
    request: 'Mailboxes 1000',
    margin: 0.075,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 1000, height: 1000 },
  });
  if (newLook.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
  expect(newLook.definition.artifact.maxEnlargement).toBe(1.25);

  // Explicit 1.0 stays 1.0
  const explicit1x = await handBuiltMethodVersion({
    name: 'Mailboxes 1000 Strict',
    request: 'Mailboxes 1000 Strict',
    margin: 0.075,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 1000, height: 1000 },
    maxEnlargement: 1,
  });
  if (explicit1x.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 look');
  expect(explicit1x.definition.artifact.maxEnlargement).toBe(1);

  // 2) Stale look WITHOUT maxEnlargement retried via prepareProjectLookReproof -> successor gets 1.25
  const { maxEnlargement: _dropped, ...legacyArtifact } = newLook.definition.artifact;
  const legacyDef = { ...newLook.definition, artifact: legacyArtifact };
  const legacyVersion = await newProjectMethodVersion(legacyDef, 'on-device');
  const { proof: legacyProof } = await sampleTestProof(await handBuiltMethodVersion({
    name: 'Small', request: 'Small', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 },
  }));
  const staleLegacy = await staleSampleTestLook(legacyVersion, legacyProof);
  const retried = await prepareProjectLookReproof({
    methodId: staleLegacy.version.methodId,
    name: 'Retried Legacy',
    versions: [{ version: staleLegacy.version, proof: staleLegacy.proof, stale: true }],
  }, { version: staleLegacy.version, proof: staleLegacy.proof, stale: true });
  expect(retried?.next?.definition.artifact).toMatchObject({ maxEnlargement: 1.25 });
  expect(retried?.settings.maxEnlargement).toBe(1.25);

  // Stale look WITH explicit maxEnlargement: 1 keeps 1.0 on retry
  const staleStrict = await staleSampleTestLook(explicit1x, legacyProof);
  const retriedStrict = await prepareProjectLookReproof({
    methodId: staleStrict.version.methodId,
    name: 'Retried Strict',
    versions: [{ version: staleStrict.version, proof: staleStrict.proof, stale: true }],
  }, { version: staleStrict.version, proof: staleStrict.proof, stale: true });
  expect(retriedStrict?.next?.definition.artifact).toMatchObject({ maxEnlargement: 1 });

  // 3) Imported from a file WITHOUT maxEnlargement -> gets 1.25 visibly on import
  const importedFromFile = await parseProjectLookFileText(JSON.stringify(legacyDef));
  expect(importedFromFile.status).toBe('ready');
  if (importedFromFile.status !== 'ready') throw new Error('Expected ready file import');
  expect(importedFromFile.look.settings.maxEnlargement).toBe(1.25);
  expect(importedFromFile.look.next?.definition.artifact).toMatchObject({ maxEnlargement: 1.25 });
  expect(importedFromFile.look.maxEnlargementDefaulted).toBe(true);

  // Imported from a file WITH explicit 1.0 -> stays 1.0 and does not report defaulted
  const importedStrict = await parseProjectLookFileText(JSON.stringify(explicit1x.definition));
  expect(importedStrict.status).toBe('ready');
  if (importedStrict.status !== 'ready') throw new Error('Expected ready strict file import');
  expect(importedStrict.look.settings.maxEnlargement).toBe(1);
  expect(importedStrict.look.next?.definition.artifact).toMatchObject({ maxEnlargement: 1 });
  expect(importedStrict.look.maxEnlargementDefaulted).toBeUndefined();

  // 4) Imported from another project WITHOUT maxEnlargement -> gets 1.25 visibly
  const importedFromProject = await prepareImportedProjectLook(legacyDef, { sourceProjectName: 'Donor Shop' });
  expect(importedFromProject?.settings.maxEnlargement).toBe(1.25);
  expect(importedFromProject?.next?.definition.artifact).toMatchObject({ maxEnlargement: 1.25 });
  expect(importedFromProject?.maxEnlargementDefaulted).toBe(true);

  // 5) Exported look file carries maxEnlargement: 1.25 for CLI execution
  const exportedJson = await serializeProjectLookFile({ name: 'CLI Export' }, { version: newLook, proof: legacyProof });
  const cliFromFile = JSON.parse(exportedJson) as typeof newLook.definition;
  expect(cliFromFile.artifact.maxEnlargement).toBe(1.25);

  // Real-photo proof on mailboxes 05, 14, 15, 16, 22, 29, 35 (all Ready on every path) and mailboxes/17 (held at 1.25x, Ready with keep-size)
  const mailboxDir = [
    resolve(process.cwd(), 'tests/fixtures/photos/smb/mailboxes'),
    `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb/mailboxes`,
  ].find(dir => existsSync(join(dir, '05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg')));
  if (!mailboxDir) return;

  const learner = createBrandMarkLearner();
  const decodedMap = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
  for (const f of smbMailboxPhotoNames) {
    const buf = await readFile(join(mailboxDir, f));
    const d = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 1024, maxResolutionInMP: 100 });
    const img = { width: d.width, height: d.height, rgba: new Uint8Array(d.data.buffer, d.data.byteOffset, d.data.byteLength) };
    learner.add(img);
    decodedMap.set(f.slice(0, 2), img);
  }
  const markSet = learner.finish();
  const targetDefs = [
    ['new-dialog', newLook.definition],
    ['retried-stale', retried!.next!.definition],
    ['imported-file', importedFromFile.look.next!.definition],
    ['imported-project', importedFromProject!.next!.definition],
    ['cli-current-file', cliFromFile],
    ['cli-omitted-field', legacyDef],
  ] as const;

  const sevenClean = ['05', '14', '15', '16', '22', '29', '35'] as const;
  for (const num of sevenClean) {
    const img = decodedMap.get(num)!;
    const markEvidence = await buildLocalMethodMarkEvidence(img, markSet);
    const src = { ...img, identity: `mb-${num}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const, markEvidence };
    // Explicit 1.0 holds these 7 clean mailboxes
    const strictRes = await localRunner.runLocalMethod(explicit1x.definition, src);
    expect(strictRes.status, `mb-${num} explicit 1.0`).toBe('needs-check');
    expect(strictRes.receipt.failures, `mb-${num} explicit 1.0 failures`).toEqual(['source-enlargement-required']);
    // Every real 1.25x path passes all 7 clean mailboxes
    for (const [label, def] of targetDefs) {
      const res = await localRunner.runLocalMethod(def, src);
      expect(res.status, `mb-${num} via ${label}`).toBe('checks-passed');
    }
  }

  // mailboxes/17 needs ~1.31x: stays held at 1.25x with source-enlargement-required and passes with keep-size
  const mb17 = decodedMap.get('17')!;
  const mb17Ev = await buildLocalMethodMarkEvidence(mb17, markSet);
  const mb17Src = { ...mb17, identity: 'mb-17', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const, markEvidence: mb17Ev };
  const mb17Held = await localRunner.runLocalMethod(newLook.definition, mb17Src);
  expect(mb17Held.status).toBe('needs-check');
  expect(mb17Held.receipt.failures).toEqual(['source-enlargement-required']);
  const keepSizeLook = await withLookPresentation(newLook, { whenTooSmall: 'keep-size' });
  const mb17KeepSize = await localRunner.runLocalMethod(keepSizeLook.definition, mb17Src);
  expect(mb17KeepSize.status).toBe('checks-passed');
}, 90_000);

it('shares one size budget across definition, proof issuance, save, and existing-version comparison with 3 max-size approved marks plus a max replacement logo', async () => {
  await saveProject({ id: 'max-budget-proj', name: 'Max Budget', createdAt: 1, updatedAt: 2, documents: [] });

  // Build deterministic pseudo-random rasters whose plain PNG encodings sit right under the 32,768-byte cap
  // (3 marks + 1 replacement logo > 160,000 definition bytes, exceeding the old 150,000 proof/save limit).
  const makeNearMaxRaster = (seed: number, width = 94, height = 94) => {
    const rgba = new Uint8Array(width * height * 4);
    let s = (seed * 2654435761) >>> 0;
    for (let i = 0; i < width * height; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const p = i * 4;
      rgba[p] = (s >>> 24) & 0xff;
      rgba[p + 1] = (s >>> 16) & 0xff;
      rgba[p + 2] = (s >>> 8) & 0xff;
      rgba[p + 3] = 255;
    }
    return { width, height, rgba };
  };

  const approvedMarks = await Promise.all([
    encodeApprovedMarginMarkPng(makeNearMaxRaster(1)),
    encodeApprovedMarginMarkPng(makeNearMaxRaster(2)),
    encodeApprovedMarginMarkPng(makeNearMaxRaster(3)),
  ]);
  const replacementLogo = await encodeReplacementMarkPng({
    ...makeNearMaxRaster(4),
    corner: 'bottom-right',
    size: 0.22,
    inset: 0.02,
  });
  const marginText = await buildApprovedMarginTextSetting(approvedMarks);
  expect(marginText).not.toBe('check');

  const built = await handBuiltMethodVersion({
    name: 'Max Marks + Logo',
    request: 'White background, product centred, same margin on every photo',
    margin: 0.1,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 120, height: 120 },
    logos: { policy: 'replace', mark: replacementLogo },
    marginText,
  });

  const defJson = JSON.stringify(built.definition);
  expect(defJson.length).toBeGreaterThan(155_000);
  expect(parseStoredGeneralImageMethodDefinition(built.definition)).not.toBeNull();

  // Build 3 distinct clean studio sources with a shared corner badge so all 3 sample trials pass.
  const productRects = [
    { x0: 40, y0: 40, x1: 150, y1: 210, rgb: [42, 92, 152] as const },
    { x0: 55, y0: 65, x1: 185, y1: 185, rgb: [148, 72, 64] as const },
    { x0: 70, y0: 30, x1: 165, y1: 230, rgb: [54, 132, 82] as const },
  ];
  const rawSamples = productRects.map((rect, idx) => {
    const w = 320;
    const h = 320;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = rect.y0; y < rect.y1; y++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        rgba.set([rect.rgb[0], rect.rgb[1], rect.rgb[2], 255], (y * w + x) * 4);
      }
    }
    // Shared corner badge in bottom-right corner with white spacing between glyphs (< 90% ink coverage).
    for (let k = 0; k < 5; k++) {
      for (let y = 286; y < 304; y++) {
        for (let x = 244 + k * 12; x < 252 + k * 12; x++) {
          rgba.set([24, 52, 98, 255], (y * w + x) * 4);
        }
      }
    }
    for (let y = 307; y < 310; y++) {
      for (let x = 244; x < 300; x++) {
        rgba.set([64, 72, 82, 255], (y * w + x) * 4);
      }
    }
    return { width: w, height: h, rgba, idx };
  });
  const learner = createBrandMarkLearner();
  for (const s of rawSamples) learner.add(s);
  const markSet = learner.finish();
  expect(markSet.templates).toHaveLength(1);
  const sampleSources = await Promise.all(rawSamples.map(async s => {
    const base = { width: s.width, height: s.height, rgba: s.rgba, identity: `max-budget-${s.idx}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const };
    const markEvidence = await buildLocalMethodMarkEvidence(base, markSet);
    const originalByteDigest = `${String(s.idx + 1).repeat(64)}`;
    return { ...base, originalByteDigest, markEvidence };
  }));
  const witnesses = await Promise.all(sampleSources.map(async (src, i) => {
    const w = await methodSampleWitness(`sample-${i}`, src);
    if (!w) throw new Error('Expected sample witness');
    return w;
  }));
  const trials = await Promise.all(sampleSources.map(async (src, i) => {
    const trial = await runMethodSampleTrial(built, witnesses[i]!, src, {});
    if (!trial || !await acceptMethodSampleTrial(trial)) {
      throw new Error(`Expected trial ${i} to pass: ${JSON.stringify(trial?.result.receipt)}`);
    }
    return trial;
  }));

  // Proof issuance, save, and existing-version comparison must all succeed on the validated max-size look.
  const context: MethodProofContext = { version: built, parameters: {}, samples: witnesses };
  const proof = await createMethodSampleProof(context, trials);
  expect(proof).not.toBeNull();
  expect(proof!.trials).toHaveLength(3);
  expect(await saveProvenProjectMethod('max-budget-proj', context, proof!)).toBe('saved');
  // Re-saving directly via saveProjectRecipeMethod exercises existing-version canonical comparison in methodLibrary.ts.
  const listed = await listProjectMethods('max-budget-proj');
  expect(listed.status).toBe('ready');
  if (listed.status !== 'ready') throw new Error('Expected ready project method list');
  const existingSave = await saveProjectRecipeMethod('max-budget-proj', listed.fence, context, proof!, () => true);
  expect(existingSave.status).toBe('existing');
}, 30_000);

it('refuses portable look files with duplicate JSON keys at both browser import and CLI intake before parsing loses them', async () => {
  const version = await handBuiltMethodVersion({
    name: 'Duplicate Key Check',
    request: 'Duplicate key test',
    margin: 0.12,
    background: '#ffffff',
    shadow: 'keep',
    size: { width: 64, height: 64 },
  });
  const baseJson = JSON.stringify(version.definition);
  const dupMarginTextJson = baseJson.replace(
    '"kind":"recipe",',
    '"kind":"recipe","marginText":"check","marginText":"check",',
  );
  const unicodeDupJson = baseJson.replace(
    '"kind":"recipe",',
    '"kind":"recipe","marginText":"check","\\u006darginText":"check",',
  );

  // 1) Browser intake refuses both literal and Unicode-escaped duplicate keys.
  expect((await parseProjectLookFileText(dupMarginTextJson)).status).toBe('invalid');
  expect((await parseProjectLookFileText(unicodeDupJson)).status).toBe('invalid');

  // 2) CLI intake (`scripts/method.ts`) refuses duplicate keys before writing any output.
  const root = await mkdtemp(join(tmpdir(), 'gimpshop-dup-key-cli-'));
  tempRoots.push(root);
  const methodPath = join(root, 'dup.look.json');
  const inDir = join(root, 'in');
  const outDir = join(root, 'out');
  await mkdir(inDir, { recursive: true });
  await writeFile(methodPath, dupMarginTextJson, 'utf8');
  const execFileAsync = promisify(execFile);
  let cliStderr = '';
  let failed = false;
  try {
    await execFileAsync(
      resolve(process.cwd(), 'node_modules/.bin/vite-node'),
      [resolve(process.cwd(), 'scripts/method.ts'), 'run', '--method', methodPath, '--in', inDir, '--out', outDir],
      { cwd: process.cwd() },
    );
  } catch (err) {
    failed = true;
    cliStderr = String((err as { stderr?: string }).stderr ?? '');
  }
  expect(failed).toBe(true);
  expect(cliStderr).toMatch(/duplicate keys/i);
  expect(existsSync(outDir)).toBe(false);
}, 30_000);

async function makeCapabilityLookFixture() {
  const {
    buildSavedCapability,
    CAPABILITY_PROOF_SCHEMA,
    CAPABILITY_RUNTIME_DIGEST,
    computeCapabilityOutputDigest,
    computeCapabilityPhotoDigest,
    computeCapabilityTaskDigest,
    finalizeCapabilityProof,
  } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const {
    CAPABILITY_RUNTIME_ID,
    CAPABILITY_STD_REVISION,
    CAPABILITY_VERDICT_REASONS,
    computeCapabilitySourceDigest,
  } = await import('@/lib/automation/generalImage/capability/capabilityProtocol');
  const { buildMethodCapabilityBindingFromSaved } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { sampleTestProof, sampleTestVersion } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');
  const { openNodeCapabilitySandbox } = await import('@/../scripts/catalogue/capabilityNodeSandbox');

  const verdictSource = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
  const makePhoto = (fill: number) => {
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i++) {
      rgba[i * 4] = fill; rgba[i * 4 + 1] = fill; rgba[i * 4 + 2] = fill; rgba[i * 4 + 3] = 255;
    }
    return { width: 16, height: 16, rgba };
  };
  const samplePhotos = [makePhoto(240), makePhoto(20)];
  const heldOutPhotos = [makePhoto(230), makePhoto(180), makePhoto(120), makePhoto(15)];
  const sampleDigests = samplePhotos.map(computeCapabilityPhotoDigest);
  const heldOutDigests = heldOutPhotos.map(computeCapabilityPhotoDigest);
  const passOutputDigest = computeCapabilityOutputDigest({ kind: 'verdict', pass: true, reasonCode: 0, reasonText: CAPABILITY_VERDICT_REASONS[0] });
  const failOutputDigest = computeCapabilityOutputDigest({ kind: 'verdict', pass: false, reasonCode: 4, reasonText: CAPABILITY_VERDICT_REASONS[4] });
  const taskDigest = computeCapabilityTaskDigest({
    taskKind: 'verdict',
    outputKind: 'verdict',
    stage: 'pre-check',
    thresholdPolicyName: null,
    samples: [
      { photoDigest: sampleDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: sampleDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [4] } },
    ],
    heldOut: [
      { photoDigest: heldOutDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: heldOutDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: heldOutDigests[2]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
      { photoDigest: heldOutDigests[3]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [4] } },
    ],
  });
  const sourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    source: verdictSource,
  });
  const capProof = finalizeCapabilityProof({
    schema: CAPABILITY_PROOF_SCHEMA,
    languageVersion: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    taskDigest,
    taskKind: 'verdict',
    outputKind: 'verdict',
    inputKind: 'photo-rgba8',
    stage: 'pre-check',
    thresholdPolicyName: null,
    limits,
    sourceDigest,
    setSummaryDigest: null,
    status: 'proven',
    attemptsUsed: 1,
    distinctHeldOut: 4,
    samplePhotoDigests: sampleDigests,
    heldOutPhotoDigests: heldOutDigests,
    samples: [
      { photoId: 'doc-s0', photoDigest: sampleDigests[0]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-s1', photoDigest: sampleDigests[1]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 4, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: failOutputDigest },
    ],
    heldOut: [
      { photoId: 'doc-h0', photoDigest: heldOutDigests[0]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-h1', photoDigest: heldOutDigests[1]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-h2', photoDigest: heldOutDigests[2]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
      { photoId: 'doc-h3', photoDigest: heldOutDigests[3]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 4, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: failOutputDigest },
    ],
  });
  const savedCap = buildSavedCapability({ source: verdictSource, proof: capProof });
  const binding = await buildMethodCapabilityBindingFromSaved(savedCap, {
    capabilityId: 'cap-room-triage',
    name: 'Hold room scenes',
    sentence: 'Hold full-room installation photographs for review.',
  });
  const bundle = {
    task: { kind: 'verdict' as const, capabilityId: 'cap-room-triage', name: 'Hold room scenes' },
    sampleBindings: [
      { documentRefId: 'doc-s0', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-s1', expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [4] } },
    ],
    heldOutBindings: [
      { documentRefId: 'doc-h0', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-h1', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-h2', expected: { kind: 'verdict' as const, pass: true } },
      { documentRefId: 'doc-h3', expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [4] } },
    ],
  };

  const base = await sampleTestVersion();
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const defWithCap = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [binding] } };
  const versionWithCap = {
    ...base,
    definition: defWithCap,
    contentDigest: await digestGeneralImageMethodDefinition(defWithCap),
  };
  const { context, proof } = await sampleTestProof(versionWithCap, 3, {
    openCapabilitySandbox: def => openNodeCapabilitySandbox(def),
  });
  return { savedCap, binding, bundle, versionWithCap, context, proof, CAPABILITY_RUNTIME_DIGEST };
}

it('saveProvenProjectMethod carries capabilityProofs and capabilityVerificationBundles through to methodLibrary', async () => {
  await saveProject({ id: 'cap-save-proj', name: 'Cap Save', createdAt: 1, updatedAt: 2, documents: [] });
  const { savedCap, bundle, context, proof } = await makeCapabilityLookFixture();
  expect(await saveProvenProjectMethod('cap-save-proj', context, proof, {
    capabilityProofs: { 'cap-room-triage': savedCap },
    capabilityVerificationBundles: { 'cap-room-triage': bundle },
  })).toBe('saved');

  const listed = await listProjectMethods('cap-save-proj');
  expect(listed.status).toBe('ready');
  if (listed.status !== 'ready') throw new Error('Expected ready');
  expect(listed.evidence[0]?.summary.capabilityProofs?.['cap-room-triage']?.proof.proofDigest).toBe(savedCap.proof.proofDigest);
  expect(listed.recipeMeta?.[0]?.capabilityVerificationBundles?.['cap-room-triage']?.task.capabilityId).toBe('cap-room-triage');

  const saved = await readSavedProjectMethods('cap-save-proj');
  expect(saved?.methods[0]?.versions[0]?.capabilityProofs?.['cap-room-triage']?.proof.proofDigest).toBe(savedCap.proof.proofDigest);
  expect(saved?.methods[0]?.versions[0]?.capabilityVerificationBundles?.['cap-room-triage']?.task.capabilityId).toBe('cap-room-triage');
}, 30_000);

it('withLookPresentation preserves artifact.capabilities and recomputes contentDigest', async () => {
  const { binding, versionWithCap } = await makeCapabilityLookFixture();
  const updated = await withLookPresentation(versionWithCap, { whenTooSmall: 'keep-size' });
  expect(updated.definition.schema).toBe('general-image-method-v6');
  if (updated.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  expect(updated.definition.artifact.whenTooSmall).toBe('keep-size');
  expect(updated.definition.artifact.capabilities).toEqual([binding]);
  expect(updated.contentDigest).not.toBe(versionWithCap.contentDigest);
}, 30_000);

it('shares add-shadow settings while omitting the project’s frozen lighting reference', async () => {
  const { proof } = await sampleTestProof(await handBuiltMethodVersion({
    name: 'Local look', request: 'Keep the product', margin: 0.075, background: '#ffffff', shadow: 'keep',
    size: { width: 45, height: 45 },
  }));
  const referenceTone = { profileDigest: 'a'.repeat(64), tone: {
    mode: 'reference', evidence: 'project-photo', photoId: 'private-reference-photo', luminance: 0.3, linearRgb: [1, 0.95, 0.92],
  } } as const;
  const version = await handBuiltMethodVersion({
    name: 'Local look', request: 'Keep the product', margin: 0.075, background: '#ffffff', shadow: 'add', referenceTone,
  });
  const serialized = await serializeProjectLookFile({ name: 'Local look' }, { version, proof });
  expect(serialized).not.toContain(referenceTone.tone.photoId);
  expect(serialized).not.toContain(referenceTone.profileDigest);
  expect(JSON.parse(serialized).artifact.targetProfile).toMatchObject({ shadow: 'add', tone: { mode: 'preserve' } });
  const imported = await prepareImportedProjectLook(version.definition);
  expect(imported?.settings).toMatchObject({ shadow: 'add' });
  expect(imported?.settings.referenceTone).toBeUndefined();
});

it('serializeProjectLookFile preserves artifact.capabilities for both on-device and engine looks', async () => {
  const { binding, versionWithCap, proof } = await makeCapabilityLookFixture();
  const onDeviceVersion = { ...versionWithCap, provenance: { model: 'on-device', route: 'routine' as const } };
  const engineVersion = { ...versionWithCap, provenance: { model: 'gpt-5.4', route: 'routine' as const } };

  for (const candidateVersion of [onDeviceVersion, engineVersion]) {
    const exportedJson = await serializeProjectLookFile({ name: 'Cap Export' }, { version: candidateVersion, proof });
    const parsed = JSON.parse(exportedJson) as { artifact?: { capabilities?: unknown[] } };
    expect(parsed.artifact?.capabilities).toEqual([binding]);
  }
}, 30_000);

it('prepareProjectLookReproof refreshes stale capability runtimeDigests to the installed runtime digest', async () => {
  const { buildMethodCapabilityBinding, verifyMethodCapabilityBindingDigests } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { binding, versionWithCap, proof, CAPABILITY_RUNTIME_DIGEST } = await makeCapabilityLookFixture();

  const { contentDigest: _oldDigest, sourceDigest: _oldSrc, ...bindingInput } = binding;
  const staleBinding = await buildMethodCapabilityBinding({
    ...bindingInput,
    runtimeDigest: 'f'.repeat(64),
  });
  if (versionWithCap.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const staleDef = {
    ...versionWithCap.definition,
    artifact: { ...versionWithCap.definition.artifact, capabilities: [staleBinding] },
  };
  const staleVersion = {
    ...versionWithCap,
    definition: staleDef,
    contentDigest: await digestGeneralImageMethodDefinition(staleDef),
  };
  const staleProof = { ...proof, methodContentDigest: staleVersion.contentDigest };
  const retried = await prepareProjectLookReproof(
    {
      methodId: staleVersion.methodId,
      name: staleVersion.definition.name,
      versions: [{ version: staleVersion, proof: staleProof, stale: true }],
    },
    { version: staleVersion, proof: staleProof, stale: true },
  );
  expect(retried?.next).not.toBeNull();
  expect(retried?.next?.definition.schema).toBe('general-image-method-v6');
  if (retried?.next?.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const rebound = retried.next.definition.artifact.capabilities;
  expect(rebound).toHaveLength(1);
  expect(rebound![0]!.runtimeDigest).toBe(CAPABILITY_RUNTIME_DIGEST);
  expect(rebound![0]!.capabilityId).toBe(binding.capabilityId);
  expect(rebound![0]!.proofDigest).toBe(binding.proofDigest);
  expect(await verifyMethodCapabilityBindingDigests(rebound![0]!)).toBe(true);
}, 30_000);

it('carries capabilityProofs and capabilityVerificationBundles across prepareProjectLookReproof and cross-project reuse', async () => {
  await saveProject({ id: 'src-cap-proj', name: 'Source Cap Project', createdAt: 1, updatedAt: 2, documents: [] });
  const { savedCap, bundle, versionWithCap, context, proof } = await makeCapabilityLookFixture();
  expect(await saveProvenProjectMethod('src-cap-proj', context, proof, {
    capabilityProofs: { 'cap-room-triage': savedCap },
    capabilityVerificationBundles: { 'cap-room-triage': bundle },
  })).toBe('saved');

  // Cross-project reuse carries capabilityProofs and capabilityVerificationBundles onto OtherProjectSavedLook and ImportedProjectLook.
  const otherLooks = await readOtherProjectMethods('dest-proj');
  expect(otherLooks).toHaveLength(1);
  expect(otherLooks[0]?.capabilityProofs?.['cap-room-triage']?.proof.proofDigest).toBe(savedCap.proof.proofDigest);
  expect(otherLooks[0]?.capabilityVerificationBundles?.['cap-room-triage']?.task.capabilityId).toBe('cap-room-triage');
  const imported = await prepareImportedProjectLook(otherLooks[0]!.version.definition, {
    name: otherLooks[0]!.name,
    parameters: otherLooks[0]!.proof.parameters,
    sourceProjectName: otherLooks[0]!.projectName,
    model: otherLooks[0]!.version.provenance.model,
    capabilityProofs: otherLooks[0]!.capabilityProofs,
    capabilityVerificationBundles: otherLooks[0]!.capabilityVerificationBundles,
  });
  expect(imported?.capabilityProofs?.['cap-room-triage']?.proof.proofDigest).toBe(savedCap.proof.proofDigest);
  expect(imported?.capabilityVerificationBundles?.['cap-room-triage']?.task.capabilityId).toBe('cap-room-triage');
  expect(imported?.settings.capabilities).toHaveLength(1);

  // Reproof preserves capabilityProofs and capabilityVerificationBundles from the saved version entry.
  const entry = {
    version: versionWithCap,
    proof,
    stale: false,
    capabilityProofs: { 'cap-room-triage': savedCap },
    capabilityVerificationBundles: { 'cap-room-triage': bundle },
  };
  const retried = await prepareProjectLookReproof(
    { methodId: versionWithCap.methodId, name: versionWithCap.definition.name, versions: [entry] },
    entry,
  );
  expect(retried?.capabilityProofs?.['cap-room-triage']?.proof.proofDigest).toBe(savedCap.proof.proofDigest);
  expect(retried?.capabilityVerificationBundles?.['cap-room-triage']?.task.capabilityId).toBe('cap-room-triage');
}, 30_000);
