import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { IconButton } from '@/ui/primitives/IconButton';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip, TooltipProvider } from '@/ui/primitives/Tooltip';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { CATALOGUE_LOOK_PROPOSAL_COPY as LOOK_COPY } from '@/ui/projects/catalogue-flow/catalogueLookProposalCopy';
import { useObjectModelDownload } from '@/ui/projects/catalogue-flow/useObjectModelDownload';
import type { ProjectSampleTrial } from './projectMethodFlow';
import type { HandBuiltMethodSettings } from './projectMethodHandBuilt';
import type { ProjectMethodLivePreview } from './projectMethodLivePreview';
import { hasNativeSamplePixels, ProjectMethodSampleInspector } from './ProjectMethodSampleInspector';
import { PROJECT_METHOD_STUDIO_COPY as COPY } from './projectMethodStudioCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT } from './projectMethodInspectorCopy';
import { downscaleRgba, RgbaView } from './RgbaView';

/** Settings must hold still this long before the active sample is rendered again. */
export const PROJECT_METHOD_LIVE_PREVIEW_DEBOUNCE_MS = 250;
const STAGE_EDGE = 760;
// The pairs' language (ProjectMethodComparison): a square frame on the panel tone, `bg-inset` only behind the picture.
const OVERLAY = 'bg-[var(--bg-floating)] backdrop-blur-sm';
const THUMB = 'focus-ring relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-inset transition-shadow duration-150 ease-pro hover:ring-1 hover:ring-border aria-pressed:ring-2 aria-pressed:ring-accent';

interface Request { readonly settings: HandBuiltMethodSettings; readonly refId: string }

function trialCandidate(trial: ProjectSampleTrial | null) {
  const result = trial?.trial?.result;
  return result?.status === 'checks-passed' ? result.candidate : result?.draft ?? null;
}

/**
 * The right pane of the Look settings: the chosen samples as a thumbnail strip and one large Before/After of the active sample,
 * re-rendered on this device after the settings hold still. At most one render runs at a time; a newer request aborts
 * the one in flight and runs when it returns. The stage offers no decision: accepting samples, saving and running stay
 * with Try on samples.
 */
