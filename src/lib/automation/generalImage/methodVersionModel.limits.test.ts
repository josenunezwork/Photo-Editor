import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import {
  deleteProjectMethodVersion,
  readSavedProjectMethods,
  saveProvenProjectMethod,
  startProjectMethodRun,
  stopProjectMethodRunIntake,
  tryProjectMethodOnSamples,
  projectMethodRunStart,
  consumeProjectMethodRunStart,
} from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { listProjectMethods, saveProjectRecipeMethod } from './methodLibrary';
import { METHOD_MODEL_COPY } from './methodModelCopy';
import { nameMethodSampleProof } from './methodSampleProof';
import { methodSampleSelectionView, suggestMethodSamples, type MethodSampleOption } from './methodSampleSelection';
import { sampleTestProof, sampleTestSources, sampleTestVersion } from './methodSampleTestFixtures';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from './methodTypes';
import { editMethodVersion, methodVersionView } from './methodVersionModel';

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function readyList() {
  const result = await listProjectMethods('project');
  if (result.status !== 'ready') throw new Error(`Expected ready list, got ${result.status}`);
  return result;
}

async function saveChain(count: number) {
  const saved: GeneralImageMethodVersion[] = [];
  let version = await sampleTestVersion();
  for (let index = 0; index < count; index++) {
    const { context, proof } = await sampleTestProof(version);
    const outcome = await saveProjectRecipeMethod('project', (await readyList()).fence, context, proof, () => true);
    expect(outcome).toEqual({ status: 'saved' });
    saved.push(version);
    const next = await editMethodVersion(version, saved, { parameters: { margin: 0.105 + index * 0.005 } });
    if (!next) throw new Error('Missing successor');
    version = next;
  }
  return { saved, next: version };
}

