/** Local orchestration of inert candidates and hardened reviewed publication. */
import {
  CREATIVE_STUDIO_BUDGETS_V1,
  CREATIVE_STUDIO_V1,
  createStudioPublicationActivationV1,
  consumeStudioPublicationActivationV1,
  digestCreativeStudioArtifactV1,
  mintStudioReviewedSelectionV1,
  parseCreativeStudioSessionV1,
  parseStudioDecisionV1,
  type DesignCandidateSpecV1,
  type StudioPublicationActivationV1,
  type StudioPublicationActivationTokenV1,
  type StudioPublishPortV1,
  type StudioRuntimeSourceBindingV1,
} from '@/lib/automation/studio';
import {
  compileCreativeStudioDirectionsV1,
  renderCreativeStudioDirectionsReadOnlyV1,
  type CreativeStudioReadOnlyCandidatePortV1,
  type RenderedCreativeStudioCandidateV1,
} from '@/lib/automation/studio/candidates';

interface Selected {
  readonly candidate: RenderedCreativeStudioCandidateV1;
  readonly activation: StudioPublicationActivationV1;
  readonly token: StudioPublicationActivationTokenV1;
}

export function createCreativeStudioCoordinatorV1(input: Readonly<{
  runtime: StudioRuntimeSourceBindingV1;
  renderPort: CreativeStudioReadOnlyCandidatePortV1;
  publishPort: StudioPublishPortV1;
}>) {
  let candidates: readonly RenderedCreativeStudioCandidateV1[] = Object.freeze([]);
  let session: ReturnType<typeof parseCreativeStudioSessionV1> = null;
  let selected: Selected | null = null;
  const current = () => input.runtime.readCurrentSource();

  return Object.freeze({
    async render(request: Readonly<{ briefDigest: string; directions: readonly unknown[]; candidates: readonly unknown[] }>) {
      if (current() !== null && (current()!.sourceObject !== input.runtime.sourceObject || current()!.generation !== input.runtime.generation)) return Object.freeze({ code: 'source-stale' as const });
      const compiled = await compileCreativeStudioDirectionsV1(request);
      if (compiled.code !== 'compiled') return Object.freeze({ code: compiled.code });
      const rendered = await renderCreativeStudioDirectionsReadOnlyV1({ source: input.runtime.source, candidates: compiled.candidates.map((compiledCandidate, index) => ({ compiled: compiledCandidate, spec: request.candidates[index] as DesignCandidateSpecV1 })) as never, port: input.renderPort });
      if (rendered.code !== 'rendered') return Object.freeze({ code: rendered.code });
      candidates = rendered.candidates;
      selected = null;
      session = parseCreativeStudioSessionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'review', briefDigest: request.briefDigest, source: input.runtime.source, generation: input.runtime.generation, candidateDigests: candidates.map((candidate) => candidate.compiled.candidateDigest), selectedCandidateDigest: null, publishedReceiptDigest: null });
      return session ? Object.freeze({ code: 'rendered' as const, candidates }) : Object.freeze({ code: 'session-invalid' as const });
    },
    async select(inputSelection: Readonly<{ candidateDigest: string; rationale: string; nowMs: number }>) {
      if (!session || !current() || current()!.sourceObject !== input.runtime.sourceObject || current()!.generation !== input.runtime.generation) return Object.freeze({ code: 'source-stale' as const });
      const candidate = candidates.find((item) => item.compiled.candidateDigest === inputSelection.candidateDigest);
      const decision = candidate && parseStudioDecisionV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: inputSelection.candidateDigest, rationale: inputSelection.rationale, accepted: true });
      if (!candidate || !decision) return Object.freeze({ code: 'selection-invalid' as const });
      const reviewed = await mintStudioReviewedSelectionV1({ runtime: input.runtime, session, decision, candidate: candidate.spec, artifact: candidate.artifact });
      if (!reviewed) return Object.freeze({ code: 'selection-invalid' as const });
      const activated = await createStudioPublicationActivationV1({ reviewedSelection: reviewed, nowMs: inputSelection.nowMs, lifetimeMs: CREATIVE_STUDIO_BUDGETS_V1.activationLifetimeMs });
      if (!activated) return Object.freeze({ code: 'source-stale' as const });
      selected = Object.freeze({ candidate, activation: activated.activation, token: activated.token });
      return Object.freeze({ code: 'selected' as const, activation: activated.activation });
    },
    async publish(nowMs: number) {
      if (!selected) return Object.freeze({ code: 'not-selected' as const });
      const active = selected;
      selected = null; // never retry after an uncertain new-tab operation.
      const rerendered = await input.renderPort.render({ spec: active.candidate.spec, expectedSource: input.runtime.source, maxPreviewEdge: 512, maxPreviewBytes: 350_000 });
      if (!rerendered || rerendered.previewDigest !== active.candidate.artifact.previewDigest) return Object.freeze({ code: 'rerender-mismatch' as const });
      return consumeStudioPublicationActivationV1({ token: active.token, activation: active.activation, nowMs, publish: input.publishPort });
    },
    discard() { candidates = Object.freeze([]); session = null; selected = null; },
  });
}
