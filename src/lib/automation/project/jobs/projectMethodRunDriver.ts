import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectPhotoPrepLocator } from '@/lib/library/projectPhotoPrepStore';
import type { OpenObjectSegmentation } from '@/lib/segmentation/objectSegmentationPort';
import type { ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome } from './projectMethodBatchProtocol';
import type { ProjectMethodSourceInput } from './projectMethodSourceReader';

/** What the run resolved on the page for one photo before handing it to a driver. */
export interface ProjectMethodDriverInput {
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
  /** The photo is stored; the shared services may go to the next one. */
  completePorts(ordinal: number): void;
  dispose(reason?: unknown): void;
}
