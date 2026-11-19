import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import jpeg from 'jpeg-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildLocalMethodMarkEvidence, createBrandMarkLearner, withLookPresentation } from '@/lib/automation/generalImage/methodBrandMarks';
import { prepareProjectLookReproof } from './projectMethodReproof';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import * as localRunner from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { sampleTestProof, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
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
    '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb/mailboxes',
  ].find(dir => existsSync(join(dir, '05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg')));
  if (!mailboxDir) return;

  const files = (await readdir(mailboxDir)).filter(f => f.endsWith('.jpg')).sort();
  const learner = createBrandMarkLearner();
  const decodedMap = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
  for (const f of files) {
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
