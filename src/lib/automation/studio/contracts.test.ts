import { describe, expect, it } from 'vitest';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import {
  CREATIVE_STUDIO_V1,
  canonicalCreativeStudioArtifactV1,
  digestCreativeStudioArtifactV1,
  parseCreativeStudioBriefV1,
  parseCreativeStudioSessionV1,
  parseDesignCandidateSpecV1,
  parseReferenceBoardV1,
  transitionCreativeStudioSessionV1,
} from './contracts';
import { completeStudioPublicationSessionV1, consumeStudioPublicationActivationV1, createStudioMonotonicClockV1, createStudioPublicationActivationV1, mintStudioReviewedSelectionV1, parseStudioPublicationActivationV1, verifyStudioPublicationActivationV1 } from './publicationActivation';
import { issueStudioCanvasExecutorV1 } from '@/ui/canvas/studioCandidateMaterializer';

const digest = (letter: string) => letter.repeat(64);
const source = { sourceDigest: digest('a'), sourceRevision: 4 } as const;
const brief = {
  version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Launch a local spring campaign', audience: 'People who enjoy printed photography', deliverable: 'Digital campaign poster',
  hierarchy: ['Headline', 'Image', 'Call to action'], requiredCopy: ['Open Studio'], constraints: ['Use high contrast'], acceptanceCriteria: ['Readable at phone size'],
} as const;
const candidate = {
  version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: digest('b'), brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: digest('d'), canvasWidth: 1200, canvasHeight: 1500,
  elements: [{ role: 'headline', x: 60, y: 72, width: 900, height: 180, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial' }],
} as const;
let clockValue = 1_000;
const clock = createStudioMonotonicClockV1(() => clockValue);

async function sourceFiles(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => entry.isDirectory()
    ? sourceFiles(join(directory, entry.name))
    : entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [join(directory, entry.name)] : []));
  return nested.flat();
}

