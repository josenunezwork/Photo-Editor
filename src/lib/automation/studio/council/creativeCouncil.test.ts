import { describe, expect, it } from 'vitest';
import {
  CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, parseBrandPolicyV1,
  parseCreativeStudioBriefV1, parseCreativeStudioSessionV1, parseReferenceBoardV1,
  type DesignCandidateArtifactV1, type DesignCandidateSpecV1, type StudioDigest, type StudioRuntimeSourceBindingV1,
} from '@/lib/automation/studio/contracts';
import {
  CREATIVE_COUNCIL_BUDGETS_V1, closeCreativeCouncilSessionLedgerV1, createCreativeCouncilRoleInputV1,
  createCreativeCouncilTaskPlanV1, openCreativeCouncilSessionLedgerV1, registerCreativeCouncilLiveSessionV1,
  planCreativeCouncilDirectionsV1, runCreativeCouncilCritiqueRoundV1,
  synthesizeCreativeCouncilV1, type CreativeCouncilReadOnlyCritiquePortV1,
} from './creativeCouncil';
import { CREATIVE_STUDIO_SYSTEM_PRESETS_V1, CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1 } from '@/lib/automation/studio/presets';
import { createSystemPresetCandidateSpecV1 } from '@/lib/automation/studio/candidates/compiler';

const digest = (fill: string): StudioDigest => fill.repeat(64).slice(0, 64) as StudioDigest;
const source = { sourceDigest: digest('a'), sourceRevision: 7 };
const brief = parseCreativeStudioBriefV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Launch a local creative studio', audience: 'Independent creators', deliverable: 'Square social campaign', hierarchy: ['Creative Studio', 'Make the direction visible', 'Try it locally'], requiredCopy: ['Creative Studio', 'Try it locally'], constraints: ['Use high contrast'], acceptanceCriteria: ['Readable at phone size'] })!;
const brand = parseBrandPolicyV1({ version: CREATIVE_STUDIO_V1, kind: 'brand-policy', summary: 'Clear and credible', allowedColors: ['#112233'], allowedFontFamilies: ['Inter'], rules: ['Keep the primary message clear'] })!;
const references = parseReferenceBoardV1({ version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: [
  { digest: digest('1'), role: 'composition', summary: 'Large focal statement', width: 120, height: 120 },
  { digest: digest('2'), role: 'typography', summary: 'Tight display type', width: 120, height: 120 },
  { digest: digest('3'), role: 'palette', summary: 'Quiet blue field', width: 120, height: 120 },
] })!;
let fixtureGeneration = 0;

/** Builds a real candidate: pixel elements are the exact projection of the preset layout. */
async function specFor(direction: Readonly<{ directionDigest: StudioDigest; presetId: keyof typeof CREATIVE_STUDIO_SYSTEM_PRESETS_V1 }>, canvasWidth = 1080): Promise<DesignCandidateSpecV1> {
  return createSystemPresetCandidateSpecV1({
    briefDigest: await digestCreativeStudioArtifactV1(brief), brandPolicyDigest: await digestCreativeStudioArtifactV1(brand), referenceBoardDigest: await digestCreativeStudioArtifactV1(references),
    source, directionDigest: direction.directionDigest, preset: direction.presetId, canvasWidth, canvasHeight: 1080,
  });
}

