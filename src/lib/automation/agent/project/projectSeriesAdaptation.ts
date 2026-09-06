import type { CreativeSeriesIntentV1, CreativeSeriesManifestV1, CreativeSeriesTargetDecisionV1, CreativeSeriesTargetHeadV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { digestCreativeSeriesIntentV1, digestCreativeSeriesManifestV1, parseCreativeSeriesIntentV1, parseCreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import type { CreativeSeriesArtifactTokenV1, CreativeSeriesRenderPortV1, CreativeSeriesRenderResultV1 } from '@/lib/automation/project/jobs/creativeSeriesJobPort';
import { decideProjectSeriesExposureV1, PROJECT_SERIES_TEMPERATURE_SEARCH_V1, projectSeriesNeutralCandidateQualifiesV1 } from './projectSeriesDecision';
import { measureProjectSeriesNeutralV1, measureProjectSeriesV1, proveProjectSeriesOutputV1, type ProjectSeriesMeasurementsV1 } from './projectSeriesMeasurements';

export interface ProjectSeriesPreparationInputV1 {
  readonly id: string;
  readonly assignmentId: string;
  readonly assignmentDigest: string;
  readonly projectUpdatedAt: number;
  readonly intent: CreativeSeriesIntentV1;
  readonly heads: readonly CreativeSeriesTargetHeadV1[];
}
export interface ProjectSeriesPreparedViewV1 {
  readonly manifest: CreativeSeriesManifestV1;
  readonly manifestDigest: string;
  readonly previewUrls: ReadonlyMap<string, string>;
  /** Opaque host identities accompany exact decisions; these strings alone cannot authorize anything. */
  readonly artifacts: ReadonlyMap<string, CreativeSeriesArtifactTokenV1>;
  release(): void;
}

/** Sequential, bounded preparation only. Never publishes, creates jobs or infers acceptance. */
export async function prepareProjectSeriesV1(input: ProjectSeriesPreparationInputV1, port: CreativeSeriesRenderPortV1, signal: AbortSignal): Promise<ProjectSeriesPreparedViewV1 | null> {
  const intent = parseCreativeSeriesIntentV1(input.intent);
  if (!intent || signal.aborted) return null;
  const intentDigest = await digestCreativeSeriesIntentV1(intent);
  if (!intentDigest) return null;
  const shell = { version: 'creative-series-manifest-v1' as const, id: input.id, assignmentId: input.assignmentId, assignmentDigest: input.assignmentDigest,
    projectId: intent.projectId, projectUpdatedAt: input.projectUpdatedAt, intentDigest, canaryRefId: intent.canaryRefId };
  // The shared parser validates complete membership, groups, source heads, duplicates and the total canary-inclusive cap before a render.
  const initial = parseCreativeSeriesManifestV1({ ...shell, targets: input.heads.map((head) => ({ ...head, disposition: intent.excludedRefIds.includes(head.documentRefId) ? 'excluded' : 'no-op' })) }, intent);
  if (!initial || signal.aborted) return null;
  const heads = initial.targets.map(({ documentRefId, headTileId, snapshotRevision, groupId, anchorRefId }) => ({ documentRefId, headTileId, snapshotRevision, groupId, anchorRefId }));
  const held = new Set<CreativeSeriesArtifactTokenV1>();
  const releaseToken = (token: CreativeSeriesArtifactTokenV1) => { if (held.delete(token)) port.release(token); };
  const release = () => { for (const token of [...held]) releaseToken(token); };
  const render = async (head: CreativeSeriesTargetHeadV1, exposureMilliEv: number, temperatureOffsetPermille: number, purpose: 'probe' | 'candidate' | 'reference'): Promise<CreativeSeriesRenderResultV1> => {
    if (signal.aborted) throw new Error('Series preparation stopped.');
    const result = await port.render({ projectId: intent.projectId, head, exposureMilliEv, temperatureOffsetPermille, purpose }, signal);
    if (result.status === 'rendered') held.add(result.token);
    if (result.status === 'refused' && result.reason === 'source-drift') throw new Error('Series source changed.');
    if (signal.aborted) throw new Error('Series preparation stopped.');
    return result;
  };
  const statistics = new Map<string, ProjectSeriesMeasurementsV1 | null>();
  const previews = new Map<string, string>();
  const artifacts = new Map<string, CreativeSeriesArtifactTokenV1>();
  const decisions: CreativeSeriesTargetDecisionV1[] = [];
  try {
    // Anchor values are measured from their exact saved rendering, never guessed from a thumbnail.
    for (const group of intent.groups) {
      const anchor = heads.find((head) => head.documentRefId === group.anchorRefId)!;
      const baseline = await render(anchor, 0, 0, 'probe');
      statistics.set(anchor.documentRefId, baseline.status === 'rendered' ? measureProjectSeriesV1(baseline) : null);
      if (baseline.status === 'rendered') releaseToken(baseline.token);
    }
    for (const head of heads) {
      if (signal.aborted) throw new Error('Series preparation stopped.');
      const baseline = await render(head, 0, 0, 'reference');
      if (baseline.status === 'rendered') previews.set(head.documentRefId, baseline.previewUrl);
      if (intent.excludedRefIds.includes(head.documentRefId)) { decisions.push({ ...head, disposition: 'excluded' }); continue; }
      if (head.documentRefId === intent.canaryRefId) { decisions.push({ ...head, disposition: 'no-op' }); continue; }
      if (baseline.status === 'refused') { decisions.push({ ...head, disposition: 'exception', reason: baseline.reason }); continue; }
      const stats = measureProjectSeriesV1(baseline);
      const exposure = decideProjectSeriesExposureV1(statistics.get(head.anchorRefId) ?? null, stats);
      if (exposure.status === 'exception') { decisions.push({ ...head, disposition: 'exception', reason: exposure.reason }); continue; }
      const original = { width: baseline.width, height: baseline.height, pixels: baseline.pixels };
      let temperatureOffsetPermille = 0;
      const patch = intent.neutralPatches.find((candidate) => candidate.documentRefId === head.documentRefId);
      if (patch && !stats?.probableMonochrome && !intent.preserveMoodRefIds.includes(head.documentRefId)) {
        if (patch.headTileId !== head.headTileId) { decisions.push({ ...head, disposition: 'exception', reason: 'neutral-patch-unavailable' }); continue; }
        const exposureOnly = await render(head, exposure.exposureMilliEv, 0, 'probe');
        if (exposureOnly.status === 'refused') { decisions.push({ ...head, disposition: 'exception', reason: exposureOnly.reason }); continue; }
        const neutralReference = measureProjectSeriesNeutralV1(exposureOnly, patch.rect);
        releaseToken(exposureOnly.token);
        if (!neutralReference) { decisions.push({ ...head, disposition: 'exception', reason: 'neutral-patch-unavailable' }); continue; }
        let found = false;
        for (const offset of PROJECT_SERIES_TEMPERATURE_SEARCH_V1) {
          const candidate = await render(head, exposure.exposureMilliEv, offset, 'probe');
          if (candidate.status === 'refused') continue;
          const qualifies = projectSeriesNeutralCandidateQualifiesV1(neutralReference, measureProjectSeriesNeutralV1(candidate, patch.rect));
          releaseToken(candidate.token);
          if (qualifies) { temperatureOffsetPermille = offset; found = true; break; }
        }
        if (!found) { decisions.push({ ...head, disposition: 'exception', reason: 'neutral-candidate-unavailable' }); continue; }
      }
      if (exposure.exposureMilliEv === 0 && temperatureOffsetPermille === 0) { decisions.push({ ...head, disposition: 'no-op' }); continue; }
      const candidate = await render(head, exposure.exposureMilliEv, temperatureOffsetPermille, 'candidate');
      if (candidate.status === 'refused') { decisions.push({ ...head, disposition: 'exception', reason: candidate.reason }); continue; }
      const proof = proveProjectSeriesOutputV1(original, candidate);
      if (proof !== 'passed') { releaseToken(candidate.token); decisions.push({ ...head, disposition: 'exception', reason: proof }); continue; }
      decisions.push({ ...head, disposition: 'candidate', exposureMilliEv: exposure.exposureMilliEv, temperatureOffsetPermille,
        candidateDigest: candidate.candidateDigest, proofDigest: candidate.proofDigest, previewDigest: candidate.previewDigest });
      releaseToken(baseline.token);
      previews.set(head.documentRefId, candidate.previewUrl); artifacts.set(head.documentRefId, candidate.token);
    }
    const manifest = parseCreativeSeriesManifestV1({ ...shell, targets: decisions }, intent);
    const manifestDigest = manifest && await digestCreativeSeriesManifestV1(manifest, intent);
    if (!manifest || !manifestDigest || signal.aborted) { release(); return null; }
    return Object.freeze({ manifest, manifestDigest, previewUrls: readonlyMap(previews), artifacts: readonlyMap(artifacts), release });
  } catch { release(); return null; }
}

/** Expose iteration without leaking mutable maps behind the reviewed view. */
function readonlyMap<K, V>(source: Map<K, V>): ReadonlyMap<K, V> {
  const view: ReadonlyMap<K, V> = Object.freeze({
    size: source.size,
    get: (key: K) => source.get(key), has: (key: K) => source.has(key),
    keys: () => source.keys(), values: () => source.values(), entries: () => source.entries(),
    [Symbol.iterator]: () => source[Symbol.iterator](),
    forEach: (callback: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown) => source.forEach((value, key) => callback.call(thisArg, value, key, view)),
  });
  return view;
}
