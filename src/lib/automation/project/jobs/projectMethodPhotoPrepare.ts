import { LocalMethodPhotoAnalysis, methodRequiresSubject, type PreparedClassicalReader } from '@/lib/automation/generalImage/methodLocalSubject';
import { resolveMethodSubject, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { LocalMethodCapabilitySessionHandle, LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { unpackPreparedProjectClassical } from '@/lib/library/projectPhotoPrepClassical';
import { readVerifiedPhotoPrepClassical, type ProjectPhotoPrepLocator } from '@/lib/library/projectPhotoPrepStore';
import { readShownOutline } from '@/lib/library/shownOutlineStore';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import type { ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome, ProjectMethodWorkerTask } from './projectMethodBatchProtocol';
import { encodeHeldPicture, encodeStoredCandidate } from './projectMethodCandidateCodec';
import { createMethodCandidateRecord, validateMethodCandidate } from './projectMethodCandidate';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItemWithContext } from './projectMethodPrepareItem';
import { ProjectMethodSourceError, type ProjectMethodSourceInput } from './projectMethodSourceReader';
import { projectMethodSource } from './projectMethodTypes';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import { shownOutlineEvidence } from './shownOutlineEvidence';
import type { AutomationJobPlan } from './types';

type ProjectMethodParsedPlan = Awaited<ReturnType<typeof readProjectMethodPlan>>;
type ObjectModelOpener = NonNullable<NonNullable<Parameters<typeof resolveMethodSubject>[2]>['getObjectModel']>;
export type ProjectMethodPhotoTask = Extract<ProjectMethodWorkerTask, { kind: 'prepare' }>;

/** What the per-photo procedure needs from where it runs; the worker builds these from its request proxies. */
export interface ProjectMethodPhotoServices {
  /**
   * Read again at each step, not once: a `configure` message can replace the worker's job between awaits, and the
   * procedure keeps reading whichever job is current, as it did when it lived in the worker file.
   */
  readonly config: () => ProjectMethodWorkerConfig | null;
  readonly readPlan: (plan: AutomationJobPlan) => Promise<ProjectMethodParsedPlan>;
  readonly readPixels: (source: ProjectMethodSourceInput, options: {
    readonly expectedFileDigest?: string;
    readonly maxPixels?: number;
  }) => Promise<LocalMethodSource>;
  readonly capabilitySessions: (summaries: ProjectMethodWorkerConfig['capabilitySummaries']) => Map<string, LocalMethodCapabilitySessionHandle>;
  readonly segmenter?: MethodSamPort;
  readonly readClassical?: (expected: MethodSampleWitness, source: LocalMethodSource) => PreparedClassicalReader | undefined;
  /**
   * Replaces the procedure's own subject step (`resolveMethodSubject` over the services above) for every photo: the
   * host's subject port, or `null` for none, as a host without workers has always run. A worker never sets it.
   */
  readonly subjectEvidence?: ((photo: LocalMethodSource, readClassical: PreparedClassicalReader | undefined)
    => Promise<LocalMethodSource['evidence']>) | null;
  readonly getObjectModel: ObjectModelOpener;
  /**
   * Wait for a timer between compression slices, for a host that runs this on the page's own thread; a worker leaves it
   * unset (no waits). It changes only when the work runs, never the bytes.
   */
  readonly yieldBetweenSlices?: boolean;
  /** Called once the photo no longer needs the shared services (SAM, model, capabilities), before packing. */
  readonly portsDone: () => void;
  readonly assertActive: () => void;
}

/** The cached-matte reader for a photo whose prepared matte is stored under `locator`. */
export function projectMethodCachedClassicalReader(locator: ProjectPhotoPrepLocator, expected: MethodSampleWitness,
  source: LocalMethodSource): PreparedClassicalReader {
  return async (pixelDigest, anchorClipped) => {
    // prepareProjectMethodItem proves the full live witness before either subject path can ask for a matte.
    if (pixelDigest !== expected.pixelDigest) return undefined;
    return measureProjectMethodTiming('prepare.cached-classical', async () => {
      const cached = await readVerifiedPhotoPrepClassical(locator, expected);
      const result = unpackPreparedProjectClassical(cached, source, anchorClipped);
      if (result) markProjectMethodTiming('prepare.cached-classical-hit');
      return result;
    });
  };
}

/**
 * One photo of a project look run: check the target, read its pixels, prepare it, then pack, check and compress the
 * candidate. Writes nothing; the caller stores the outcome.
 */
export async function prepareProjectMethodPhoto(task: ProjectMethodPhotoTask, services: ProjectMethodPhotoServices): Promise<ProjectMethodWorkerOutcome> {
  const config = (): ProjectMethodWorkerConfig => {
    const current = services.config();
    if (!current) throw new Error('The method worker has no job.');
    return current;
  };
  const planSource = config().plan;
  const parsedPlan = await services.readPlan(planSource);
  const { scope, version, proof } = parsedPlan;
  const target = scope.targets[task.ordinal];
  if (!target || target.documentRefId !== task.source.id) throw new Error('The method worker target is invalid.');
  const expected = projectMethodSource(target);
  let source: LocalMethodSource;
  try {
    source = await measureProjectMethodTiming('prepare.source-read', () => services.readPixels(task.source, {
      expectedFileDigest: expected.originalByteDigest,
      ...(task.source.kind === 'snapshot' ? { maxPixels: expected.width * expected.height } : {}),
    }));
  } catch (error) {
    if (!(error instanceof ProjectMethodSourceError && error.message === 'project-photo-changed')) {
      return { kind: 'skip', reason: COPY.unavailableSource };
    }
    // A changed linked file stops at its byte digest, before any decode; its note gives the size the plan recorded.
    return config().photoContext === true
      ? { kind: 'skip', reason: COPY.staleSource, context: { nativeWidth: expected.width, nativeHeight: expected.height, holdReason: COPY.staleSource } }
      : { kind: 'skip', reason: COPY.staleSource };
  }

  const job = config();
  const capabilitySessions = services.capabilitySessions(job.capabilitySummaries);
  const { segmenter } = services;
  const definition = version.definition;
  const artifact = definition.schema === 'general-image-method-v6' ? definition.artifact : null;
  const readClassical = services.readClassical?.(expected, source);
  const photoAnalysis = new LocalMethodPhotoAnalysis(expected);
  const hostSubject = services.subjectEvidence;
  // A person who showed this photo's outline is not asked again: it stands before every route that would look for one.
  const { target: planTarget } = job.plan;
  const shown = artifact && planTarget.kind === 'project' && methodRequiresSubject(artifact)
    ? await readShownOutline({ projectId: planTarget.projectId, projectCreatedAt: scope.projectCreatedAt, photoId: target.documentRefId }, expected) : null;
  const subjectEvidence = shown ? async (photo: typeof source) => shownOutlineEvidence(photo, expected.pixelDigest, shown)
    : hostSubject !== undefined ? hostSubject ? (photo: typeof source) => hostSubject(photo, readClassical) : undefined
    : job.useBrowserSubject && artifact && methodRequiresSubject(artifact)
    ? async (photo: typeof source) => (await resolveMethodSubject(artifact, photo, {
      capabilitySessions, segmenter, readClassical, photoAnalysis, getObjectModel: services.getObjectModel,
    })).evidence : undefined;
  const { prepared, context } = await prepareProjectMethodItemWithContext({ source, expected, definition, parameters: proof.parameters,
    ...(task.source.kind === 'handle' && task.source.folder ? { folder: task.source.folder } : {}),
    markSet: job.markSet, subjectEvidence,
    assertActive: services.assertActive, reviewDraft: job.reviewDrafts,
    runOptions: { capabilitySessions, readClassical, photoAnalysis } }, job.photoContext === true);
  services.portsDone();
  if (prepared.kind === 'skip') {
    const { picture, ...held } = prepared;
    // The hold stands without its picture: one that cannot be compressed is left out.
    const heldPicture = picture && await encodeHeldPicture(picture, { yieldBetweenSlices: services.yieldBetweenSlices ?? false }).catch(() => undefined);
    return { ...held, ...(heldPicture ? { heldPicture } : {}), ...(context ? { context } : {}) };
  }
  if (prepared.kind !== 'passed') return prepared;
  try {
    const { jobId, plan: expectedPlan } = config();
    const record = await measureProjectMethodTiming('prepare.pack-candidate',
      () => createMethodCandidateRecord(jobId, task.ordinal, prepared.result, undefined, projectMethodTargetHead(target), true));
    // The parsed plan is reused, not re-read; the planes are hashed again because they are mutable.
    if (!await measureProjectMethodTiming('prepare.check-candidate', () => validateMethodCandidate(expectedPlan, record, {
      ...(expectedPlan === planSource ? { parsedPlan } : {}),
    }))) {
      return { kind: 'skip', reason: COPY.storageRefused };
    }
    // Compress here; a compression failure refuses the photo like any other packing failure.
    const stored = await measureProjectMethodTiming('prepare.encode-candidate',
      () => encodeStoredCandidate(record, { yieldBetweenSlices: services.yieldBetweenSlices ?? false }));
    return { kind: 'candidate', record, stored, ...(context ? { context } : {}) };
  } catch {
    return { kind: 'skip', reason: COPY.storageRefused };
  }
}