async function fixture(): Promise<Readonly<{ directions: Awaited<ReturnType<typeof planCreativeCouncilDirectionsV1>> & {}; candidates: readonly DesignCandidateSpecV1[]; artifacts: readonly DesignCandidateArtifactV1[]; candidateDigests: readonly StudioDigest[]; session: ReturnType<typeof parseCreativeStudioSessionV1>; runtime: StudioRuntimeSourceBindingV1 }>> {
  const directions = await planCreativeCouncilDirectionsV1({ brief, brandPolicy: brand, references });
  if (!directions) throw new Error('directions unavailable');
  const candidates: DesignCandidateSpecV1[] = []; const artifacts: DesignCandidateArtifactV1[] = [];
  for (let index = 0; index < directions.length; index += 1) {
    // A real candidate: its pixel elements are the exact projection of the
    // layout its direction proposed. The fixture used to carry one invented
    // headline element unrelated to the layout, which the council accepted.
    const candidate = await specFor(directions[index]!);
    const candidateDigest = await digestCreativeStudioArtifactV1(candidate); candidates.push(candidate);
    artifacts.push({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest, materializationDigest: digest(String(index + 7)), source, previewDigest: digest(String(index + 4)), previewWidth: 1080, previewHeight: 1080, previewByteLength: 32_000 });
  }
  const candidateDigests = await Promise.all(candidates.map((candidate) => digestCreativeStudioArtifactV1(candidate)));
  fixtureGeneration += 1;
  const session = parseCreativeStudioSessionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'review', briefDigest: await digestCreativeStudioArtifactV1(brief), source, generation: fixtureGeneration, candidateDigests, selectedCandidateDigest: null, publishedReceiptDigest: null });
  const sourceObject = Object.freeze({}); const sourceHistoryObject = Object.freeze({}); const runtime: StudioRuntimeSourceBindingV1 = { sourceObject, sourceHistoryObject, source, generation: fixtureGeneration, documentReplacementEpoch: 0, readCurrentSource: () => ({ sourceObject, sourceHistoryObject, source, generation: fixtureGeneration, documentReplacementEpoch: 0 }) };
  return { directions, candidates, artifacts, candidateDigests, session, runtime };
}
async function critique(input: Readonly<{ role: string; candidate: DesignCandidateSpecV1 }>, disposition: 'support' | 'concern' | 'blocker' = 'support', evidence: readonly string[] = ['brief.hierarchy']) {
  return { version: CREATIVE_STUDIO_V1, kind: 'design-critique' as const, role: input.role as 'art-director', candidateDigest: await digestCreativeStudioArtifactV1(input.candidate), disposition, rationale: 'A bounded local critique.', evidence };
}
async function ledgerFor(value: Awaited<ReturnType<typeof fixture>>) {
  const liveSession = await registerCreativeCouncilLiveSessionV1({ runtime: value.runtime, session: value.session!, brief, brandPolicy: brand, references, directions: value.directions!, candidates: value.candidates });
  const ledger = liveSession && await openCreativeCouncilSessionLedgerV1({ runtime: value.runtime, liveSession, session: value.session!, brief, brandPolicy: brand, references, directions: value.directions!, candidates: value.candidates });
  if (!ledger) throw new Error('ledger unavailable');
  return { ledger, liveSession: liveSession! };
}
function reviewArgs(value: Awaited<ReturnType<typeof fixture>>, ledger: Awaited<ReturnType<typeof ledgerFor>>, port: CreativeCouncilReadOnlyCritiquePortV1) {
  return { ...ledger, runtime: value.runtime, session: value.session!, brief, brandPolicy: brand, references, directions: value.directions!, candidates: value.candidates, artifacts: value.artifacts, critiquePort: port };
}

