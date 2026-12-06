import { useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectSampleTrial } from './projectMethodFlow';
import type { HandBuiltMethodSettings } from './projectMethodHandBuilt';
import type { ProjectMethodLivePreview } from './projectMethodLivePreview';
import { hasNativeSamplePixels, ProjectMethodSampleInspector } from './ProjectMethodSampleInspector';
import { PROJECT_METHOD_STUDIO_COPY as COPY } from './projectMethodStudioCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT } from './projectMethodInspectorCopy';
import { BUTTON, SECTION, TOGGLE } from './projectMethodsStyles';
import { downscaleRgba, RgbaView } from './RgbaView';

/** Settings must hold still this long before the active sample is rendered again. */
export const PROJECT_METHOD_LIVE_PREVIEW_DEBOUNCE_MS = 250;
const STAGE_EDGE = 760;

interface Request { readonly settings: HandBuiltMethodSettings; readonly refId: string }

function trialCandidate(trial: ProjectSampleTrial | null) {
  const result = trial?.trial?.result;
  return result?.status === 'checks-passed' ? result.candidate : result?.draft ?? null;
}

/**
 * The right pane of the Look settings: the chosen samples as pills and one large Before/After of the active sample,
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
  const status = busy ? COPY.updating : shown && shown.refId === active && !candidate ? (current?.reason ?? COPY.unavailable) : null;

  return <section aria-labelledby="project-method-live-stage" className={`${SECTION} content-start`} data-project-method-live-stage="true">
    <div className="grid gap-0.5">
      <h3 className="text-[13px] font-semibold text-primary" id="project-method-live-stage">{COPY.title}</h3>
      <p className="text-[11px] text-secondary">{COPY.note}</p>
    </div>
    <div aria-label={COPY.samples} className="flex flex-wrap gap-1.5" role="group">
      {samples.map(id => <button aria-pressed={id === active} className={`${TOGGLE} min-h-7 max-w-[11rem] px-2 text-[11px]`} key={id}
        onClick={() => setChosen(id)} type="button"><span className="truncate">{documents.get(id)?.title ?? id}</span></button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <div aria-label={COPY.side} className="flex items-center gap-1" role="group">
        {(['after', 'before'] as const).map(value => <button aria-pressed={side === value} className={`${TOGGLE} min-h-7 px-2 text-[11px]`} key={value}
          onClick={() => setSide(value)} type="button">{value === 'after' ? COPY.after : COPY.before}</button>)}
      </div>
      {inspectable ? <button className={`${BUTTON} min-h-7 px-2 text-[11px]`} onClick={event => { inspectOpener.current = event.currentTarget; setInspecting(true); }}
        type="button">{INSPECT.inspect}</button> : null}
    </div>
    <div className="relative flex h-[380px] items-center justify-center overflow-hidden rounded border border-border bg-input" data-project-method-live-frame="true">
      {pixels ? <RgbaView className="absolute inset-0 m-auto h-full w-full object-contain"
        label={COPY.imageLabel(title, side === 'after' ? COPY.after : COPY.before)} pixels={side === 'after' ? pixels.after : pixels.before} />
        : <span className="px-3 text-center text-[11px] text-secondary">{status ?? COPY.waiting}</span>}
    </div>
    <p aria-live="polite" className="min-h-4 text-[11px] text-secondary" data-project-method-live-status="true">{pixels ? status ?? '' : ''}</p>
    {inspecting && inspectable ? <ProjectMethodSampleInspector candidate={inspectable} onClose={() => setInspecting(false)}
      returnFocus={() => inspectOpener.current?.isConnected ? inspectOpener.current : null} title={title} /> : null}
  </section>;
}
