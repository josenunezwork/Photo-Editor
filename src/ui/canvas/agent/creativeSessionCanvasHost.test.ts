import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { initialCandidateFixture } from '@/lib/automation/agent/creative/creativeSessionTestFixtures';
import type { CreativeShowCandidateInputV1, CreativeWholePhotoExactEvidenceV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';
import { createCreativeSessionCanvasHostV1, type CreativeCanvasEnvironmentV1, type CreativeCanvasHostDependenciesV1 } from './creativeSessionCanvasHost';

function harness(overrides: Partial<CreativeCanvasHostDependenciesV1> = {}) {
  const document = createDocument({ id: 'doc', name: 'Fixture', width: 2, height: 2 });
  let environment: CreativeCanvasEnvironmentV1 = { document, history: {}, bridge: {}, renderer: {}, documentEpoch: 1, contextGeneration: 1 };
  let live: DisplayedTransientFrameV1 | null = null;
  let environmentAvailable = true;
  let resourcesCurrent = true;
  let preservationCurrent = true;
  let cleanupFails = false;
  let installFails = false;
  let lease = '';
  let sequence = 0;
  const resourceIds = new Set<string>();
  let onCleared: (() => void) | undefined;
  const waiters = new Map<string, (frame: DisplayedTransientFrameV1 | null) => void>();
  const ports: CreativeCanvasHostDependenciesV1 = {
    ownerToken: 'creative-fixture',
    readEnvironment: () => environmentAvailable ? environment : null,
    captureSourceResources: () => ({}),
    sourceResourcesAreCurrent: () => resourcesCurrent,
    resourceAbsent: (id) => !resourceIds.has(id),
    liveFrame: () => live,
    preservationIsCurrent: () => preservationCurrent,
    presentation: { visualLabel: 'Fixture', announceShown: 'Fixture', announceCleared: 'Fixture' },
    onRecovery: vi.fn(),
    previewTransientDocument: vi.fn<CreativeCanvasHostDependenciesV1['previewTransientDocument']>((request) => {
      if (request.kind === 'show') {
        lease = `lease-${++sequence}`;
        onCleared = () => request.onCleared?.('owner-cleared');
        return { code: 'shown', leaseToken: lease };
      }
      if (request.leaseToken !== lease) return { code: 'stale' };
      if (!cleanupFails) resourceIds.clear();
      live = null;
      onCleared?.();
      waiters.get(lease)?.(null);
      return { code: 'cleared' };
    }),
    previewTransientResources: vi.fn<CreativeCanvasHostDependenciesV1['previewTransientResources']>((request) => {
      if ('kind' in request) return { code: 'released' };
      request.resources.forEach((resource) => resourceIds.add(resource.layerId));
      return installFails ? { code: 'unavailable' } : { code: 'installed', installedLayerIds: [...resourceIds] };
    }),
    awaitDisplayedTransientFrame: (_owner, token) => new Promise((resolve) => { waiters.set(token, resolve); }),
    ...overrides,
  };
  const host = createCreativeSessionCanvasHostV1(ports);
  const head = host.captureSourceHead(document)!;
  const controller = new AbortController();
  const input: CreativeShowCandidateInputV1 = {
    head, candidateId: 'candidate-1', intentSequence: 1,
    previewDocument: { ...document, layers: [] }, affectedEffectNodeIds: [],
    resources: [{ kind: 'duplicate-raster', layerId: 'preview-1', sourceLayerId: 'source' }],
    signal: controller.signal, preservationProof: { kind: 'creative-preservation-proof-v1', token: {} },
  };
  const present = (token = lease) => {
    const frame: DisplayedTransientFrameV1 = { lease: {}, ownerToken: ports.ownerToken, leaseToken: token,
      frameSequence: sequence, documentId: document.id, sourceRevision: document.revision, transientRenderRevision: -2 - sequence };
    live = frame;
    waiters.get(token)?.(frame);
  };
  return { host, ports, head, input, controller, present, resourceIds,
    environment: () => environment,
    blockEnvironmentRead: () => { environmentAvailable = false; },
    changeEnvironment: (changes: Partial<CreativeCanvasEnvironmentV1>) => { environment = { ...environment, ...changes }; },
    loseSourceResources: () => { resourcesCurrent = false; },
    losePreservation: () => { preservationCurrent = false; },
    failCleanup: () => { cleanupFails = true; },
    failInstall: () => { installFails = true; },
    replaceDisplayed: () => { if (live) live = { ...live, lease: {} }; },
  };
}

describe('creative canvas source/frame/release proofs', () => {
  it('does not yield a candidate until actual presentation and consumes release exactly once', async () => {
    const h = harness();
    let finished = false;
    const shown = h.host.showCandidate(h.input).then((value) => { finished = true; return value; });
    await Promise.resolve();
    expect(finished).toBe(false);
    expect(h.resourceIds.has('preview-1')).toBe(true);
    h.present();
    const frame = (await shown)!;
    expect(h.host.displayedCandidateIsCurrent(frame, h.head, 'candidate-1', 1)).toBe(true);
    const release = h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)!;
    expect(release).not.toBeNull();
    expect(h.resourceIds.size).toBe(0);
    expect(h.host.consumeKeepRelease(release, h.head, 'candidate-1', 1)).toBe(true);
    expect(h.host.consumeKeepRelease(release, h.head, 'candidate-1', 1)).toBe(false);
    expect(h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)).toBeNull();
  });

  it.each(['document', 'history', 'bridge', 'renderer', 'documentEpoch', 'contextGeneration'] as const)('rejects a changed %s source identity', (key) => {
    const h = harness();
    const original = h.environment();
    const changed = key === 'document' ? { ...original.document }
      : key === 'documentEpoch' || key === 'contextGeneration' ? 2 : {};
    h.changeEnvironment({ [key]: changed });
    expect(h.host.sourceHeadIsCurrent(h.head)).toBe(false);
  });

  it('rejects forged tokens and resource drift', () => {
    const h = harness();
    expect(h.host.sourceHeadIsCurrent({ ...h.head, token: {} })).toBe(false);
    h.loseSourceResources();
    expect(h.host.sourceHeadIsCurrent(h.head)).toBe(false);
  });

  it('aborts an awaiting frame and releases owned resources', async () => {
    const h = harness();
    const shown = h.host.showCandidate(h.input);
    h.controller.abort();
    expect(await shown).toBeNull();
    expect(h.resourceIds.size).toBe(0);
  });

  it('late presentation cannot replace a newer candidate', async () => {
    const h = harness();
    const first = h.host.showCandidate(h.input);
    const secondInput = { ...h.input, candidateId: 'candidate-2', intentSequence: 2,
      resources: [{ kind: 'duplicate-raster' as const, layerId: 'preview-2', sourceLayerId: 'source' }] };
    const second = h.host.showCandidate(secondInput);
    expect(await first).toBeNull();
    h.present();
    const frame = (await second)!;
    expect(h.host.displayedCandidateIsCurrent(frame, h.head, 'candidate-2', 2)).toBe(true);
    expect(h.resourceIds.has('preview-2')).toBe(true);
  });

  it('a cleared return does not conceal leftover resources', async () => {
    const h = harness();
    const shown = h.host.showCandidate(h.input);
    h.present();
    const frame = (await shown)!;
    h.failCleanup();
    expect(h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)).toBeNull();
    expect(h.host.recoveryRequired()).toBe(true);
    expect(h.ports.onRecovery).toHaveBeenCalled();
    expect(await h.host.showCandidate(h.input)).toBeNull();
  });

  it('late retirement never mistakes a new owner of the same resource ID for a leak', async () => {
    const h = harness();
    const first = h.host.showCandidate(h.input);
    const second = h.host.showCandidate({ ...h.input, candidateId: 'candidate-2', intentSequence: 2 });
    expect(await first).toBeNull();
    h.present();
    const frame = (await second)!;
    expect(h.host.displayedCandidateIsCurrent(frame, h.head, 'candidate-2', 2)).toBe(true);
    expect(h.host.recoveryRequired()).toBe(false);
    expect(h.ports.onRecovery).not.toHaveBeenCalled();
  });

  it('failed installation still attests absence, including allocation before throwing', async () => {
    const h = harness();
    h.failInstall(); h.failCleanup();
    expect(await h.host.showCandidate(h.input)).toBeNull();
    expect(h.host.recoveryRequired()).toBe(true);
  });

  it('whole-photo audition without preservation proof cannot become Keep authority', async () => {
    const h = harness();
    const shown = h.host.showCandidate({ ...h.input, resources: [], preservationProof: null });
    h.present();
    const frame = (await shown)!;
    expect(h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)).toBeNull();
  });

  it('rechecks preservation and source after release; a failed consumption is not refunded', async () => {
    const h = harness();
    const shown = h.host.showCandidate(h.input); h.present();
    const release = h.host.releaseForKeep((await shown)!, h.head, 'candidate-1', 1)!;
    h.losePreservation();
    expect(h.host.consumeKeepRelease(release, h.head, 'candidate-1', 1)).toBe(false);
    expect(h.host.consumeKeepRelease(release, h.head, 'candidate-1', 1)).toBe(false);
  });

  it('a different actual displayed frame revokes Keep even with matching metadata', async () => {
    const h = harness();
    const shown = h.host.showCandidate(h.input); h.present();
    const frame = (await shown)!;
    h.replaceDisplayed();
    expect(h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)).toBeNull();
  });

  it('new audition invalidates an unconsumed release', async () => {
    const h = harness();
    const shown = h.host.showCandidate(h.input); h.present();
    const release = h.host.releaseForKeep((await shown)!, h.head, 'candidate-1', 1)!;
    const next = h.host.showCandidate({ ...h.input, candidateId: 'candidate-2', intentSequence: 2 });
    expect(h.host.consumeKeepRelease(release, h.head, 'candidate-1', 1)).toBe(false);
    h.host.dispose();
    expect(await next).toBeNull();
  });

  it('caller mutation cannot rename a displayed candidate or change its rendered model', async () => {
    const h = harness();
    const mutable = { ...h.input };
    const shown = h.host.showCandidate(mutable); h.present();
    const frame = (await shown)!;
    mutable.candidateId = 'never-shown'; mutable.intentSequence = 99;
    expect(h.host.releaseForKeep(frame, h.head, 'never-shown', 99)).toBeNull();
    mutable.previewDocument.name = 'Changed model';
    expect(h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)).toBeNull();
  });
});


