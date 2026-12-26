import { CREATIVE_SERIES_RUNTIME_COPY as copy } from './creativeSeriesRuntimeCopy';
import type {
  CreativeSeriesExceptionCodeV1,
  CreativeSeriesTargetHeadV1,
  CreativeSeriesTargetDecisionV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import { AUTOMATION_MINTED_RECIPE_TAG } from '@/lib/automation/recipe/recipeValidation';
import { CREATIVE_SERIES_JOB_KIND, decodeAutomationJobPlan } from './types';

/** The request names one immutable saved head and only ADR 0079's two values. */
export interface CreativeSeriesRenderRequestV1 {
  readonly projectId: string;
  readonly head: CreativeSeriesTargetHeadV1;
  readonly exposureMilliEv: number;
  readonly temperatureOffsetPermille: number;
  /** Probes are disposable measurement attempts and cannot enter an approval. */
  readonly purpose: 'probe' | 'reference' | 'candidate';
}

/** Opaque identity checked in the host's private registry, never serialized. */
export type CreativeSeriesArtifactTokenV1 = object;

export type CreativeSeriesRenderResultV1 =
  | Readonly<{
      status: 'rendered';
      width: number;
      height: number;
      /** Owned copy for numerical checks; mutating it cannot change host evidence. */
      pixels: Uint8Array;
      previewUrl: string;
      candidateDigest: string;
      proofDigest: string;
      previewDigest: string;
      token: CreativeSeriesArtifactTokenV1;
    }>
  | Readonly<{ status: 'refused'; reason: CreativeSeriesExceptionCodeV1 }>;

/** One full-size render at a time, <=3 MP, with explicit disposal of every probe. */
export interface CreativeSeriesRenderPortV1 {
  render(request: CreativeSeriesRenderRequestV1, signal: AbortSignal): Promise<CreativeSeriesRenderResultV1>;
  release(token: CreativeSeriesArtifactTokenV1): void;
  dispose(): void;
}

/** Host-owned metadata after actual full-size rendering and proof, not a wire receipt. */
export interface CreativeSeriesVerifiedArtifactV1 {
  readonly request: CreativeSeriesRenderRequestV1;
  readonly width: number;
  readonly height: number;
  readonly sourcePixelDigest: string;
  readonly outputPixelDigest: string;
  readonly candidateDigest: string;
  readonly proofDigest: string;
  readonly previewDigest: string;
  readonly previewUrl: string;
}

export interface CreativeSeriesArtifactRegistryV1 {
  /** Only the real render host receives this writer; UI receives opaque tokens. */
  retain(artifact: CreativeSeriesVerifiedArtifactV1, releasePreview: () => void): CreativeSeriesArtifactTokenV1 | null;
  lookup(projectId: string, decision: Extract<CreativeSeriesTargetDecisionV1, { disposition: 'candidate' }>): CreativeSeriesVerifiedArtifactV1 | null;
  read(token: CreativeSeriesArtifactTokenV1): CreativeSeriesVerifiedArtifactV1 | null;
  release(token: CreativeSeriesArtifactTokenV1): void;
  clear(): void;
}

/** No durable record or copied digest can recreate membership in this registry. */
export function createCreativeSeriesArtifactRegistryV1(): CreativeSeriesArtifactRegistryV1 {
  const entries = new Map<CreativeSeriesArtifactTokenV1, { artifact: CreativeSeriesVerifiedArtifactV1; release: () => void }>();
  const release = (token: CreativeSeriesArtifactTokenV1): void => {
    const entry = entries.get(token);
    if (!entry) return;
    entries.delete(token);
    entry.release();
  };
  return {
    retain(artifact, releasePreview) {
      const { request } = artifact;
      if (entries.size >= 25 || !Number.isSafeInteger(artifact.width) || !Number.isSafeInteger(artifact.height)
        || artifact.width < 1 || artifact.height < 1 || artifact.width * artifact.height > 3_000_000
        || !Number.isInteger(request.exposureMilliEv) || Math.abs(request.exposureMilliEv) > 750 || request.exposureMilliEv % 50 !== 0
        || !Number.isInteger(request.temperatureOffsetPermille) || Math.abs(request.temperatureOffsetPermille) > 100 || request.temperatureOffsetPermille % 10 !== 0
        || [artifact.sourcePixelDigest, artifact.outputPixelDigest, artifact.candidateDigest, artifact.proofDigest, artifact.previewDigest].some((digest) => !/^[a-f0-9]{64}$/.test(digest))) return null;
      if (request.purpose === 'reference' && (request.exposureMilliEv !== 0 || request.temperatureOffsetPermille !== 0)) return null;
      if (request.purpose === 'candidate' && request.exposureMilliEv === 0 && request.temperatureOffsetPermille === 0) return null;
      const current = [...entries.values()].map((entry) => entry.artifact.request);
      if (request.purpose === 'probe' && current.some((value) => value.purpose === 'probe')) return null;
      if (request.purpose === 'candidate' && current.filter((value) => value.purpose === 'candidate').length >= 23) return null;
      if (request.purpose !== 'probe' && new Set([...current.filter((value) => value.purpose !== 'probe').map((value) => `${value.projectId}\0${value.head.documentRefId}`), `${request.projectId}\0${request.head.documentRefId}`]).size > 24) return null;
      const owned = Object.freeze({ ...artifact, request: Object.freeze({ ...request, head: Object.freeze({ ...request.head }) }) });
      const token = Object.freeze({});
      entries.set(token, { artifact: owned, release: releasePreview });
      return token;
    },
    lookup(projectId, decision) {
      for (const { artifact } of entries.values()) {
        const { request } = artifact; const { head } = request;
        if (request.purpose === 'candidate' && request.projectId === projectId
          && head.documentRefId === decision.documentRefId && head.headTileId === decision.headTileId
          && head.snapshotRevision === decision.snapshotRevision && head.groupId === decision.groupId && head.anchorRefId === decision.anchorRefId
          && request.exposureMilliEv === decision.exposureMilliEv && request.temperatureOffsetPermille === decision.temperatureOffsetPermille
          && artifact.candidateDigest === decision.candidateDigest && artifact.proofDigest === decision.proofDigest && artifact.previewDigest === decision.previewDigest) return artifact;
      }
      return null;
    },
    read: (token) => entries.get(token)?.artifact ?? null,
    release,
    clear: () => { for (const token of entries.keys()) release(token); },
  };
}

export interface CreativeSeriesSubmissionV1 {
  readonly intent: import('@/lib/automation/agent/creative/creativeSessionTypes').CreativeSeriesIntentV1;
  readonly manifest: import('@/lib/automation/agent/creative/creativeSessionTypes').CreativeSeriesManifestV1;
  readonly acceptance: import('@/lib/automation/agent/creative/creativeSessionTypes').CreativeSeriesAcceptanceV1;
  readonly artifacts: ReadonlyMap<string, CreativeSeriesArtifactTokenV1>;
}
export type CreativeSeriesSubmitResultV1 = Readonly<{ status: 'submitted'; jobId: string }> | Readonly<{ status: 'refused' | 'uncertain' }>;
export interface CreativeSeriesLiveExecutionV1 {
  hasLiveGrant(): boolean;
  isExecutingTarget(): boolean;
  revoke(): void;
  prepareTarget(plan: import('./types').AutomationJobPlan, project: import('@/lib/library/types').LibraryProject | null,
    items: readonly import('./types').AutomationJobItem[], documentRefId: string, port: import('./projectLookRolloutPlan').ProjectLookRolloutTargetPortV1):
    Promise<Readonly<{ executable: import('@/lib/automation/recipe/libraryVersionOutput').ProjectLookExecutableRecipeV1; port: import('./projectLookRolloutPlan').ProjectLookRolloutTargetPortV1; finish: () => void; duringTransient?: <T>(run: () => Promise<T>) => Promise<T> }> | null>;
}
export interface CreativeSeriesSubmissionDepsV1 {
  readonly readProject: (id: string) => Promise<import('@/lib/library/types').LibraryProject | null>;
  readonly assignmentCurrent: (id: string, digest: string, projectId: string) => Promise<boolean>;
  readonly isOpen: (projectId: string, refId: string) => boolean;
  readonly submit: (submission: import('./types').AutomationJobSubmission) => Promise<import('./database').AutomationJobSubmitResult>;
  readonly interruptUnclaimed: (jobId: string, plan: import('./types').AutomationJobPlan) => Promise<unknown>;
  readonly register: (jobId: string, execution: CreativeSeriesLiveExecutionV1) => boolean;
  readonly readComposite: (tileId: string) => Promise<{ width: number; height: number; data: Uint8Array } | null>;
  readonly deleteSnapshot: (tileId: string) => Promise<void>;
  readonly now: () => number;
  /** Current account's explicit Cloud-backup authority for a project. */
  readonly isAccountBoundBackup: (projectId: string) => boolean;
}

/** Closed values go through CC4's sole mapper, then the existing checked compiler. */
export async function creativeSeriesExecutableV1(target: Extract<CreativeSeriesTargetDecisionV1, { disposition: 'candidate' }>) {
  const [{ mapCreativeTypedCandidateV1 }, { createProjectLookExecutableRecipeV1 }] = await Promise.all([
    import('@/lib/automation/agent/creative/instrumentCatalogV1'), import('@/lib/automation/recipe/libraryVersionOutput'),
  ]);
  const nodes = mapCreativeTypedCandidateV1({ templateId: 'exposure-temperature-v1', exposureMilliEv: target.exposureMilliEv, temperaturePermille: target.temperatureOffsetPermille }, ['series-exposure', 'series-temperature']);
  if (!nodes || nodes.length !== 2 || nodes[0]?.type !== 'exposure' || nodes[1]?.type !== 'color-temperature') return null;
  const result = await createProjectLookExecutableRecipeV1({ id: 'creative-series-adaptation', name: copy.name, description: copy.description,
    loop: 'product-cleanup', tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG], steps: [
      { type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: nodes[0].params.exposure as number, blackLevel: 0 } },
      { type: 'minted-adjustment-add', op: 'color-temperature', scope: 'document', params: { temperature: nodes[1].params.temperature as number, tint: 0 } },
    ] });
  return result.status === 'accepted' ? result.executable : null;
}

