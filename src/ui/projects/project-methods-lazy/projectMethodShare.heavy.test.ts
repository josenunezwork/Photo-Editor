import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import jpeg from 'jpeg-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  buildApprovedMarginTextSetting,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
  encodeApprovedMarginMarkPng,
  encodeReplacementMarkPng,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { withLookPresentation } from '@/lib/automation/generalImage/methodLookPresentation';
import { prepareProjectLookReproof } from './projectMethodReproof';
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
import { saveProject } from '@/lib/library/libraryDb';
import { smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { saveProvenProjectMethod } from './projectMethodFlow';
import { handBuiltMethodVersion, newProjectMethodVersion } from './projectMethodHandBuilt';
import { parseProjectLookFileText, prepareImportedProjectLook, serializeProjectLookFile } from './projectMethodShare';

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
}, 180_000);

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
}, 180_000);