describe('12-version limit consistency between methodVersionView and save', () => {
  // DEFECT: methodVersionModel.ts:69-77 treats omitted `options.protectedContentDigests` as `[]`
  // (0 protected -> `canSave: true`), while methodLibrary.ts:744 fails closed and returns `{ status: 'quota' }`
  // when `protectedContentDigests` is undefined.
  it.fails('methodVersionView matches saveProjectRecipeMethod when protectedContentDigests is omitted at 12 versions', async () => {
    const { saved, next } = await saveChain(GENERAL_IMAGE_METHOD_LIMITS.projectVersions);
    const { context, proof } = await sampleTestProof(next);

    const view = await methodVersionView(context, proof, saved);
    const saveResult = await saveProjectRecipeMethod('project', (await readyList()).fence, context, proof, () => true);

    expect(saveResult).toEqual({ status: 'quota' });
    expect(view.canSave).toBe(false);
    expect(view.message).toBe(METHOD_MODEL_COPY.versionLimit);
  });

  // DEFECT: projectMethodFlow.ts:302-316 passes all historical digests from readReferencedProjectMethodDigests
  // directly into saveProjectRecipeMethod without filtering to the 12 currently stored versions.
  // Once >64 historical version digests exist in the jobs ledger, methodLibrary.ts:132,147-151
  // (MAX_PROTECTED_CONTENT_DIGESTS = 64) rejects the array as invalid, causing saveProvenProjectMethod
  // to fail with 'stale' even though 11 of the 12 stored versions are completely unused.
  it.fails('saveProvenProjectMethod saves version 13 when >64 historical versions exist in jobs but stored versions are unused', async () => {
    const { saved, next } = await saveChain(GENERAL_IMAGE_METHOD_LIMITS.projectVersions);
    const { context, proof } = await sampleTestProof(next);

    // 65 historical jobs referencing older, already-pruned version digests (none matching the 12 stored versions).
    const historicalJobs: AutomationJobRecord[] = Array.from({ length: 65 }, (_, index) => {
      const hex = index.toString(16).padStart(64, 'a');
      return {
        id: `hist-job-${index}`,
        status: 'succeeded',
        createdAt: index + 1,
        updatedAt: index + 1,
        plan: {
          kind: PROJECT_METHOD_JOB_KIND,
          recipeId: saved[0]!.methodId,
          recipeVersion: String(index + 1),
          target: { kind: 'project', projectId: 'project' },
          projectMethod: {
            projectCreatedAt: 1,
            versionJson: JSON.stringify({ contentDigest: hex }),
            targets: [],
          },
        },
      } as unknown as AutomationJobRecord;
    });

    const jobsDatabase = {
      list: async () => ({ jobs: historicalJobs, corruptCount: 0 }),
      listItems: async (jobId: string) => ({
        items: [{
          jobId,
          ordinal: 0,
          documentRefId: 'photo-0',
          status: 'succeeded',
          methodResult: { candidateId: `${jobId}:0`, payloadDigest: 'b'.repeat(64), storageBytes: 100, executionJson: '{}' },
        } as unknown as AutomationJobItem],
        corruptCount: 0,
      }),
    };

    const outcome = await saveProvenProjectMethod('project', context, proof, { jobsDatabase });
    expect(outcome).toBe('saved');
  });

  it('allows saving version 13 after deleting an older version when all 12 were protected', async () => {
    const { saved, next } = await saveChain(GENERAL_IMAGE_METHOD_LIMITS.projectVersions);
    const { context, proof } = await sampleTestProof(next);
    const allDigests = saved.map(v => v.contentDigest);

    expect(await saveProvenProjectMethod('project', context, proof, { protectedContentDigests: allDigests })).toBe('quota');
    expect(await deleteProjectMethodVersion('project', saved[0]!)).toBe(true);
    expect(await saveProvenProjectMethod('project', context, proof, { protectedContentDigests: allDigests.slice(1) })).toBe('saved');

    const stored = await readSavedProjectMethods('project');
    expect(stored?.methods[0]?.versions.map(v => v.version.version)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it('replaces an earlier version in place when reverting settings back to its exact digest', async () => {
    const v1 = await sampleTestVersion();
    const p1 = await sampleTestProof(v1);
    expect(await saveProvenProjectMethod('project', p1.context, p1.proof)).toBe('saved');

    const v2 = (await editMethodVersion(v1, [v1], { parameters: { margin: 0.18 } }))!;
    const p2 = await sampleTestProof(v2);
    expect(await saveProvenProjectMethod('project', p2.context, p2.proof)).toBe('saved');

    // Revert back to v1's exact margin (same contentDigest as v1, new version number 3).
    const v3 = (await editMethodVersion(v2, [v1, v2], { parameters: { margin: 0.1 } }))!;
    expect(v3.version).toBe(3);
    expect(v3.contentDigest).toBe(v1.contentDigest);
    expect(v3.parentDigest).toBe(v2.contentDigest);
    const p3 = await sampleTestProof(v3);
    expect(await saveProvenProjectMethod('project', p3.context, p3.proof)).toBe('saved');

    const stored = await readSavedProjectMethods('project');
    expect(stored?.methods[0]?.versions.map(v => v.version.version)).toEqual([2, 3]);
    expect(stored?.methods[0]?.versions.at(-1)?.version.contentDigest).toBe(v1.contentDigest);
  });
});

describe('Look names with odd characters and boundaries', () => {
  it('handles unicode, quotes, punctuation, template braces, and 80-char boundary while rejecting blank or oversized names', async () => {
    const oddNames = [
      'Café "Studio" — 100% & <raw> \\ {{margin}}',
      '日本語カタログ・テスト',
      'A'.repeat(80),
    ];

    for (const oddName of oddNames) {
      const version = await handBuiltMethodVersion({
        name: oddName,
        request: 'Consistent studio look',
        margin: 0.1,
        background: '#ffffff',
        shadow: 'keep',
        size: { width: 32, height: 32 },
      });
      expect(version.definition.name).toBe(oddName);
      const { context, proof } = await sampleTestProof(version);
      expect(await saveProvenProjectMethod('project', context, proof)).toBe('saved');
    }

    const stored = await readSavedProjectMethods('project');
    const savedNames = stored?.methods.map(m => m.name) ?? [];
    for (const oddName of oddNames) expect(savedNames).toContain(oddName);

    // Proof renaming rejects blank/whitespace-only and >80 character names cleanly.
    const base = await sampleTestVersion();
    const { context, trials } = await sampleTestProof(base);
    expect(await nameMethodSampleProof(context, trials, '   \t\n  ')).toBeNull();
    expect(await nameMethodSampleProof(context, trials, 'X'.repeat(81))).toBeNull();

    const trimmed = await nameMethodSampleProof(context, trials, '  Renamed "Look"  ');
    expect(trimmed?.context.version.definition.name).toBe('Renamed "Look"');
  });
});

describe('Sample selection boundaries and aborted sample trials', () => {
  function sampleOption(id: string, byteDigest: string, width = 32, height = 32): MethodSampleOption {
    return {
      sample: {
        id,
        sourceIdentity: id,
        revision: '1',
        originalByteDigest: byteDigest,
        pixelDigest: byteDigest,
        width,
        height,
        decoder: 'test-srgb',
        orientation: 1,
        profile: 'srgb',
        originalProfile: null,
      },
      group: 'Plain background',
      alpha: 0,
      plainBackground: 1,
      subjectConfidence: 0.9,
      tone: 0.5,
      materialRisk: null,
    };
  }

  it('enforces empty, 2, 3, 5, 6 sample boundaries and rejects duplicate byte digests', () => {
    const six = Array.from({ length: 6 }, (_, i) => sampleOption(`p-${i}`, String(i).repeat(64)));
    expect(methodSampleSelectionView([], []).canTry).toBe(false);
    expect(methodSampleSelectionView(six, ['p-0', 'p-1']).canTry).toBe(false);
    expect(methodSampleSelectionView(six, ['p-0', 'p-1', 'p-2']).canTry).toBe(true);
    expect(methodSampleSelectionView(six, ['p-0', 'p-1', 'p-2', 'p-3', 'p-4']).canTry).toBe(true);
    expect(methodSampleSelectionView(six, ['p-0', 'p-1', 'p-2', 'p-3', 'p-4', 'p-5']).canTry).toBe(false);

    // Two distinct photo ids sharing identical bytes must not satisfy the 3-distinct-sample requirement.
    const dupBytes = [
      sampleOption('p-0', '1'.repeat(64)),
      sampleOption('p-1', '1'.repeat(64)),
      sampleOption('p-2', '2'.repeat(64)),
    ];
    expect(methodSampleSelectionView(dupBytes, ['p-0', 'p-1', 'p-2']).canTry).toBe(false);
    expect(suggestMethodSamples(dupBytes, 3).selected.map(s => s.sample.id)).toEqual(['p-0', 'p-2']);
  });

  it('stops tryProjectMethodOnSamples cleanly on abort and succeeds on a second run afterward', async () => {
    const version = await sampleTestVersion();
    const sources = await sampleTestSources(3);
    const docs: LibraryDocumentRef[] = sources.map((src, i) => ({
      id: src.identity,
      title: `Photo ${i}`,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: `tile-${i}`, fidelity: 'editable' },
      width: src.width,
      height: src.height,
      layerCount: 1,
      storageBytes: src.rgba.byteLength,
      addedAt: i + 1,
      revisionAtAdd: 1,
      versions: [],
    }));
    const project: LibraryProject = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: docs };
    const readSource = async (_p: LibraryProject, refId: string) => sources.find(s => s.identity === refId)!;
    const refIds = sources.map(s => s.identity);

    const controller = new AbortController();
    const first = await tryProjectMethodOnSamples(
      project,
      version,
      {},
      refIds,
      readSource,
      (done) => { if (done === 1) controller.abort(); },
      controller.signal,
      undefined,
      null,
    );
    expect(first).toHaveLength(1);

    // Second run on the same photos completes all 3 without leftover aborted state.
    const second = await tryProjectMethodOnSamples(
      project,
      version,
      {},
      refIds,
      readSource,
      undefined,
      undefined,
      undefined,
      null,
    );
    expect(second).toHaveLength(3);
    expect(second.every(t => t.trial?.result.status === 'checks-passed')).toBe(true);
  });

  it('allows a second startProjectMethodRun after the first is cancelled mid-intake', async () => {
    let releaseRead!: () => void;
    const firstPromise = startProjectMethodRun('proj-intake', 3, async (progress, signal) => {
      progress(1);
      await new Promise<void>((resolve, reject) => {
        releaseRead = resolve;
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
      return { jobId: 'job-1', unreadable: [] };
    });

    // While reading, a concurrent second start is refused.
    expect(await startProjectMethodRun('proj-intake', 3, async () => ({ jobId: 'job-dup', unreadable: [] }))).toBeNull();

    stopProjectMethodRunIntake('proj-intake');
    const firstOutcome = await firstPromise;
    expect(firstOutcome).toEqual({ state: 'stopped' });
    releaseRead?.();

    // After stop, a second run succeeds and can be consumed cleanly.
    const secondOutcome = await startProjectMethodRun('proj-intake', 2, async (progress) => {
      progress(2);
      return { jobId: 'job-2', unreadable: [] };
    });
    expect(secondOutcome).toEqual({ state: 'submitted', jobId: 'job-2', unreadable: [] });
    const current = projectMethodRunStart('proj-intake');
    expect(current).toEqual(secondOutcome);
    if (current) consumeProjectMethodRunStart('proj-intake', current);
    expect(projectMethodRunStart('proj-intake')).toBeNull();
  });
});
