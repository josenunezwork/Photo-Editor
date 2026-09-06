import { describe, expect, it, vi } from 'vitest';
import type { CreativeWorkspaceSessionContextV1 } from '@/automationRuntime/creativeSessionCoordinator';
import { initialCandidateFixture, regionFixture, sourceFixture } from '@/lib/automation/agent/creative/creativeSessionTestFixtures';
import type { CreativePlanningImagePartV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { prepareCreativePlannerCritiqueV1, prepareCreativePlannerDirectionsV1 } from './creativePlannerRequestFactory';

async function fixture(regional = false) {
  const source = sourceFixture(), candidate = initialCandidateFixture();
  let context: CreativeWorkspaceSessionContextV1 = { source, assignmentId: 'assignment-1', sourceDigest: 'source-digest', sessionId: 'session-1', intentRevision: 1, sequence: 1,
    candidate: regional ? candidate : null, reference: regional ? candidate : null, retainedCandidates: [], treatment: null, lightBalance: null, lastSettlement: null,
    correctionContext: regional ? { source, parent: candidate, ownership: candidate.ownership, region: regionFixture() } : null };
  const bytes = encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array([200, 100, 20, 255, 80, 150, 220, 255]) });
  const digest = await sha256Bytes(bytes);
  const captureImage = vi.fn(async (role: CreativePlanningImagePartV1['role']) => ({ blob: new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
    part: { partId: role, role, candidateId: role === 'current' ? null : candidate.identity.candidateId, digest, width: 2, height: 1 } }));
  const input = { controller: { getContext: () => context, captureImage }, provider: 'openai' as const,
    runId: 'run-1', providerGrant: {}, isCurrent: () => true, requestId: 'request-1', goal: 'Warm, with natural shadows',
    allowedTemplates: ['temperature-v1', 'exposure-v1'] as const, correctionScope: 'region' as const };
  return { input, captureImage, bytes, changeDisplay: (comparing: boolean, displayedCandidateAvailable: boolean) => { context = { ...context, comparing, displayedCandidateAvailable }; }, changeSource: () => { context = { ...context, source: { ...source, revision: source.revision + 1 } }; } };
}
const signal = () => new AbortController().signal;

describe('local creative request and exact PNG assembly', () => {
  it('captures only current for initial directions and hashes the exact bytes and request', async () => {
    const f = await fixture(); const result = await prepareCreativePlannerDirectionsV1(f.input, signal());
    expect(result?.request).toMatchObject({ mode: 'initial', scope: 'whole-photo', parentCandidateId: null, maxCandidates: 3 });
    expect(f.captureImage.mock.calls).toEqual([['current']]);
    expect(result?.captures[0]?.dataUrl).toBe('data:image/png;base64,' + Buffer.from(f.bytes).toString('base64'));
    expect(result?.request.admissionDigest).toMatch(/^[a-f0-9]{64}$/);
    const changed = await prepareCreativePlannerDirectionsV1({ ...f.input, goal: 'Cool shadows' }, signal());
    expect(changed?.request.admissionDigest).not.toBe(result?.request.admissionDigest);
  });
  it('adds no reference pixels to correction unless explicitly requested', async () => {
    const f = await fixture(true);
    const one = await prepareCreativePlannerDirectionsV1(f.input, signal());
    expect(one?.request.images.map(part => part.role)).toEqual(['candidate']);
    const two = await prepareCreativePlannerDirectionsV1({ ...f.input, includeReference: true }, signal());
    expect(two?.request.images.map(part => part.role)).toEqual(['candidate', 'reference']);
    const missingScope = await prepareCreativePlannerDirectionsV1({ ...f.input, correctionScope: undefined }, signal());
    expect(missingScope).toBeNull();
  });
  it('constructs only the separately requested before/after critique', async () => {
    const f = await fixture(true);
    const result = await prepareCreativePlannerCritiqueV1({ ...f.input, clauses: [{ clauseId: 'natural', text: 'Keep shadows natural' }] }, signal());
    expect(result?.request.version).toBe('creative-critique-request-v1');
    expect(f.captureImage.mock.calls).toEqual([['reference'], ['candidate']]);
    expect(result?.request).not.toHaveProperty('goal');
  });
  it('refuses source drift during capture and invalidates a prepared input after drift', async () => {
    const f = await fixture(); const capture = f.captureImage.getMockImplementation()!;
    f.captureImage.mockImplementation(async role => { const image = await capture(role); f.changeSource(); return image; });
    expect(await prepareCreativePlannerDirectionsV1(f.input, signal())).toBeNull();
    const fresh = await fixture(); const result = await prepareCreativePlannerDirectionsV1(fresh.input, signal());
    expect(result?.isCurrent()).toBe(true); fresh.changeSource(); expect(result?.isCurrent()).toBe(false);
  });
  it('withdraws exact admission when Compare or another canvas audition replaces its shown frame', async () => {
    const f = await fixture();
    const review = await prepareCreativePlannerDirectionsV1(f.input, signal());
    expect(review?.isCurrent()).toBe(true);
    f.changeDisplay(true, false); expect(review?.isCurrent()).toBe(false);
    expect(await prepareCreativePlannerDirectionsV1(f.input, signal())).toBeNull();
    expect(f.captureImage).toHaveBeenCalledTimes(1);
    f.changeDisplay(false, true);
    const restored = await prepareCreativePlannerDirectionsV1(f.input, signal());
    f.changeDisplay(false, false); expect(restored?.isCurrent()).toBe(false);
    expect(await prepareCreativePlannerDirectionsV1(f.input, signal())).toBeNull();
    expect(f.captureImage).toHaveBeenCalledTimes(2);
  });
  it('refuses wrong digest, unsupported image roles, cancellation, and bad canonical clauses', async () => {
    const f = await fixture(); const capture = f.captureImage.getMockImplementation()!;
    f.captureImage.mockImplementation(async role => { const image = await capture(role); return { ...image, part: { ...image.part, digest: 'wrong' } }; });
    expect(await prepareCreativePlannerDirectionsV1(f.input, signal())).toBeNull();
    f.captureImage.mockImplementation(async role => { const image = await capture(role); return { ...image, part: { ...image.part, candidateId: 'unexpected' } }; });
    expect(await prepareCreativePlannerDirectionsV1(f.input, signal())).toBeNull();
    const aborted = new AbortController(); aborted.abort();
    expect(await prepareCreativePlannerDirectionsV1(f.input, aborted.signal)).toBeNull();
    const region = await fixture(true);
    expect(await prepareCreativePlannerCritiqueV1({ ...region.input, clauses: [] }, signal())).toBeNull();
  });
});
