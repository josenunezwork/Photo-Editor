import { useEffect, useMemo, useRef, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { beginQuickLookFullSizeRead } from '@/ui/projects/page-frame/quickLookFullSize';
import { projectReadyDraftKey } from '@/ui/projects/useProjectPhotoLookStates';

/** Which unkept result the photo's tile shows, by the tile's own rules: a Look run's, or an Ask set's draft. */
export interface QuickLookResultSource {
  readonly fromRun?: boolean;
  readonly askUrl?: string | null;
}

/** An unkept result as Quick Look draws it. `fullSize`: these are its own pixels, so Actual Size is true of them. */
export type QuickLookResult = { readonly image: ImageData; readonly url?: undefined; readonly fullSize: boolean }
  | { readonly url: string; readonly image?: undefined; readonly fullSize: false };

const pixels = ({ rgba, width, height }: { readonly rgba: Uint8Array; readonly width: number; readonly height: number }) =>
  new ImageData(new Uint8ClampedArray(rgba), width, height);

/** The draft a run stored for one photo, or null when it has none. A run that made no small drafts stored the result itself. */
async function storedResult(jobId: string, ordinal: number): Promise<QuickLookResult | null> {
  const record = await automationJobsDatabase.readMethodCandidate(jobId, ordinal);
  return record ? { image: pixels(record.candidate.preview), fullSize: !record.candidate.deferredRaster } : null;
}

/** The run's full-size preparation Review's inspector uses, made once and shared while the arrows walk one run's photos. */
interface OpenRasters { readonly jobId: string; readonly ready: Promise<ProjectMethodReviewRasters | null> }
function openRasters(jobId: string): OpenRasters {
  const job = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
  return { jobId, ready: job ? import('@/ui/projects/first-row/walkRasters').then(module => module.loadWalkRasters(job)) : Promise.resolve(null) };
}
const closeRasters = (open: OpenRasters | null) => { void open?.ready.then(rasters => rasters?.dispose(), () => undefined); };

/**
 * The unkept result Quick Look shows instead of the stored photo: the small draft the run stored, at once, then the
 * same result at full size. `reading` until the draft is in, so the photo never flashes up in the result's place;
 * null when there is no result to show. Nothing is written.
 */
export function useQuickLookResult(projectId: string, photoId: string, { fromRun = false, askUrl = null }: QuickLookResultSource): QuickLookResult | 'reading' | null {
  const key = useAutomationJobsStore(state => fromRun && !askUrl ? projectReadyDraftKey(state.jobs, projectId, photoId) : null);
  const [read, setRead] = useState<{ readonly key: string; readonly result: QuickLookResult | null } | null>(null);
  const rasters = useRef<OpenRasters | null>(null);
  useEffect(() => {
    if (!key) return;
    const [jobId, ordinalText] = key.split('\u0000') as [string, string];
    const ordinal = Number(ordinalText);
    let active = true;
    let leave: (() => void) | null = null;
    const drawFullSize = async () => {
      if (rasters.current?.jobId !== jobId) { closeRasters(rasters.current); rasters.current = openRasters(jobId); }
      const end = beginQuickLookFullSizeRead();
      leave = end;
      try {
        const open = await rasters.current.ready;
        if (!active || !open) return;
        // Stepping on gives this photo up, so the next one is not kept waiting behind it.
        leave = () => { open.release(ordinal); end(); };
        const inspected = await open.inspect(ordinal);
        if (active && inspected?.result.kind === 'full') setRead({ key, result: { image: pixels(inspected.result.record.candidate.preview), fullSize: true } });
      } finally {
        leave = null;
        end();
      }
    };
    void storedResult(jobId, ordinal).catch(() => null).then(async result => {
      if (!active) return;
      setRead({ key, result });
      if (result && !result.fullSize) await drawFullSize();
    }).catch(() => undefined); // The small draft stays on screen.
    return () => { active = false; leave?.(); };
  }, [key]);
  useEffect(() => () => { closeRasters(rasters.current); rasters.current = null; }, []);
  const askResult = useMemo<QuickLookResult | null>(() => askUrl ? { url: askUrl, fullSize: false } : null, [askUrl]);
  if (askResult) return askResult;
  if (!key) return null;
  return read?.key === key ? read.result : 'reading';
}