export function ProjectMethodLiveStage({ settings, samples, documents, preview, disabled }: {
  readonly settings: HandBuiltMethodSettings;
  readonly samples: readonly string[];
  readonly documents: ReadonlyMap<string, LibraryDocumentRef>;
  readonly preview: ProjectMethodLivePreview;
  readonly disabled?: boolean;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const active = chosen && samples.includes(chosen) ? chosen : samples[0] ?? null;
  const [shown, setShown] = useState<{ readonly refId: string; readonly trial: ProjectSampleTrial | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [side, setSide] = useState<'before' | 'after'>('after');
  const [inspecting, setInspecting] = useState(false);
  const inspectOpener = useRef<HTMLButtonElement | null>(null);
  const run = useRef<{ controller: AbortController; done: Promise<void> } | null>(null);
  const latest = useRef(preview);
  latest.current = preview;
  // The dialog builds a new settings object on every render; only a change in content starts a render.
  const settingsKey = JSON.stringify(settings);
  const latestSettings = useRef(settings);
  latestSettings.current = settings;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; run.current?.controller.abort(); };
  }, []);

  useEffect(() => {
    if (disabled || !active) return;
    const request: Request = { settings: latestSettings.current, refId: active };
    const timer = setTimeout(() => {
      const previous = run.current;
      previous?.controller.abort();
      const controller = new AbortController();
      const done = (async () => {
        // One render at a time: an aborted render may still be computing, so wait for it to return first.
        await previous?.done;
        if (controller.signal.aborted || !live.current) return;
        setBusy(true);
        let trial: ProjectSampleTrial | null = null;
        try { trial = await latest.current(request.settings, request.refId, controller.signal); } catch { trial = null; }
        if (controller.signal.aborted || !live.current) return;
        setShown({ refId: request.refId, trial });
        setBusy(false);
      })();
      run.current = { controller, done };
    }, PROJECT_METHOD_LIVE_PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [settingsKey, active, disabled, preview]);

  const current = shown && shown.refId === active ? shown.trial : null;
  const candidate = trialCandidate(current);
  const pixels = useMemo(() => candidate ? {
    before: downscaleRgba(candidate.source, STAGE_EDGE),
    after: downscaleRgba(candidate.preview, STAGE_EDGE),
  } : null, [candidate]);
  const inspectable = candidate && current?.trial?.result.status === 'checks-passed' && hasNativeSamplePixels(candidate) ? candidate : null;
  const title = active ? documents.get(active)?.title ?? active : '';
  // The first preview on a device waits on the look model's one-time download; say so instead of a bare "Updating".
  const modelDownload = useObjectModelDownload();
  const status = busy ? (modelDownload ? LOOK_COPY.downloadingModel(modelDownload) : COPY.updating) : shown && shown.refId === active && !candidate ? (current?.reason ?? COPY.unavailable) : null;
  const noteId = useId();

  // No section box: a Meta label whose sentence ("nothing is saved") is its tooltip and the stage's description.
  return <section aria-describedby={noteId} aria-labelledby="project-method-live-stage" className="grid min-w-0 content-start gap-2" data-project-method-live-stage="true">
    <TooltipProvider>
      <Tooltip content={COPY.note} side="bottom">
        <h3 className="w-fit text-[11px] font-normal text-secondary" id="project-method-live-stage">{COPY.title}</h3>
      </Tooltip>
    </TooltipProvider>
    <p className="sr-only" id={noteId}>{COPY.note}</p>
    <div aria-label={COPY.samples} className="flex flex-wrap gap-2" role="group">
      {samples.map(id => {
        const ref = documents.get(id);
        const name = ref?.title ?? id;
        return <button aria-label={name} aria-pressed={id === active} className={THUMB} data-project-method-live-sample={id} key={id}
          onClick={() => setChosen(id)} title={name} type="button">
          <LibraryThumbnailImage className="max-h-full max-w-full object-contain" fallback={null} value={ref?.thumbnail}
            wrapperClassName="flex h-full w-full items-center justify-center" />
        </button>;
      })}
    </div>
    <div className={`relative flex aspect-square w-full min-w-0 items-center justify-center overflow-hidden rounded-lg${pixels ? '' : ' bg-inset'}`}
      data-project-method-live-frame="true">
      {pixels ? <RgbaView className="max-h-full max-w-full bg-inset" fit
        label={COPY.imageLabel(title, side === 'after' ? COPY.after : COPY.before)} pixels={side === 'after' ? pixels.after : pixels.before} />
        : <span className="px-3 text-center text-[11px] text-secondary">{status ?? COPY.waiting}</span>}
      {pixels ? <div className="absolute left-2 top-2">
        <ToggleGroup items={[{ value: 'before', label: COPY.before }, { value: 'after', label: COPY.after }]} label={COPY.side}
          onValueChange={next => setSide(next as 'before' | 'after')} value={side} />
      </div> : null}
      {/* A native title, as on the pairs: the inspect corner needs no tooltip provider of its own. */}
      {inspectable ? <IconButton className={`absolute right-2 top-2 ${OVERLAY}`} label={INSPECT.inspect}
        onClick={event => { inspectOpener.current = event.currentTarget; setInspecting(true); }} size="sm" title={INSPECT.inspect}>
        <Maximize2 aria-hidden="true" size={14} />
      </IconButton> : null}
    </div>
    <p aria-live="polite" className="min-h-4 text-[11px] text-secondary" data-project-method-live-status="true">{pixels ? status ?? '' : ''}</p>
    {inspecting && inspectable ? <ProjectMethodSampleInspector candidate={inspectable} onClose={() => setInspecting(false)}
      returnFocus={() => inspectOpener.current?.isConnected ? inspectOpener.current : null} title={title} /> : null}
  </section>;
}