/** Each factory is one explicit review gesture owner; disposing revokes every queued remainder. */
export function createCreativeSeriesSubmissionCoreV1(registry: CreativeSeriesArtifactRegistryV1, deps: CreativeSeriesSubmissionDepsV1) {
  let disposed = false; let submitted = false;
  const executions = new Set<CreativeSeriesLiveExecutionV1>();
  const dispose = () => { disposed = true; for (const execution of executions) execution.revoke(); executions.clear(); };
  return { dispose, isExecutingTarget: () => [...executions].some(execution => execution.isExecutingTarget()), async submit(input: CreativeSeriesSubmissionV1, signal: AbortSignal): Promise<CreativeSeriesSubmitResultV1> {
    if (disposed || submitted || signal.aborted) return { status: 'refused' };
    submitted = true;
    signal.addEventListener('abort', dispose, { once: true });
    let persisted = false; let submissionAttempted = false;
    try {
      const [canonical, rollout, digest] = await Promise.all([
        import('@/lib/automation/agent/creative/creativeSeriesManifest'), import('./projectLookRolloutPlan'), import('@/lib/automation/core/digest'),
      ]);
      const intent = canonical.parseCreativeSeriesIntentV1(input.intent);
      const manifest = intent && canonical.parseCreativeSeriesManifestV1(input.manifest, intent);
      const manifestDigest = manifest && intent && await canonical.digestCreativeSeriesManifestV1(manifest, intent);
      const acceptance = manifest && manifestDigest && canonical.parseCreativeSeriesAcceptanceV1(input.acceptance, manifest, manifestDigest);
      if (!intent || !manifest || !manifestDigest || !acceptance) return { status: 'refused' };
      const project = await deps.readProject(manifest.projectId);
      if (!project || project.updatedAt !== manifest.projectUpdatedAt || deps.isAccountBoundBackup(manifest.projectId)
        || !await deps.assignmentCurrent(manifest.assignmentId, manifest.assignmentDigest, manifest.projectId)) return { status: 'refused' };
      const selected = manifest.targets.filter((target): target is Extract<CreativeSeriesTargetDecisionV1, { disposition: 'candidate' }> => target.disposition === 'candidate' && acceptance.selectedTargetIds.includes(target.documentRefId));
      const approved = new Map<string, { token: object; artifact: CreativeSeriesVerifiedArtifactV1 }>();
      // Every candidate in the sheet must be a live full-size host result, even
      // when the person chooses a smaller explicit subset for this run.
      for (const target of manifest.targets) {
        const ref = project.documents.find(value => value.id === target.documentRefId);
        if (!ref || ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== target.headTileId || (ref.revisionAtAdd ?? 0) !== target.snapshotRevision) return { status: 'refused' };
        if (target.disposition !== 'candidate') continue;
        const token = input.artifacts.get(target.documentRefId); const artifact = token && registry.read(token);
        if (!token || !artifact || registry.lookup(manifest.projectId, target) !== artifact) return { status: 'refused' };
        approved.set(target.documentRefId, { token, artifact });
      }
      if (selected.some(target => deps.isOpen(project.id, target.documentRefId))) return { status: 'refused' };
      const executable = await creativeSeriesExecutableV1(selected[0]!); if (!executable) return { status: 'refused' };
      const targets = selected.map((target, ordinal) => ({ documentRefId: target.documentRefId, ordinal, headTileDocumentId: target.headTileId, versionCount: project.documents.find(ref => ref.id === target.documentRefId)?.versions?.length ?? 0 }));
      const submission = rollout.buildProjectLookRolloutSubmissionV1({ dedupeKey: `creative-series:${manifestDigest}:${acceptance.selectedTargetIds.join(':')}`, rehearsalDigest: manifestDigest,
        assignmentId: manifest.assignmentId, assignmentRecordDigest: manifest.assignmentDigest, project, canaryDocumentRefId: manifest.canaryRefId, executable, targets, excluded: [] });
      submission.plan.kind = CREATIVE_SERIES_JOB_KIND;
      submission.plan.creativeSeries = { intentJson: JSON.stringify(intent), manifestJson: JSON.stringify(manifest), acceptanceJson: JSON.stringify(acceptance), manifestDigest };
      const decoded = decodeAutomationJobPlan(submission.plan); if (!decoded) return { status: 'refused' };
      submission.plan = decoded;
      const exactPlan = JSON.stringify(decoded); const expiresAt = deps.now() + 30 * 60 * 1000;
      const remaining = [...acceptance.selectedTargetIds]; let revoked = false; let executingTarget = false;
      let createdJobId: string | null = null;
      let interruptionRequested = false;
      const interruptUnclaimed = () => {
        if (!createdJobId || interruptionRequested) return;
        interruptionRequested = true;
        // Authority is already gone. Storage failure cannot re-enable execution.
        void deps.interruptUnclaimed(createdJobId, decoded).catch(() => undefined);
      };
      const active = () => !disposed && !revoked && !signal.aborted && deps.now() < expiresAt;
      const allArtifactsLive = () => [...approved.values()].every(({ token, artifact }) => registry.read(token) === artifact);
      const execution: CreativeSeriesLiveExecutionV1 = {
        isExecutingTarget: () => executingTarget && active(),
        hasLiveGrant: () => active() && remaining.length > 0 && allArtifactsLive(),
        revoke: () => { revoked = true; remaining.length = 0; interruptUnclaimed(); },
        async prepareTarget(plan, liveProject, items, refId, basePort) {
          const refuse = () => { execution.revoke(); return null; };
          if (!active() || executingTarget || remaining[0] !== refId || JSON.stringify(plan) !== exactPlan || !allArtifactsLive() || !liveProject || deps.isAccountBoundBackup(manifest.projectId)
            || !await deps.assignmentCurrent(manifest.assignmentId, manifest.assignmentDigest, manifest.projectId)
            || !plan.projectLookRollout || rollout.assertProjectLookRolloutCurrentV1(plan.projectLookRollout, liveProject, items, deps.isAccountBoundBackup(manifest.projectId)).status !== 'current') return refuse();
          // Reparse stored evidence at consumption as well; persisted strings
          // never bypass the canonical grammar, digest, or complete membership.
          const storedIntent = canonical.parseCreativeSeriesIntentV1(JSON.parse(plan.creativeSeries!.intentJson));
          const storedManifest = storedIntent && canonical.parseCreativeSeriesManifestV1(JSON.parse(plan.creativeSeries!.manifestJson), storedIntent);
          if (!storedIntent || !storedManifest || await canonical.digestCreativeSeriesManifestV1(storedManifest, storedIntent) !== manifestDigest) return refuse();
          for (const target of manifest.targets) {
            const ref = liveProject.documents.find(value => value.id === target.documentRefId);
            const receipt = items.find(item => item.documentRefId === target.documentRefId)?.libraryVersion;
            const committed = receipt?.state === 'committed';
            if (!ref || ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== (committed ? receipt.currentTileId : target.headTileId)
              || !committed && (ref.revisionAtAdd ?? 0) !== target.snapshotRevision) return refuse();
          }
          if (deps.isOpen(manifest.projectId, refId)) return refuse();
          const target = selected.find(value => value.documentRefId === refId)!; const artifact = approved.get(refId)!.artifact;
          const targetExecutable = await creativeSeriesExecutableV1(target);
          if (!targetExecutable || !active() || !allArtifactsLive() || deps.isOpen(manifest.projectId, refId)) return refuse();
          remaining.shift();
          type Preparation = Parameters<typeof basePort.commitHead>[0]['preparation'];
          type Saved = Awaited<ReturnType<typeof basePort.captureEditableSnapshot>>;
          let preparation: Preparation | null = null; let verifiedCapture: Saved | null = null;
          let captureStarted = false; let commitSpent = false;
          const failBinding = (): never => { execution.revoke(); throw new Error(copy.bindingChanged); };
          const port = { ...basePort,
            mintTargetRestorePoint: async (request: Parameters<typeof basePort.mintTargetRestorePoint>[0]) => {
              if (preparation || !active() || !allArtifactsLive() || request.target.projectId !== manifest.projectId
                || request.target.documentRefId !== refId || request.target.expectedHeadTileDocumentId !== target.headTileId
                || request.target.expectedProjectUpdatedAt !== liveProject.updatedAt) return failBinding();
              const ownedRequest = Object.freeze({ versionId: request.versionId, target: Object.freeze({ ...request.target }) });
              const result = await basePort.mintTargetRestorePoint(ownedRequest);
              if (result.status !== 'minted') return result;
              const owned = Object.freeze({ ...result.preparation });
              if (owned.projectId !== manifest.projectId || owned.documentRefId !== refId || owned.priorTileId !== target.headTileId
                || owned.versionId !== ownedRequest.versionId || !active() || !allArtifactsLive()) return failBinding();
              preparation = owned; return { status: 'minted' as const, preparation: owned };
            },
            commitHead: async (request: Parameters<typeof basePort.commitHead>[0]) => {
              const saved = verifiedCapture;
              if (!preparation || !saved || commitSpent || !active() || !allArtifactsLive()
                || JSON.stringify(request.preparation) !== JSON.stringify(preparation)
                || Object.keys(request.next).some(key => !['tileDocumentId', 'estimatedBytes', 'fidelity'].includes(key))
                || request.next.tileDocumentId !== saved.tileDocumentId || request.next.estimatedBytes !== saved.estimatedBytes || request.next.fidelity !== saved.fidelity) return failBinding();
              commitSpent = true; verifiedCapture = null;
              return basePort.commitHead({ preparation, next: saved });
            },
            captureEditableSnapshot: async () => {
              if (!preparation || captureStarted || commitSpent || !active() || !allArtifactsLive()) return failBinding();
              captureStarted = true;
              const captured = await basePort.captureEditableSnapshot();
              // Copy scalars before any await. Neither callback-owned mutable
              // objects nor caller substitutions can redirect the verified tile.
              const saved = Object.freeze({ tileDocumentId: captured.tileDocumentId, estimatedBytes: captured.estimatedBytes, fidelity: captured.fidelity });
              let verified = false;
              try {
                if (typeof saved.tileDocumentId !== 'string' || !saved.tileDocumentId.length || saved.fidelity !== 'editable'
                  || !Number.isSafeInteger(saved.estimatedBytes) || saved.estimatedBytes < 0) return failBinding();
                const output = await deps.readComposite(saved.tileDocumentId);
                if (!output || output.width !== artifact.width || output.height !== artifact.height || output.data.length !== artifact.width * artifact.height * 4) throw new Error(copy.dimensionsChanged);
                const outputDigest = await digest.sha256Bytes(output.data, { domain: 'creative-series-output-rgba-v1' });
                if (outputDigest !== artifact.outputPixelDigest || !active() || !allArtifactsLive()) throw new Error(copy.outputChanged);
                verifiedCapture = saved; verified = true; return saved;
              } finally { if (!verified) { execution.revoke(); await deps.deleteSnapshot(saved.tileDocumentId); } }
            },
          };
          executingTarget = true;
          return { executable: targetExecutable, port, finish: () => { executingTarget = false; } };
        },
      };
      if (!active() || !allArtifactsLive()) return { status: 'refused' };
      submissionAttempted = true;
      const result = await deps.submit(submission); persisted = result.status === 'created';
      if (result.status === 'created') createdJobId = result.job.id;
      if (result.status !== 'created' || !active() || !allArtifactsLive()) { execution.revoke(); return { status: persisted ? 'uncertain' : 'refused' }; }
      executions.add(execution);
      if (!deps.register(result.job.id, execution)) { execution.revoke(); return { status: 'uncertain' }; }
      return { status: 'submitted', jobId: result.job.id };
    } catch { return { status: submissionAttempted ? 'uncertain' : 'refused' }; }
  } };
}
