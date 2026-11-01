import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageCohortProjectTicket } from '@/lib/automation/generalImage/cohortStoreTypes';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { isCohortMethodEligible, prepareCohortInput } from './cohortPrepare';

const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'image-model', maxCostMicrosPerCall: 100, executionRevision: 'adapter-1' }, cohortCapabilities: { version: 'general-image-cohort-v1', ready: true } };
const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Tone', purpose: 'Adjust color', appliesWhen: 'A photo is present', excludes: 'No photo', guidance: 'Preserve alpha.', parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const source = { itemId: 'item-1', name: 'Photo.png', width: 1, height: 1, sourcePixelDigest: 'a'.repeat(64), sourcePng: new Blob(['source']), thumbnail: new Blob(['thumb']) };
const projectTicket = {} as GeneralImageCohortProjectTicket;
const budgets = { modelMicros: 2_000_000, imageMicros: 5_000_000, totalMicros: 7_000_000 };

describe('cohort admission preparation', () => {
  it('freezes the common visual request, per-photo values and aggregate allowance', async () => {
    const method: GeneralImageMethodVersion = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
    const prepared = await prepareCohortInput({ projectId: 'project-1', projectTicket, goal: 'Warm the photo', method, sources: [source], values: [{ strength: 0.8 }], status, visualSharing: true, imageSharing: false, budgets });
    expect(prepared?.projectTicket).toBe(projectTicket);
    expect(prepared?.manifest.items[0]?.invocation.parameters).toEqual([{ name: 'strength', value: 0.8 }]);
    expect(prepared?.manifest.visualRequirements).toEqual([{ id: 'req-1', text: 'Warm the photo' }]);
    expect(prepared?.manifest.budgets).toEqual(budgets);
    expect(prepared?.manifest.imageService).toBeNull();
    expect(prepared?.sources[0]?.sourcePng).toBe(source.sourcePng);
    expect(prepared?.manifestDigest).toMatch(/^[a-f0-9]{64}$/);
  });
  it('refuses unavailable sharing, out-of-range parameters and incompatible method inputs', async () => {
    const method: GeneralImageMethodVersion = { methodId: 'method-1', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
    const base = { projectId: 'project-1', projectTicket, goal: 'Warm the photo', method, sources: [source], values: [{ strength: 0.5 }], status, visualSharing: true, imageSharing: false, budgets };
    expect(await prepareCohortInput({ ...base, visualSharing: false })).toBeNull();
    expect(await prepareCohortInput({ ...base, values: [{ strength: 2 }] })).toBeNull();
    expect(isCohortMethodEligible({ ...method, definition: { ...definition, referenceSlots: [{ name: 'ref', required: true }] } })).toBe(false);
  });
});