describe('Creative Studio V1 contracts', () => {
  it('keeps Canvas executor issuance behind the Canvas materializer import boundary', async () => {
    const root = join(process.cwd(), 'src');
    const references = await Promise.all((await sourceFiles(root)).filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx')).map(async (file) => ({ file, text: await readFile(file, 'utf8') })));
    const issuerReferences = references.filter(({ text }) => text.includes('issueStudioCanvasExecutorV1'));
    expect(issuerReferences.map(({ file }) => file.slice(root.length + 1)).sort()).toEqual([
      'lib/automation/studio/canvasExecutor.ts',
      'ui/canvas/studioCandidateMaterializer.ts',
    ]);
  });

  it('strictly parses detached data-only artifacts and canonicalizes key order', async () => {
    const parsed = parseCreativeStudioBriefV1(brief);
    expect(parsed).toEqual(brief); expect(Object.isFrozen(parsed)).toBe(true);
    expect(parseCreativeStudioBriefV1({ ...brief, path: '/private/image.png' })).toBeNull();
    expect(parseCreativeStudioBriefV1({ ...brief, objective: 'x\u0000y' })).toBeNull();
    expect(canonicalCreativeStudioArtifactV1({ ...brief, audience: brief.audience })).toBe(canonicalCreativeStudioArtifactV1(brief));
    await expect(digestCreativeStudioArtifactV1(brief)).resolves.toMatch(/^[a-f0-9]{64}$/u);
  });

  it('keeps every max-sized parsed artifact within the canonical digest budget', async () => {
    const item = '😀'.repeat(128);
    const maximum = { ...brief, objective: '😀'.repeat(256), audience: item, deliverable: item, hierarchy: Array.from({ length: 8 }, () => item), requiredCopy: Array.from({ length: 8 }, () => item), constraints: Array.from({ length: 8 }, () => item), acceptanceCriteria: Array.from({ length: 8 }, () => item) };
    expect(parseCreativeStudioBriefV1(maximum)).not.toBeNull();
    await expect(digestCreativeStudioArtifactV1(maximum)).resolves.toMatch(/^[a-f0-9]{64}$/u);
  });

  it('rejects aliases, handles, unknown properties, invalid colors, and out-of-range geometry', () => {
    const shared = ['Headline'];
    const detached = parseCreativeStudioBriefV1({ ...brief, hierarchy: shared, requiredCopy: shared });
    expect(detached?.hierarchy).not.toBe(shared);
    expect(detached?.requiredCopy).not.toBe(shared);
    expect(parseReferenceBoardV1({ version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: [{ digest: digest('e'), role: 'mood', summary: 'soft light', width: 400, height: 400, localId: 'layer-1' }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], x: 100_001 }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], parameter: 'run-command' }] })).toBeNull();
    expect(parseDesignCandidateSpecV1({ ...candidate, elements: [{ ...candidate.elements[0], textSource: 'https://example.invalid' }] })).toBeNull();
  });

  it('only permits forward session transitions and enforces selected/published invariants', () => {
    const session = parseCreativeStudioSessionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'briefing', briefDigest: digest('b'), source, generation: 7, candidateDigests: [], selectedCandidateDigest: null, publishedReceiptDigest: null });
    expect(session).not.toBeNull();
    const directions = transitionCreativeStudioSessionV1(session!, 'directions', {});
    expect(directions?.phase).toBe('directions');
    expect(transitionCreativeStudioSessionV1(session!, 'published', {})).toBeNull();
    expect(parseCreativeStudioSessionV1({ ...session!, phase: 'selected' })).toBeNull();
    expect(parseCreativeStudioSessionV1({ ...session!, phase: 'directions', selectedCandidateDigest: digest('d') })).toBeNull();
    const selected = parseCreativeStudioSessionV1({ ...session!, phase: 'selected', candidateDigests: [digest('d')], selectedCandidateDigest: digest('d') });
    expect(transitionCreativeStudioSessionV1(selected!, 'published', { publishedReceiptDigest: digest('e') })).toBeNull();
  });

  it('refuses cyclic task graphs before orchestration can interpret them', () => {
    expect(() => canonicalCreativeStudioArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: [
      { task: 'draft-direction', status: 'pending', subjectDigest: digest('1'), dependsOn: [digest('2')] },
      { task: 'render-candidate', status: 'pending', subjectDigest: digest('2'), dependsOn: [digest('1')] },
    ] })).toThrow('Invalid Creative Studio V1 artifact.');
  });

  async function reviewedFixture(run: () => unknown = () => undefined) {
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate);
    const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, source, previewDigest: digest('f'), previewWidth: 1000, previewHeight: 1000, previewByteLength: 200_000 } as const;
    const session = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'review', briefDigest: digest('b'), source, generation: 7, candidateDigests: [candidateDigest], selectedCandidateDigest: null, publishedReceiptDigest: null } as const;
    const decision = { version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest, rationale: 'Human selected this direction', accepted: true } as const;
    const sourceObject = {}; const sourceHistoryObject = {}; const runtime = { sourceObject, source, generation: 7, sourceHistoryObject, readCurrentSource: () => ({ sourceObject, source, generation: 7, sourceHistoryObject }) } as const;
    const executor = issueStudioCanvasExecutorV1({ runtime, candidateDigest, previewDigest: artifact.previewDigest, run });
    const selection = await mintStudioReviewedSelectionV1({ runtime, session, decision, candidate, artifact, executor });
    return { artifact, session, decision, selection, runtime, executor };
  }

  it('requires an in-memory reviewed selection and rejects non-state publication results', async () => {
    const { selection } = await reviewedFixture();
    expect(selection).not.toBeNull();
    clockValue = 1_000; const created = await createStudioPublicationActivationV1({ reviewedSelection: selection!, clock, lifetimeMs: 60_000 });
    expect(created).not.toBeNull();
    expect(await verifyStudioPublicationActivationV1(created!.activation)).toEqual(created!.activation);
    expect(parseStudioPublicationActivationV1({ ...created!.activation, localHandle: {} })).toBeNull();
    const outcome = await consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation });
    expect(outcome.code).toBe('publish-failed');
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation })).resolves.toEqual({ code: 'activation-used' });
  });

  it('fails closed for stale source, expiry, tampering, or candidate/preview drift', async () => {
    const { selection } = await reviewedFixture();
    clockValue = 1_000; const created = await createStudioPublicationActivationV1({ reviewedSelection: selection!, clock, lifetimeMs: 1 });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: { ...created!.activation, previewDigest: digest('0') } })).resolves.toEqual({ code: 'activation-invalid' });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation })).resolves.toEqual({ code: 'activation-used' });
    expect(await createStudioPublicationActivationV1({ reviewedSelection: selection!, clock, lifetimeMs: 1 })).toBeNull();
    const expiryFixture = await reviewedFixture(); const expired = await createStudioPublicationActivationV1({ reviewedSelection: expiryFixture.selection!, clock, lifetimeMs: 1 }); clockValue = 1_001;
    await expect(consumeStudioPublicationActivationV1({ token: expired!.token, activation: expired!.activation })).resolves.toEqual({ code: 'activation-expired' });
  });

  it('rejects forged reviewed selections, stale runtime bindings, and arbitrary publish success', async () => {
    expect(await createStudioPublicationActivationV1({ reviewedSelection: {} as never, clock, lifetimeMs: 1 })).toBeNull();
    const { artifact, session, decision } = await reviewedFixture();
    const original = {}; const history = {}; let live = { sourceObject: original, source, generation: 7, sourceHistoryObject: history };
    const staleRuntime = { sourceObject: original, source, generation: 7, sourceHistoryObject: history, readCurrentSource: () => live };
    const executor = issueStudioCanvasExecutorV1({ runtime: staleRuntime, candidateDigest: artifact.candidateDigest, previewDigest: artifact.previewDigest, run: () => undefined });
    const selection = await mintStudioReviewedSelectionV1({ runtime: staleRuntime, session, decision, candidate, artifact, executor });
    live = { sourceObject: {}, source, generation: 8, sourceHistoryObject: history };
    expect(await createStudioPublicationActivationV1({ reviewedSelection: selection!, clock, lifetimeMs: 1 })).toBeNull();
    const fresh = await reviewedFixture(); clockValue = 2_000; const created = await createStudioPublicationActivationV1({ reviewedSelection: fresh.selection!, clock, lifetimeMs: 60_000 });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation })).resolves.toEqual({ code: 'publish-failed' });
  });

  it('permits one human preview choice only and rejects a different preview or source mutation during digest', async () => {
    const fixture = await reviewedFixture();
    expect(await mintStudioReviewedSelectionV1({ runtime: fixture.runtime, session: fixture.session, decision: fixture.decision, candidate, artifact: { ...fixture.artifact, previewDigest: digest('0') }, executor: fixture.executor })).toBeNull();
    const sourceObject = {}; const sourceHistoryObject = {}; let live = { sourceObject, source, generation: 7, sourceHistoryObject };
    const runtime = { sourceObject, source, generation: 7, sourceHistoryObject, readCurrentSource: () => live };
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate); const artifact = { ...fixture.artifact, candidateDigest };
    const executor = issueStudioCanvasExecutorV1({ runtime, candidateDigest, previewDigest: artifact.previewDigest, run: () => undefined });
    const selection = mintStudioReviewedSelectionV1({ runtime, session: fixture.session, decision: fixture.decision, candidate, artifact, executor });
    live = { sourceObject: {}, source, generation: 8, sourceHistoryObject };
    await expect(selection).resolves.toBeNull();
  });

  it('burns an activation before an executor replay can reenter', async () => {
    const fixture = await reviewedFixture(() => undefined); clockValue = 3_000;
    const created = await createStudioPublicationActivationV1({ reviewedSelection: fixture.selection!, clock, lifetimeMs: 60_000 });
    const first = consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation });
    await expect(consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation })).resolves.toEqual({ code: 'activation-used' });
    await expect(first).resolves.toEqual({ code: 'publish-failed' });
  });

  it('publishes only through a claimed reservation, exact registered materializer, and one-use completion', async () => {
    const sourceDocument = { ...createBlankDocument(3, 3), revision: 4 }; const sourceHistory = createHistoryState();
    const sourceTab = { id: 'source', title: 'Source', kind: 'document' as const, dirty: true, memoryBytes: 0, session: { document: sourceDocument, dirty: true, savedProjectName: null, history: sourceHistory } };
    useEditorStore.setState({ document: sourceDocument, dirty: true, savedProjectName: null, history: sourceHistory } as never);
    useDocumentTabsStore.setState({ tabs: [sourceTab] as never, activeTabId: 'source', busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() } as never);
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate); const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, source, previewDigest: digest('f'), previewWidth: 1000, previewHeight: 1000, previewByteLength: 200_000 } as const;
    const session = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'review', briefDigest: digest('b'), source, generation: 7, candidateDigests: [candidateDigest], selectedCandidateDigest: null, publishedReceiptDigest: null } as const;
    const decision = { version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest, rationale: 'Human selected this direction', accepted: true } as const;
    const runtime = { sourceObject: sourceDocument, source, generation: 7, sourceHistoryObject: sourceHistory, readCurrentSource: () => ({ sourceObject: sourceDocument, source, generation: 7, sourceHistoryObject: sourceHistory }) } as const;
    const executor = issueStudioCanvasExecutorV1({ runtime, candidateDigest, previewDigest: artifact.previewDigest, run: () => {
      const document = createBlankDocument(candidate.canvasWidth, candidate.canvasHeight); const history = createHistoryState(); const nextTab = { id: 'new', title: 'New', kind: 'document' as const, dirty: true, memoryBytes: 0, session: { document, dirty: true, savedProjectName: null, history } };
      useEditorStore.setState({ document, dirty: true, savedProjectName: null, history } as never);
      useDocumentTabsStore.setState({ tabs: [sourceTab, nextTab] as never, activeTabId: 'new' } as never);
    } });
    const selection = await mintStudioReviewedSelectionV1({ runtime, session, decision, candidate, artifact, executor }); clockValue = 10_000;
    const created = await createStudioPublicationActivationV1({ reviewedSelection: selection!, clock, lifetimeMs: 60_000 });
    const outcome = await consumeStudioPublicationActivationV1({ token: created!.token, activation: created!.activation });
    expect(outcome.code).toBe('published');
    if (outcome.code === 'published') {
      const selected = parseCreativeStudioSessionV1({ ...session, phase: 'selected', selectedCandidateDigest: candidateDigest });
      expect(completeStudioPublicationSessionV1(selected!, outcome.witness)).toMatchObject({ phase: 'published', selectedCandidateDigest: candidateDigest });
      expect(completeStudioPublicationSessionV1(selected!, outcome.witness)).toBeNull();
    }
  });

  it('rejects thenable and scheduled executor paths without minting a publication witness', async () => {
    const sourceDocument = { ...createBlankDocument(3, 3), revision: 4 }; const sourceHistory = createHistoryState();
    const sourceTab = { id: 'source-expiry', title: 'Source', kind: 'document' as const, dirty: true, memoryBytes: 0, session: { document: sourceDocument, dirty: true, savedProjectName: null, history: sourceHistory } };
    useEditorStore.setState({ document: sourceDocument, dirty: true, savedProjectName: null, history: sourceHistory } as never); useDocumentTabsStore.setState({ tabs: [sourceTab] as never, activeTabId: sourceTab.id, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() } as never);
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate); const artifact = { version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, source, previewDigest: digest('f'), previewWidth: 10, previewHeight: 10, previewByteLength: 1 } as const; const session = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'review', briefDigest: digest('b'), source, generation: 7, candidateDigests: [candidateDigest], selectedCandidateDigest: null, publishedReceiptDigest: null } as const; const decision = { version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest, rationale: 'Human selected this direction', accepted: true } as const;
    const runtime = { sourceObject: sourceDocument, source, generation: 7, sourceHistoryObject: sourceHistory, readCurrentSource: () => ({ sourceObject: sourceDocument, source, generation: 7, sourceHistoryObject: sourceHistory }) } as const;
    const thenableExecutor = issueStudioCanvasExecutorV1({ runtime, candidateDigest, previewDigest: artifact.previewDigest, run: () => Promise.resolve() });
    const thenableSelection = await mintStudioReviewedSelectionV1({ runtime, session, decision, candidate, artifact, executor: thenableExecutor }); clockValue = 20_000;
    const thenableActivation = await createStudioPublicationActivationV1({ reviewedSelection: thenableSelection!, clock, lifetimeMs: 60_000 });
    await expect(consumeStudioPublicationActivationV1({ token: thenableActivation!.token, activation: thenableActivation!.activation })).resolves.toEqual({ code: 'publish-failed' });

    const scheduledSource = { ...createBlankDocument(3, 3), revision: 4 }; const scheduledHistory = createHistoryState();
    const scheduledTab = { ...sourceTab, id: 'source-scheduled', session: { document: scheduledSource, dirty: true, savedProjectName: null, history: scheduledHistory } };
    useEditorStore.setState({ document: scheduledSource, dirty: true, savedProjectName: null, history: scheduledHistory } as never); useDocumentTabsStore.setState({ tabs: [scheduledTab] as never, activeTabId: scheduledTab.id, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() } as never);
    const scheduledRuntime = { sourceObject: scheduledSource, source, generation: 7, sourceHistoryObject: scheduledHistory, readCurrentSource: () => ({ sourceObject: scheduledSource, source, generation: 7, sourceHistoryObject: scheduledHistory }) } as const;
    const scheduledExecutor = issueStudioCanvasExecutorV1({ runtime: scheduledRuntime, candidateDigest, previewDigest: artifact.previewDigest, run: () => { queueMicrotask(() => { const document = createBlankDocument(candidate.canvasWidth, candidate.canvasHeight); const history = createHistoryState(); const nextTab = { id: 'late', title: 'Late', kind: 'document' as const, dirty: true, memoryBytes: 0, session: { document, dirty: true, savedProjectName: null, history } }; useEditorStore.setState({ document, dirty: true, savedProjectName: null, history } as never); useDocumentTabsStore.setState({ tabs: [scheduledTab, nextTab] as never, activeTabId: nextTab.id } as never); }); } });
    const scheduledSelection = await mintStudioReviewedSelectionV1({ runtime: scheduledRuntime, session, decision, candidate: { ...candidate, source }, artifact: { ...artifact, source }, executor: scheduledExecutor });
    const scheduledActivation = await createStudioPublicationActivationV1({ reviewedSelection: scheduledSelection!, clock, lifetimeMs: 60_000 });
    await expect(consumeStudioPublicationActivationV1({ token: scheduledActivation!.token, activation: scheduledActivation!.activation })).resolves.toEqual({ code: 'publish-failed' });
    await Promise.resolve();
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(2);
  });
});
