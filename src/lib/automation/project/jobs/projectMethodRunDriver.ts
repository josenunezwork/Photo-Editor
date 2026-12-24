import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { LocalMethodCapabilitySessionHandle, LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectPhotoPrepLocator } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryProject } from '@/lib/library/types';
import type { OpenObjectSegmentation } from '@/lib/segmentation/objectSegmentationPort';
import type { ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome } from './projectMethodBatchProtocol';
import type { ProjectMethodExecutionPorts, ProjectMethodSubjectEvidenceOptions } from './projectMethodExecutor';
import { readProjectMethodPlan } from './projectMethodPlan';
import { ProjectMethodSourceError, type ProjectMethodSourceInput } from './projectMethodSourceReader';

/** What the run resolved on the page for one photo before handing it to a driver. */
export interface ProjectMethodDriverInput {
  /** The project the run read when it started; page-side only, the pool never sends it to a worker. */
  readonly project: LibraryProject;
  readonly source: ProjectMethodSourceInput;
  /** The page's paired SAM connection, when the plan may use it. */
  readonly sam: MethodSamPort | undefined;
  readonly capabilitySessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  /** Where this photo's cached matte is stored, when the project has one. */
  readonly preparedPhoto: ProjectPhotoPrepLocator | undefined;
  readonly openModel: OpenObjectSegmentation | undefined;
  /** How long the photo may run silent; a driver that cannot end its own work ignores it. */
  readonly deadlineMs: number;
}

/**
 * Where one photo's outcome is made. A driver never writes to the job: every stored write for an outcome goes through
 * projectMethodRunCommit, so a rule written there holds for every driver.
 */
export interface ProjectMethodPhotoDriver {
  /** Photos made at once. */
  readonly width: number;
  /**
   * Photos the ordered window may start beyond `width` while earlier ones wait for their commit. 0 means photo N+1 is
   * not started before N is stored.
   */
  readonly lookAhead: number;
  /** `onRetry` hears each photo once, when its second attempt has started, so the run can save it. */
  configure(config: ProjectMethodWorkerConfig, startOrdinal: number, onRetry?: (ordinal: number) => void): void;
  prepare(ordinal: number, input: ProjectMethodDriverInput): Promise<ProjectMethodWorkerOutcome>;
  /** The photo gives its turn at the shared services up before it is stored. Absent where nothing is made beside it. */
  releasePorts?(ordinal: number): void;
  dropIdleWorkers?(): void;
  /** The photo is stored; the shared services may go to the next one. */
  completePorts(ordinal: number): void;
  dispose(reason?: unknown): void;
}

/** The host's own services for a run whose photos are made on this thread (no `Worker` or `OffscreenCanvas`). */
export interface ProjectMethodInThreadServices {
  readonly readSource: ProjectMethodExecutionPorts['readSource'];
  /** The subject port the run chose for its scope (none for an offline-only look). */
  readonly subjectEvidence?: (photo: LocalMethodSource, signal: AbortSignal | undefined,
    options?: ProjectMethodSubjectEvidenceOptions) => Promise<LocalMethodSource['evidence']>;
  readonly projectPhotoPrepReader?: ProjectMethodExecutionPorts['projectPhotoPrepReader'];
  readonly assertActive: () => void;
}

/**
 * The driver for a host without workers: the same per-photo procedure the worker runs, one photo at a time on this
 * thread, with the host's own ports for pixels, the subject and the cached matte. It differs from the pool in what it
 * cannot do: no watchdog (a thread cannot end its own work, so a hung photo hangs the run) and no pool progress.
 * A photo that throws is retried once by the run's window, as a worker's is, and `onRetry` hears it.
 */
export function createInThreadProjectMethodDriver(services: ProjectMethodInThreadServices, signal?: AbortSignal): ProjectMethodPhotoDriver {
  let config = null as ProjectMethodWorkerConfig | null;
  let plan = null as Awaited<ReturnType<typeof readProjectMethodPlan>> | null;
  let onRetry: ((ordinal: number) => void) | undefined;
  let disposed = false;
  const failed = new Set<number>();
  const retried = new Set<number>();
  const assertActive = () => { services.assertActive(); signal?.throwIfAborted(); };
  return {
    width: 1,
    lookAhead: 0,
    configure(next, _startOrdinal, retry) {
      config = next;
      plan = null;
      onRetry = retry;
    },
    async prepare(ordinal, { project, source: input, capabilitySessions }) {
      if (disposed) throw signal?.reason ?? new Error('The method run has stopped.');
      if (failed.delete(ordinal) && !retried.has(ordinal)) {
        retried.add(ordinal);
        onRetry?.(ordinal);
      }
      const { readSource, subjectEvidence, projectPhotoPrepReader } = services;
      try {
        // Loaded here, not with the runner: only a host without workers needs the procedure on the page.
        const { prepareProjectMethodPhoto } = await import('./projectMethodPhotoPrepare');
        return await prepareProjectMethodPhoto({ kind: 'prepare', source: input, ordinal, usePairedSam: false }, {
          config: () => config,
          readPlan: async planSource => plan ??= await readProjectMethodPlan(planSource),
          // The host's port decodes the photo; the worker's read contract is then applied to what it read, so a changed
          // linked file or an oversized snapshot is labelled as a worker labels it.
          async readPixels(source, { expectedFileDigest, maxPixels }) {
            const read = await readSource(project, source.id);
            if (source.kind === 'handle' && expectedFileDigest !== undefined && read.originalByteDigest !== expectedFileDigest) {
              throw new ProjectMethodSourceError('source-unavailable', 'project-photo-changed');
            }
            if (maxPixels !== undefined && read.width * read.height > maxPixels) {
              throw new ProjectMethodSourceError('unsupported-source-intake', 'project-photo-decode-limit');
            }
            return read;
          },
          capabilitySessions: () => new Map(capabilitySessions),
          ...(projectPhotoPrepReader ? {
            readClassical: (expected, source) => projectPhotoPrepReader(project, input.id, source, expected, signal),
          } : {}),
          // The host's subject port, or none: never the worker's own subject step.
          subjectEvidence: subjectEvidence ? (photo, readClassical) => {
            const options = capabilitySessions.size > 0 || readClassical
              ? { ...(capabilitySessions.size > 0 ? { capabilitySessions } : {}), ...(readClassical ? { readClassical } : {}) }
              : undefined;
            return options ? subjectEvidence(photo, signal, options) : subjectEvidence(photo, signal);
          } : null,
          getObjectModel: async () => { throw new Error('Local object segmentation is unavailable.'); },
          // This is the page's own thread: compression yields between slices, as staging's own compression does.
          yieldBetweenSlices: true,
          portsDone: () => undefined,
          assertActive,
        });
      } catch (error) {
        failed.add(ordinal);
        throw error;
      }
    },
    completePorts: ordinal => { failed.delete(ordinal); },
    dispose() { disposed = true; },
  };
}
