import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { isIssuedGeneralImageMethodQualification } from './methodQualification';
import { isIssuedGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import { listProjectMethods, saveProjectMethod } from './methodLibrary';
import type { GeneralImageMethodEvidence, GeneralImageMethodVersion } from './methodTypes';

const budget = { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 };
async function row(version: GeneralImageMethodVersion, evidence: GeneralImageMethodEvidence) {
  return { id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence,
    evidenceDigest: await sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null, evidence.serviceContextDigest ?? null, evidence.qualification ?? null, evidence.preparation], budget), { domain: 'general-image-method-evidence-v4' }) };
}
async function put(value: unknown) { await runImageMethodTransaction('project', 'readwrite', (_incarnation, _rows, store) => store.put(value)); }
async function raw() { return runImageMethodTransaction('project', 'readonly', (_incarnation, rows) => JSON.stringify(rows.filter(value => typeof value === 'object' && value !== null && 'version' in value))); }
beforeEach(async () => { vi.stubGlobal('indexedDB', new IDBFactory()); await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] }); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('V5 inert method history', () => {
  it('reads the worst legal complete support set without rewriting bytes or issuing execution proof', async () => {
    const fixture = await createGeneralImageSupportSetFixture([2, 2, 2]);
    expect(fixture.summary.logicalOperations).toBe(8); expect(fixture.summary.logicalRegions).toBe(11);
    await put(await row(fixture.version, fixture.evidence)); const before = await raw();
    const listed = await listProjectMethods('project');
    if (listed.status !== 'ready') throw new Error('Valid V5 history should be readable.');
    expect(listed.methods).toEqual([]); expect(listed.selectedEvidence).toEqual([]); expect(listed.selectedLearning).toEqual([]);
    expect(listed.readOnlyHistory).toEqual([{ version: fixture.version, evidence: fixture.evidence, reason: 'requires-support-set-support' }]);
    expect(isIssuedGeneralImageMethodQualification(listed.readOnlyHistory![0]!.evidence.qualification)).toBe(false);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(listed.readOnlyHistory![0]!.evidence.preparation)).toBe(false);
    expect(await saveProjectMethod('project', listed.fence, fixture.version, () => true, fixture.evidence)).toEqual({ status: 'invalid' });
    expect(await raw()).toBe(before);
  });
  it('refuses a substituted group query even with a fresh enclosing evidence hash', async () => {
    const fixture = await createGeneralImageSupportSetFixture();
    const preparation = { ...fixture.summary, groups: fixture.summary.groups.map((group, index) => index === 0 ? { ...group, query: 'another object' } : group) };
    await put(await row(fixture.version, { ...fixture.evidence, preparation }));
    expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
  });
  it('refuses over-bound census, extra fields and oversized queries rather than increasing limits', async () => {
    for (const change of [
      { groups: [] },
      { extraProof: 'unrecognized' },
      { groups: (await createGeneralImageSupportSetFixture()).summary.groups.map(group => ({ ...group, query: 'x'.repeat(121) })) },
    ]) {
      const fixture = await createGeneralImageSupportSetFixture();
      const preparation = { ...fixture.summary, ...change };
      await put(await row(fixture.version, { ...fixture.evidence, preparation }));
      expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
    }
  });
});
