import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import type { LibraryProject } from '@/lib/library/types';
import { handBuiltMethodVersion, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { tryProjectMethodOnSamples, type ProjectMethodSourceReader, type ProjectSampleTrial } from './projectMethodFlow';

export type ProjectMethodLivePreview = (settings: HandBuiltMethodSettings, refId: string, signal: AbortSignal) => Promise<ProjectSampleTrial | null>;

/**
 * Renders one sample with the settings on screen, on this device. A preview is read-only: it builds an unsaved Look,
 * runs it on one photo and returns the result. It never accepts a sample, proves or saves a Look, queues a run,
 * keeps a result or writes History, and it never learns brand marks (that pass takes seconds); it reuses the mark set
 * the dialog already holds, or none.
 */
export function createProjectMethodLivePreview(project: LibraryProject, readSource: ProjectMethodSourceReader,
  subjectEvidence: ProjectMethodExecutionPorts['subjectEvidence'], markSet: BrandMarkSet | null): ProjectMethodLivePreview {
  // The active sample's decoded source is kept so moving a slider does not read and decode the photo again.
  let cached: { readonly refId: string; readonly source: Promise<LocalMethodSource> } | null = null;
  const cachedReader: ProjectMethodSourceReader = (owner, refId) => {
    if (cached?.refId !== refId) {
      const source = readSource(owner, refId);
      cached = { refId, source };
      source.catch(() => { if (cached?.source === source) cached = null; });
    }
    return cached.source;
  };
  return async (settings, refId, signal) => {
    const version = await handBuiltMethodVersion({ ...settings, name: settings.name.trim() || 'Preview' });
    if (signal.aborted) return null;
    const [trial] = await tryProjectMethodOnSamples(project, version, {}, [refId], cachedReader, undefined, signal, subjectEvidence, markSet);
    return signal.aborted ? null : trial ?? null;
  };
}
