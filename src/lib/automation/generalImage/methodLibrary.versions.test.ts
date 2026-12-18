import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { listProjectMethods, saveProjectRecipeMethod } from './methodLibrary';
import { sampleTestProof, sampleTestVersion } from './methodSampleTestFixtures';
import { editMethodVersion } from './methodVersionModel';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from './methodTypes';

// How many saved versions one look keeps, and when saving drops one by itself.

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function ready() { const result = await listProjectMethods('project'); if (result.status !== 'ready') throw new Error(JSON.stringify(result)); return result; }
const rows = () => runImageMethodTransaction('project', 'readonly', (_incarnation, values) => values);
const rowBytes = async () => (await rows()).map(row => JSON.stringify(row)).sort();
const savedNumbers = async () => (await ready()).methods.map(v => v.version).sort((a, b) => a - b);
// A stored sample preview at the size the thumbnail pipeline usually lands near (about 15 KB).
const PREVIEW = `data:image/webp;base64,${'A'.repeat(20_000)}`;

/** Saves `count` successive versions of one look, then returns them and the unsaved next version. */
async function saveChain(count: number, preview?: string) {
  const saved: GeneralImageMethodVersion[] = [];
  let version = await sampleTestVersion();
  for (let index = 0; index < count; index++) {
    const { context, proof } = await sampleTestProof(version);
    expect(await saveProjectRecipeMethod('project', (await ready()).fence, context, proof, () => true,
      preview ? { samplePreviewDataUrl: preview } : undefined)).toEqual({ status: 'saved' });
    saved.push(version);
    const next = await editMethodVersion(version, saved, { parameters: { margin: 0.105 + index * 0.005 } });
    if (!next) throw new Error('Missing successor');
    version = next;
  }
  return { saved, next: version };
}

async function saveNext(version: GeneralImageMethodVersion, protectedContentDigests?: readonly string[]) {
  const { context, proof } = await sampleTestProof(version);
  return saveProjectRecipeMethod('project', (await ready()).fence, context, proof, () => true,
    protectedContentDigests ? { protectedContentDigests } : undefined);
}

it('keeps twelve saved versions of one look', async () => {
  expect(GENERAL_IMAGE_METHOD_LIMITS.projectVersions).toBe(12);
  const { saved } = await saveChain(12, PREVIEW);
  expect(saved.map(v => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(await savedNumbers()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  // Measured, not a budget: what a twelve-version look with sample previews costs to read.
  const sizes = (await rows()).filter(row => (row as { version?: unknown }).version).map(row => new TextEncoder().encode(JSON.stringify(row)).byteLength);
  expect(sizes).toHaveLength(12);
  console.info(`[look-versions] row bytes min ${Math.min(...sizes)} max ${Math.max(...sizes)} total ${sizes.reduce((a, b) => a + b, 0)}`);
});

it('reads a project holding twenty looks of twelve versions, and treats one row more as damaged', async () => {
  const { saved } = await saveChain(12);
  const looks = GENERAL_IMAGE_METHOD_LIMITS.projectMethods;
  const copyRows = async (methodIds: readonly string[], perLook = 12) => {
    type StoredRow = { version: GeneralImageMethodVersion; evidence: { basis: string; requirementCount: number; sampleProof: { methodId: string } }; evidenceDigest: string };
    const originals = (await rows()).filter((row): row is StoredRow =>
      !!row && typeof row === 'object' && 'version' in row && (row as StoredRow).version.methodId === 'studio');
    const copies: unknown[] = [];
    for (const methodId of methodIds) for (const original of originals.slice(0, perLook)) {
      const row = structuredClone(original);
      row.version = { ...row.version, methodId };
      row.evidence.sampleProof.methodId = methodId;
      // The library's sample-proof evidence digest (evidence-v5) binds the look id, so a copy needs its own.
      row.evidenceDigest = await sha256Text(canonicalStableJson([methodId, row.version.contentDigest, row.evidence.basis, row.evidence.requirementCount,
        row.evidence.sampleProof], { maxDepth: 12, maxNodes: 5000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 }), { domain: 'general-image-method-evidence-v5' });
      copies.push({ ...row, id: JSON.stringify(['image-method', 'project', methodId, row.version.contentDigest]) });
    }
    await runImageMethodTransaction('project', 'readwrite', (_incarnation, _values, store) => { for (const copy of copies) store.put(copy); });
  };
  await copyRows(Array.from({ length: looks - 1 }, (_, index) => `look-${index + 1}`));
  const full = await ready();
  expect(full.methods).toHaveLength(looks * 12);
  expect(new Set(full.methods.map(v => v.methodId)).size).toBe(looks);
  expect(saved).toHaveLength(12);
  // One version more than 20 x 12 is past what any saving path can write.
  await copyRows(['look-extra'], 1);
  expect((await rows()).filter(row => !!row && typeof row === 'object' && 'version' in row)).toHaveLength(looks * 12 + 1);
  expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
});

it('drops the oldest version on the thirteenth save when the caller says versions 2 to 12 are in use', async () => {
  const { saved, next } = await saveChain(12);
  expect(await saveNext(next, saved.slice(1).map(v => v.contentDigest))).toEqual({ status: 'saved' });
  expect(await savedNumbers()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
});

it('refuses the thirteenth save and drops nothing when every version is in use', async () => {
  const { saved, next } = await saveChain(12);
  const before = await rowBytes();
  expect(await saveNext(next, saved.map(v => v.contentDigest))).toEqual({ status: 'quota' });
  expect(await rowBytes()).toEqual(before);
  expect(await savedNumbers()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

it('refuses the thirteenth save and drops nothing when the caller did not say which versions are in use', async () => {
  const { next } = await saveChain(12);
  const before = await rowBytes();
  expect(await saveNext(next)).toEqual({ status: 'quota' });
  expect(await rowBytes()).toEqual(before);
  expect(await savedNumbers()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

it('never drops the version a new one was made from, even when the caller does not list it', async () => {
  const { saved } = await saveChain(12);
  // Version 13 is made from version 1, the oldest; an empty list says nothing else is in use.
  const fromFirst = await editMethodVersion(saved[0]!, saved, { parameters: { margin: 0.19 } });
  if (!fromFirst) throw new Error('Missing successor');
  expect(fromFirst).toMatchObject({ version: 13, parentDigest: saved[0]!.contentDigest });
  expect(await saveNext(fromFirst, [])).toEqual({ status: 'saved' });
  expect(await savedNumbers()).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
});
