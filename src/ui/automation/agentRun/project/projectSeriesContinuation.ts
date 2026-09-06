import type { CreativeSeriesAcceptanceV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { prepareProjectSeriesV1, type ProjectSeriesPreparationInputV1 } from '@/lib/automation/agent/project/projectSeriesAdaptation';
import { createCreativeSeriesRenderHostV1, createCreativeSeriesSubmissionHostV1 } from './creativeSeriesRenderHost';

export interface ProjectSeriesContinuationInputV1 {
  readonly sourceJobId: string;
  readonly preparation: ProjectSeriesPreparationInputV1;
  readonly titles: ReadonlyMap<string, string>;
  /** Fresh strict source-job, assignment, anchor and remaining-head verification. Never an execution grant. */
  readonly isCurrent: () => Promise<boolean>;
}

/** New preparation only: the old job and its grant are never resumed. */
export async function prepareProjectSeriesContinuationV1(input: ProjectSeriesContinuationInputV1, signal: AbortSignal) {
  if (!input.sourceJobId || signal.aborted || !await input.isCurrent() || signal.aborted) return null;
  const render = createCreativeSeriesRenderHostV1();
  const submission = createCreativeSeriesSubmissionHostV1(render.registry);
  let prepared: Awaited<ReturnType<typeof prepareProjectSeriesV1>> = null;
  let released = false;
  const release = () => {
    if (released) return;
    released = true; signal.removeEventListener('abort', release);
    prepared?.release(); render.port.dispose(); submission.dispose();
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    prepared = await prepareProjectSeriesV1(input.preparation, render.port, signal);
    if (!prepared || signal.aborted || !await input.isCurrent() || signal.aborted || released) { if (released) prepared?.release(); else release(); return null; }
    const displayed = prepared;
    return {
      prepared: displayed, intent: input.preparation.intent, titles: input.titles, release,
      async accept(acceptance: CreativeSeriesAcceptanceV1, acceptanceSignal: AbortSignal): Promise<'submitted' | 'refused' | 'uncertain'> {
        if (released || signal.aborted || acceptanceSignal.aborted || !await input.isCurrent() || signal.aborted || acceptanceSignal.aborted) return 'refused';
        const result = await submission.submit({ intent: input.preparation.intent, manifest: displayed.manifest, acceptance, artifacts: displayed.artifacts }, acceptanceSignal);
        return result.status;
      },
    };
  } catch { release(); return null; }
}