it('requires private exact whole-photo binding before releasing a no-resource frame', async () => {
  const h = harness({ wholePhotoEvidenceIsCurrent: (request, evidence) => evidence.candidate.candidateId === request.candidateId && evidence.candidate.sequence === request.intentSequence });
  const shown = h.host.showCandidate({ ...h.input, resources: [], preservationProof: null }); h.present();
  const frame = (await shown)!;
  const candidate = initialCandidateFixture();
  const evidence: CreativeWholePhotoExactEvidenceV1 = { kind: 'whole-photo-exact', candidate: candidate.identity,
    recipeDigest: candidate.recipeDigest, source: candidate.identity.source, rendererGeneration: 1 };
  expect(h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)).toBeNull();
  expect(h.host.bindWholePhotoEvidence(frame, { ...evidence, candidate: { ...candidate.identity, candidateId: 'forged' } })).toBe(false);
  expect(h.host.bindWholePhotoEvidence(frame, evidence)).toBe(true);
  const release = h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)!;
  expect(release).not.toBeNull();
  expect(h.host.consumeKeepRelease(release, h.head, 'candidate-1', 1)).toBe(true);
});

it('attests cleanup during a source transition without reauthorizing that source', async () => {
  const h = harness({ runtimeIsCurrent: () => true });
  const shown = h.host.showCandidate(h.input); h.present(); await shown;
  h.blockEnvironmentRead();
  expect(h.host.sourceHeadIsCurrent(h.head)).toBe(false);
  expect(h.host.clear()).toBe(true);
  expect(h.resourceIds.size).toBe(0);
  expect(h.host.recoveryRequired()).toBe(false);
});

it('requires the bound composition proof at display, release, and final consumption', async () => {
  const proof = { kind: 'creative-two-region-composition-v1' as const, token: {} };
  let current = true;
  const h = harness({ compositionIsCurrent: (_request, handle) => current && handle === proof });
  const shown = h.host.showCandidate({ ...h.input, preservationProof: null }); h.present();
  const frame = (await shown)!;
  expect(h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)).toBeNull();
  expect(h.host.bindCompositionProof(frame, { ...proof, token: {} })).toBe(false);
  expect(h.host.bindCompositionProof(frame, proof)).toBe(true);
  const release = h.host.releaseForKeep(frame, h.head, 'candidate-1', 1)!;
  expect(release).not.toBeNull();
  current = false;
  expect(h.host.consumeKeepRelease(release, h.head, 'candidate-1', 1)).toBe(false);
  expect(h.resourceIds.size).toBe(0);
});