describe('Creative Council V1', () => {
  it('projects only scoped immutable reference metadata for each closed role', () => {
    const projection = createCreativeCouncilRoleInputV1({ role: 'layout-type', brief, brandPolicy: brand, references });
    expect(projection.references.map((reference) => reference.role)).toEqual(['composition', 'typography']);
    expect(Object.isFrozen(projection.brief.hierarchy)).toBe(true);
    expect(JSON.stringify(projection)).not.toContain('sourceDigest');
  });

  it('makes exactly three independent preset directions and recomputes their digest provenance', async () => {
    const { directions, candidates } = await fixture();
    expect(directions?.map((direction) => direction.presetId)).toEqual(['editorial-hero', 'asymmetric-poster', 'minimal-quote']);
    expect(new Set(directions?.map((direction) => direction.direction.direction)).size).toBe(3);
    const plan = await createCreativeCouncilTaskPlanV1({ directions: directions!, candidates, brief, brandPolicy: brand, references });
    expect(plan?.graph.tasks).toHaveLength(9);
    expect(plan?.graph.tasks.some((task) => task.task === 'publish-candidate')).toBe(false);
    expect(plan?.graph.tasks.length).toBeLessThanOrEqual(CREATIVE_COUNCIL_BUDGETS_V1.maxTaskNodes);
    await expect(createCreativeCouncilTaskPlanV1({ directions: [{ ...directions![0]!, directionDigest: digest('f') }, directions![1]!, directions![2]!], candidates, brief, brandPolicy: brand, references })).resolves.toBeNull();
    // Each direction proposes exactly one layout, recorded by digest, and a
    // candidate may carry no other. This replaced the look-token allowlist,
    // which could not survive authored layouts, with a strictly stronger bind.
    expect(directions?.map((direction) => direction.layoutDigest)).toEqual(await Promise.all(CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1.map((id) => digestCreativeStudioArtifactV1(CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id].layout))));
    const foreign = { ...candidates[0]!, layout: CREATIVE_STUDIO_SYSTEM_PRESETS_V1['minimal-quote'].layout };
    await expect(createCreativeCouncilTaskPlanV1({ directions: directions!, candidates: [foreign, candidates[1]!, candidates[2]!], brief, brandPolicy: brand, references })).resolves.toBeNull();
    await expect(createCreativeCouncilTaskPlanV1({ directions: [{ ...directions![0]!, layoutDigest: digest('f') }, directions![1]!, directions![2]!], candidates, brief, brandPolicy: brand, references })).resolves.toBeNull();
    // A direction from an unknown provenance arm is refused, not trusted.
    await expect(createCreativeCouncilTaskPlanV1({ directions: [{ ...directions![0]!, authoredBy: 'remote-council' as never }, directions![1]!, directions![2]!], candidates, brief, brandPolicy: brand, references })).resolves.toBeNull();
  });

  it('refuses a candidate whose pixel elements are not the layout it binds', async () => {
    const { directions, candidates, session, runtime } = await fixture();
    // Binding the layout by digest constrains `spec.layout` and nothing else.
    // The council gates the live-session, ledger and critique paths, which have
    // no compiler behind them and hand the whole candidate — elements included
    // — to an external critique port, so the projection rule is enforced here
    // from the same shared definition the compiler verifies.
    const forgedElements: DesignCandidateSpecV1 = {
      ...candidates[0]!,
      elements: [{ role: 'headline', x: 64, y: 64, width: 952, height: 180, textSource: 'brief-objective', palette: 'brand-primary', emphasis: 'strong', preset: 'bold' }],
    };
    expect(await digestCreativeStudioArtifactV1(forgedElements.layout)).toBe(directions[0]!.layoutDigest);
    const forged = [forgedElements, candidates[1]!, candidates[2]!];
    await expect(createCreativeCouncilTaskPlanV1({ directions, candidates: forged, brief, brandPolicy: brand, references })).resolves.toBeNull();
    const forgedSession = parseCreativeStudioSessionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'review', briefDigest: session!.briefDigest, source, generation: session!.generation, candidateDigests: await Promise.all(forged.map((candidate) => digestCreativeStudioArtifactV1(candidate))), selectedCandidateDigest: null, publishedReceiptDigest: null });
    await expect(registerCreativeCouncilLiveSessionV1({ runtime, session: forgedSession!, brief, brandPolicy: brand, references, directions, candidates: forged })).resolves.toBeNull();
    // The unforged set is accepted on the same paths, so this is a projection
    // refusal and not the fixture failing for some unrelated reason.
    await expect(createCreativeCouncilTaskPlanV1({ directions, candidates, brief, brandPolicy: brand, references })).resolves.not.toBeNull();
  });

  it('ledger prevents repeat rounds and passes a cancellation signal to each port call', async () => {
    const value = await fixture(); const ledger = await ledgerFor(value);
    let observedSignal: AbortSignal | null = null;
    const port = { async critique(input: Parameters<typeof critique>[0] & { signal: AbortSignal }) { observedSignal = input.signal; return critique(input); } };
    const first = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, ledger, port) });
    expect(first.code).toBe('completed'); expect(first.critiques).toHaveLength(6); expect(observedSignal).toBeInstanceOf(AbortSignal);
    const repeat = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, ledger, port) });
    expect(repeat).toEqual({ code: 'budget-exhausted', critiques: [] });
    const second = await runCreativeCouncilCritiqueRoundV1({ round: 2, ...reviewArgs(value, ledger, port) });
    expect(second.code).toBe('completed'); expect(second.critiques).toHaveLength(6);
    const exhausted = await runCreativeCouncilCritiqueRoundV1({ round: 2, ...reviewArgs(value, ledger, port) });
    expect(exhausted.code).toBe('budget-exhausted');
  });

  it('reserves a whole round before dispatch, survives a new-ledger request, and rejects session drift', async () => {
    const value = await fixture(); const ledger = await ledgerFor(value); const sameLedger = await ledgerFor(value);
    expect(sameLedger.ledger).toBe(ledger.ledger);
    const controller = new AbortController(); let calls = 0;
    let recordDispatch = () => undefined as void;
    const dispatched = new Promise<void>((resolve) => { recordDispatch = resolve; });
    const port = { async critique(input: Parameters<CreativeCouncilReadOnlyCritiquePortV1['critique']>[0]) { calls += 1; recordDispatch(); return new Promise<null>((resolve) => input.signal.addEventListener('abort', () => resolve(null), { once: true })); } };
    const first = runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, ledger, port), signal: controller.signal });
    try {
      await dispatched;
      const concurrent = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, sameLedger, port) });
      expect(concurrent).toEqual({ code: 'budget-exhausted', critiques: [] }); expect(calls).toBe(1);
    } finally {
      controller.abort();
    }
    await expect(first).resolves.toMatchObject({ code: 'cancelled' });
    const drifted = parseCreativeStudioSessionV1({ ...value.session!, generation: value.session!.generation + 1 });
    const wrongSession = await runCreativeCouncilCritiqueRoundV1({ round: 2, ...reviewArgs({ ...value, session: drifted }, ledger, port) });
    expect(wrongSession.code).toBe('invalid-input');
  });

  it('settles rejected ports and terminal closure without reopening authority', async () => {
    const value = await fixture(); const ledger = await ledgerFor(value);
    const failed = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, ledger, { async critique() { throw new Error('refused'); } }) });
    expect(failed.code).toBe('failed');
    const second = await runCreativeCouncilCritiqueRoundV1({ round: 2, ...reviewArgs(value, ledger, { async critique(input) { return critique(input); } }) });
    expect(second.code).toBe('completed');
    expect(closeCreativeCouncilSessionLedgerV1(ledger.ledger)).toBe(true);
    const reopened = await ledgerFor(value);
    expect(reopened.ledger).toBe(ledger.ledger);
    const closed = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, reopened, { async critique(input) { return critique(input); } }) });
    expect(closed.code).toBe('budget-exhausted');
  });

  it('stops after first critique when the live runtime source drifts', async () => {
    const value = await fixture(); const ledger = await ledgerFor(value); let calls = 0;
    const mutableRuntime = value.runtime as unknown as { readCurrentSource: () => StudioRuntimeSourceBindingV1 | null };
    const result = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, ledger, { async critique(input) { calls += 1; mutableRuntime.readCurrentSource = () => ({ ...value.runtime, sourceObject: Object.freeze({}) }); return critique(input); } }) });
    expect(result.code).toBe('failed'); expect(calls).toBe(1);
  });

  it('rejects history substitution and replacement-epoch drift before and after a critique dispatch', async () => {
    const preflight = await fixture();
    const preflightRuntime = preflight.runtime as unknown as { readCurrentSource: () => StudioRuntimeSourceBindingV1 | null };
    preflightRuntime.readCurrentSource = () => ({ ...preflight.runtime, sourceHistoryObject: Object.freeze({}) });
    await expect(registerCreativeCouncilLiveSessionV1({ runtime: preflight.runtime, session: preflight.session!, brief, brandPolicy: brand, references, directions: preflight.directions!, candidates: preflight.candidates })).resolves.toBeNull();

    for (const drift of [
      () => ({ sourceHistoryObject: Object.freeze({}) }),
      () => ({ documentReplacementEpoch: 1 }),
    ]) {
      const value = await fixture(); const ledger = await ledgerFor(value); let calls = 0;
      const runtime = value.runtime as unknown as { readCurrentSource: () => StudioRuntimeSourceBindingV1 | null };
      const result = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, ledger, { async critique(input) { calls += 1; runtime.readCurrentSource = () => ({ ...value.runtime, ...drift() }); return critique(input); } }) });
      expect(result.code).toBe('failed'); expect(calls).toBe(1);
    }
  });

  it('does not let a fresh runtime witness recover an old live capability or ledger', async () => {
    const value = await fixture(); const ledger = await ledgerFor(value);
    const runtimeB: StudioRuntimeSourceBindingV1 = {
      ...value.runtime,
      sourceHistoryObject: Object.freeze({}),
      documentReplacementEpoch: value.runtime.documentReplacementEpoch + 1,
      readCurrentSource: () => runtimeB,
    };
    await expect(registerCreativeCouncilLiveSessionV1({ runtime: runtimeB, session: value.session!, brief, brandPolicy: brand, references, directions: value.directions!, candidates: value.candidates })).resolves.toBeNull();
    await expect(openCreativeCouncilSessionLedgerV1({ runtime: runtimeB, liveSession: ledger.liveSession, session: value.session!, brief, brandPolicy: brand, references, directions: value.directions!, candidates: value.candidates })).resolves.toBeNull();
    const port = { critique: async () => { throw new Error('must not dispatch'); } };
    const result = await runCreativeCouncilCritiqueRoundV1({ ...reviewArgs(value, ledger, port), runtime: runtimeB, round: 1 });
    expect(result).toEqual({ code: 'invalid-input', critiques: [] });
  });

  it('caps distinct live candidate sets per runtime source without reopening tombstones', async () => {
    const value = await fixture(); const ledgers: NonNullable<Awaited<ReturnType<typeof openCreativeCouncilSessionLedgerV1>>>[] = [];
    for (let nonce = 0; nonce <= CREATIVE_COUNCIL_BUDGETS_V1.maxLiveSessionsPerSource; nonce += 1) {
      // Distinct candidate sets, each still a valid projection: the first
      // candidate is re-authored at a different canvas rather than having its
      // canvas field edited underneath already-mapped elements.
      const candidates = await Promise.all(value.directions!.map((direction, index) => specFor(direction, index === 0 ? 1080 + nonce + 1 : 1080)));
      const candidateDigests = await Promise.all(candidates.map((candidate) => digestCreativeStudioArtifactV1(candidate)));
      const session = parseCreativeStudioSessionV1({ ...value.session!, candidateDigests });
      const live = await registerCreativeCouncilLiveSessionV1({ runtime: value.runtime, session: session!, brief, brandPolicy: brand, references, directions: value.directions!, candidates });
      if (nonce === CREATIVE_COUNCIL_BUDGETS_V1.maxLiveSessionsPerSource) { expect(live).toBeNull(); continue; }
      const ledger = live && await openCreativeCouncilSessionLedgerV1({ runtime: value.runtime, liveSession: live, session: session!, brief, brandPolicy: brand, references, directions: value.directions!, candidates });
      expect(ledger).not.toBeNull(); ledgers.push(ledger!); expect(closeCreativeCouncilSessionLedgerV1(ledger!)).toBe(true);
    }
    const firstCandidates = await Promise.all(value.directions!.map((direction, index) => specFor(direction, index === 0 ? 1081 : 1080)));
    const firstDigests = await Promise.all(firstCandidates.map((candidate) => digestCreativeStudioArtifactV1(candidate)));
    const firstSession = parseCreativeStudioSessionV1({ ...value.session!, candidateDigests: firstDigests });
    const firstLive = await registerCreativeCouncilLiveSessionV1({ runtime: value.runtime, session: firstSession!, brief, brandPolicy: brand, references, directions: value.directions!, candidates: firstCandidates });
    const reopened = firstLive && await openCreativeCouncilSessionLedgerV1({ runtime: value.runtime, liveSession: firstLive, session: firstSession!, brief, brandPolicy: brand, references, directions: value.directions!, candidates: firstCandidates });
    expect(reopened).toBe(ledgers[0]); expect(closeCreativeCouncilSessionLedgerV1(reopened!)).toBe(false);
  });

  it('rejects digest and preset substitutions before a read-only critique can run', async () => {
    const value = await fixture(); const { directions, candidates, artifacts } = value; const ledger = await ledgerFor(value); let calls = 0;
    const port = { async critique() { calls += 1; return null; } };
    const forgedDirection = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs({ ...value, directions: [{ ...directions![0]!, directionDigest: digest('f') }, directions![1]!, directions![2]!] }, ledger, port) });
    expect(forgedDirection.code).toBe('invalid-input');
    const forgedCandidate = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs({ ...value, candidates: [{ ...candidates[0]!, elements: [{ ...candidates[0]!.elements[0]!, preset: 'soft-photo' }] }, candidates[1]!, candidates[2]!] }, ledger, port) });
    expect(forgedCandidate.code).toBe('invalid-input');
    const forgedBriefLineage = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs({ ...value, candidates: [{ ...candidates[0]!, briefDigest: digest('f') }, candidates[1]!, candidates[2]!] }, ledger, port) });
    expect(forgedBriefLineage.code).toBe('invalid-input');
    const forgedRationale = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs({ ...value, directions: [{ ...directions![0]!, direction: { ...directions![0]!.direction, rationale: 'Invented direction rationale.' } }, directions![1]!, directions![2]!] }, ledger, port) });
    expect(forgedRationale.code).toBe('invalid-input');
    const forgedArtifact = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs({ ...value, artifacts: [{ ...artifacts[0]!, candidateDigest: digest('f') }, artifacts[1]!, artifacts[2]!] }, ledger, port) });
    expect(forgedArtifact.code).toBe('invalid-input');
    const staleArtifact = await runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs({ ...value, artifacts: [{ ...artifacts[0]!, source: { ...source, sourceRevision: source.sourceRevision + 1 } }, artifacts[1]!, artifacts[2]!] }, ledger, port) });
    expect(staleArtifact.code).toBe('invalid-input'); expect(calls).toBe(0);
  });

  it('keeps only actually supplied recognised evidence and cancels a hung port', async () => {
    const value = await fixture(); const controller = new AbortController(); const ledger = await ledgerFor(value);
    const hung = runCreativeCouncilCritiqueRoundV1({ round: 1, ...reviewArgs(value, ledger, { async critique(input) { setTimeout(() => controller.abort(), 0); return new Promise((resolve) => input.signal.addEventListener('abort', () => resolve(null), { once: true })); } }), signal: controller.signal });
    await expect(hung).resolves.toMatchObject({ code: 'cancelled' });
    const evidenceLedger = await ledgerFor(value);
    const result = await runCreativeCouncilCritiqueRoundV1({ round: 2, ...reviewArgs(value, evidenceLedger, { async critique(input) { return critique(input, 'support', ['fabricated', 'brief.constraints']); } }) });
    expect(result.critiques[0]?.evidence).toEqual(['brief.constraints']);
    expect(result.critiques[0]?.evidence).toEqual(['brief.constraints']);
  });

  it('does not fake ranks for neutral/equal evidence and blockers cannot be drowned by supports', async () => {
    const { candidateDigests } = await fixture();
    const neutral = synthesizeCreativeCouncilV1({ candidateDigests, critiques: [] });
    expect(neutral?.advisoryRanks.every((row) => row.state === 'uncertain' && row.rank === null)).toBe(true);
    const equal = candidateDigests.map((candidateDigest, index) => { const role: 'art-director' | 'layout-type' = index === 2 ? 'layout-type' : 'art-director'; return { version: 'creative-council-v1' as const, kind: 'creative-council-critique' as const, round: 1 as const, role, confidence: 'medium' as const, evidence: ['brief.hierarchy'] as const, critique: { version: CREATIVE_STUDIO_V1, kind: 'design-critique' as const, role, candidateDigest, disposition: 'support' as const, rationale: 'Equal.', evidence: ['brief.hierarchy'] } }; });
    expect(synthesizeCreativeCouncilV1({ candidateDigests, critiques: equal })?.advisoryRanks.every((row) => row.state === 'tied' && row.rank === null)).toBe(true);
    const candidate = candidateDigests[0]!;
    const blocker = { version: 'creative-council-v1' as const, kind: 'creative-council-critique' as const, round: 1 as const, role: 'art-director' as const, confidence: 'high' as const, evidence: ['brief.constraints'] as const, critique: { version: CREATIVE_STUDIO_V1, kind: 'design-critique' as const, role: 'art-director' as const, candidateDigest: candidate, disposition: 'blocker' as const, rationale: 'Blocked.', evidence: ['brief.constraints'] } };
    const supports = ['layout-type', 'image-color', 'production'].map((role) => ({ ...blocker, round: (role === 'layout-type' ? 1 : 2) as 1 | 2, role: role as typeof blocker.role, confidence: 'medium' as const, critique: { ...blocker.critique, role: role as typeof blocker.critique.role, disposition: 'support' as const } }));
    const synthesis = synthesizeCreativeCouncilV1({ candidateDigests, critiques: [blocker, ...supports] });
    expect(synthesis?.advisoryRanks.find((row) => row.candidateDigest === candidate)).toMatchObject({ state: 'blocked', rank: null, blockerCount: 1 });
    const candidateThree = candidateDigests[2]!;
    const layoutBlocker = { ...blocker, role: 'layout-type' as const, critique: { ...blocker.critique, role: 'layout-type' as const, candidateDigest: candidateThree } };
    const layoutLaterSupport = { ...layoutBlocker, round: 2 as const, confidence: 'medium' as const, critique: { ...layoutBlocker.critique, disposition: 'support' as const } };
    const artSupport = { ...layoutLaterSupport, role: 'art-director' as const, critique: { ...layoutLaterSupport.critique, role: 'art-director' as const } };
    const sticky = synthesizeCreativeCouncilV1({ candidateDigests, critiques: [layoutBlocker, layoutLaterSupport, artSupport] });
    expect(sticky?.advisoryRanks.find((row) => row.candidateDigest === candidateThree)).toMatchObject({ supportCount: 1, blockerCount: 1, state: 'blocked' });
    expect(sticky?.dissent.find((row) => row.candidateDigest === candidateThree)).toMatchObject({ supportingRoles: ['art-director'], stickyBlockerRoles: ['layout-type'] });
    expect(synthesizeCreativeCouncilV1({ candidateDigests, critiques: [blocker, blocker] })).toBeNull();
    expect(() => synthesizeCreativeCouncilV1({ candidateDigests, critiques: [{} as never] })).not.toThrow();
    expect(synthesizeCreativeCouncilV1({ candidateDigests, critiques: [{} as never] })).toBeNull();
    expect(synthesizeCreativeCouncilV1({ candidateDigests, critiques: [{ version: 'creative-council-v1' } as never] })).toBeNull();
  });
});
