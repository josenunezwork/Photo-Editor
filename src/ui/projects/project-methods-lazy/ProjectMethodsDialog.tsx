import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { methodSampleSelectionView, type MethodSampleOption } from '@/lib/automation/generalImage/methodSampleSelection';
import type { ProjectMethodAuthoringSpend } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { METHOD_MODEL_COPY } from '@/lib/automation/generalImage/methodModelCopy';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives/Dialog';
import { acceptProjectSample, consumeProjectMethodRunStart, localThumbnailDataUrl, deleteProjectMethodVersion, projectMethodRunStart,
  projectMethodRunSubmission, projectSampleOption, proveProjectMethod, readSavedProjectMethods, saveProvenProjectMethod,
  startProjectMethodRun, subscribeProjectMethodRunStarts, successorProjectMethod, suggestProjectSamples, tryProjectMethodOnSamples,
  type ProjectMethodSourceReader, type ProjectSampleTrial, type SavedProjectMethod, type ThumbnailPixels } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion, handBuiltSettingsOf, newProjectMethodVersion, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { ProjectMethodEngineCard } from './ProjectMethodEngineCard';
import { ProjectMethodRecoveredReceipt, readLastProjectMethodRun } from './ProjectMethodRecoveredReceipt';
import { readConfirmedProjectMethodSource } from './projectMethodAuthoringPreviews';
import { ProjectMethodSampleCard } from './ProjectMethodProof';
import { ProjectMethodReview } from './ProjectMethodReview';
import { projectMethodSubjectEvidence } from './projectMethodSamConnection';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY, SECTION } from './projectMethodsStyles';

export interface ProjectMethodsDialogProps {
  readonly project: LibraryProject;
  readonly selectedIds: readonly string[];
  readonly actions: CanvasActions | null;
  readonly reviewJobId?: string | null;
  readonly onOpenInAsk?: (documentRefIds: readonly string[]) => void;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  /** Records the reviewed run so a remounted project page reopens it. */
  readonly onReviewJob?: (jobId: string | null) => void;
  readonly onClose: () => void;
}
type View = 'list' | 'samples' | 'request' | 'proof' | 'run' | 'review';
const readSource = (project: LibraryProject, id: string) => readProjectMethodSource(project, id, { ensureReadPermission });

async function thumbnailPixels(dataUrl: string | null): Promise<ThumbnailPixels | null> {
  if (!dataUrl) return null;
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const scale = Math.min(1, 64 / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(2, Math.round(image.naturalWidth * scale)), height = Math.max(2, Math.round(image.naturalHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } catch { return null; }
}

export function ProjectMethodsDialog({ project, selectedIds, actions, reviewJobId = null, onOpenInAsk, onOpenInEditor, onReviewJob, onClose }: ProjectMethodsDialogProps) {
  const coordinator = useAutomationJobCoordinator();
  const scopeIds = useMemo(() => {
    const selected = selectedIds.filter(id => project.documents.some(ref => ref.id === id));
    return selected.length >= 3 ? selected : project.documents.map(ref => ref.id);
  }, [project.documents, selectedIds]);
  const start = useSyncExternalStore(subscribeProjectMethodRunStarts, () => projectMethodRunStart(project.id));
  const [view, setView] = useState<View>(() => start?.state === 'reading' ? 'run' : reviewJobId ? 'review' : 'list');
  const [saved, setSaved] = useState<readonly SavedProjectMethod[] | null>(null);
  const [loadMessage, setLoadMessage] = useState<string | null>(null);
  const [options, setOptions] = useState<readonly MethodSampleOption[] | null>(null);
  const [suggested, setSuggested] = useState<readonly string[]>([]);
  const [samples, setSamples] = useState<readonly string[]>([]);
  const [settings, setSettings] = useState<HandBuiltMethodSettings>({ name: '', request: COPY.requestDefault, margin: HAND_BUILT_DEFAULTS.margin, background: HAND_BUILT_DEFAULTS.background, shadow: HAND_BUILT_DEFAULTS.shadow });
  const [base, setBase] = useState<SavedProjectMethod | null>(null);
  const [version, setVersion] = useState<GeneralImageMethodVersion | null>(null);
  const [trials, setTrials] = useState<readonly ProjectSampleTrial[]>([]);
  const [engineBusy, setEngineBusy] = useState(false);
  const [lastEngineRun, setLastEngineRun] = useState(() => readLastProjectMethodRun(project.id));
  const [engineSpend, setEngineSpend] = useState<ProjectMethodAuthoringSpend | null>(null);
  const [trialProgress, setTrialProgress] = useState<number | null>(null);
  const [decisions, setDecisionsState] = useState<ReadonlyMap<string, 'accepted' | 'rejected'>>(new Map());
  const decisionsNow = useRef(decisions);
  const setDecisions = (next: ReadonlyMap<string, 'accepted' | 'rejected'>) => { decisionsNow.current = next; setDecisionsState(next); };
  /** A sample is being swapped: the others keep their results and only the newcomer is tried. */
  const [replacing, setReplacing] = useState(false);
  const [proof, setProof] = useState<{ version: GeneralImageMethodVersion; proof: MethodSampleProof } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [runTarget, setRunTarget] = useState<{ version: GeneralImageMethodVersion; proof: MethodSampleProof } | null>(null);
  const [runScope, setRunScope] = useState<'selection' | 'project'>(selectedIds.length ? 'selection' : 'project');
  const [saving, setSaving] = useState(false);
  const runProgress = start?.state === 'reading' ? start : null;
  const [jobId, setJobId] = useState<string | null>(reviewJobId);
  const reviewedPlan = useAutomationJobsStore(state => state.jobs.find(job => job.id === jobId)?.plan);
  const reviewedMethod = saved?.find(method => method.methodId === reviewedPlan?.recipeId);
  const reviewedVersion = reviewedMethod?.versions.find(entry => String(entry.version.version) === reviewedPlan?.recipeVersion);
  const [renaming, setRenaming] = useState<{ method: SavedProjectMethod; name: string } | null>(null);
  const [deleting, setDeleting] = useState<GeneralImageMethodVersion | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const live = useRef(true);
  const startingTrial = useRef(false);
  const sampleTrial = useRef<AbortController | null>(null);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; sampleTrial.current?.abort(); };
  }, [project.id]);

  const reload = async () => {
    const result = await readSavedProjectMethods(project.id);
    if (!live.current) return;
    if (!result) { setSaved([]); setLoadMessage(COPY.loadFailed); return; }
    setSaved(result.methods);
    if (!result.methods.length && view === 'list') setView('samples');
  };
  useEffect(() => { void reload(); }, [project.id]); // eslint-disable-line react-hooks/exhaustive-deps -- the list reloads only for a new project.

  useEffect(() => {
    if (view !== 'samples' || options) return;
    void (async () => {
      const built: MethodSampleOption[] = [];
      for (const id of scopeIds) {
        const ref = project.documents.find(item => item.id === id);
        if (ref) built.push(await projectSampleOption(ref, await thumbnailPixels(await localThumbnailDataUrl(ref))));
      }
      if (!live.current) return;
      const picks = built.length >= 3 ? suggestProjectSamples(built) : [];
      setOptions(built); setSuggested(picks);
      setSamples(current => current.length ? current : picks);
    })();
  }, [view, options, scopeIds, project.documents]);

  const selection = options ? methodSampleSelectionView(options, samples) : null;
  const resetProof = () => { setTrials([]); setDecisions(new Map()); setProof(null); setMessage(null); setEngineSpend(null); setReplacing(false); };
  /** The proof exists only while every sample of the finished trial is accepted. */
  const settleProof = async (next: GeneralImageMethodVersion, finished: readonly ProjectSampleTrial[], accepted: ReadonlyMap<string, 'accepted' | 'rejected'>) => {
    if (!finished.length || !finished.every(t => accepted.get(t.refId) === 'accepted')) { setProof(null); return; }
    const proved = await proveProjectMethod(next, {}, finished);
    if (live.current) setProof(proved ? { version: next, proof: proved.proof } : null);
  };

  const tryVersion = async (next: GeneralImageMethodVersion, ids: readonly string[], reader: ProjectMethodSourceReader = readSource,
    spend: ProjectMethodAuthoringSpend | null = null, kept: readonly ProjectSampleTrial[] = []) => {
    if (!live.current) return;
    if (kept.length) { setProof(null); setMessage(null); setReplacing(false); } else resetProof();
    sampleTrial.current?.abort();
    const trial = new AbortController();
    sampleTrial.current = trial;
    const { signal } = trial;
    setEngineSpend(spend);
    // Each result is shown as it arrives, in sample order, so the first one can be judged while the rest are tried.
    const arrived = [...kept];
    const inOrder = () => ids.flatMap(id => arrived.find(t => t.refId === id) ?? []);
    setVersion(next); setView('proof'); setTrials(inOrder()); setTrialProgress(arrived.length);
    await tryProjectMethodOnSamples(project, next, {}, ids.filter(id => !kept.some(t => t.refId === id)), reader, (_done, trial) => {
      if (signal.aborted || !live.current) return;
      arrived.push(trial); setTrials(inOrder()); setTrialProgress(arrived.length);
    }, signal, projectMethodSubjectEvidence);
    if (signal.aborted) return;
    sampleTrial.current = null;
    const finished = inOrder();
    setTrials(finished); setTrialProgress(null);
    await settleProof(next, finished, decisionsNow.current);
  };
  const tryOnSamples = async () => {
    if (startingTrial.current || engineBusy) return;
    startingTrial.current = true;
    try {
      const built = await handBuiltMethodVersion(settings);
      const next = base ? await successorProjectMethod(base.versions.at(-1)!.version, base.versions.map(v => v.version), built) : built;
      if (!next) { setMessage(COPY.saveRefused); return; }
      await tryVersion(next, samples);
    } catch { if (live.current) setMessage(COPY.saveRefused); }
    finally { startingTrial.current = false; }
  };
  const decide = async (trial: ProjectSampleTrial, decision: 'accepted' | 'rejected') => {
    if (decision === 'accepted' && !await acceptProjectSample(trial)) return;
    const next = new Map(decisionsNow.current).set(trial.refId, decision);
    setDecisions(next);
    // While samples are still being tried the proof waits; the trial settles it when the last one arrives.
    if (version && trialProgress === null) await settleProof(version, trials, next); else setProof(null);
  };
  const replaceSample = (refId: string) => {
    // Samples still waiting are dropped with the run; the ones that arrived keep their results.
    sampleTrial.current?.abort(); sampleTrial.current = null; setTrialProgress(null);
    const next = new Map(decisionsNow.current); next.delete(refId);
    setDecisions(next); setProof(null); setMessage(null);
    setTrials(current => current.filter(t => t.refId !== refId));
    setSamples(current => current.filter(id => id !== refId));
    setReplacing(true); setView('samples');
  };
  const keptTrials = replacing && version ? trials.filter(t => samples.includes(t.refId)) : [];
  const newSampleCount = samples.length - keptTrials.length;
  const save = async () => {
    if (!version || saving) return;
    setSaving(true);
    // Save checks the proof against what is on screen now, never against the context that was proven.
    try {
      const current = { version, parameters: {}, samples: trials.flatMap(t => t.witness ? [t.witness] : []) };
      const outcome = await saveProvenProjectMethod(project.id, current, proof?.version === version ? proof.proof : null);
      if (!live.current) return;
      if (outcome !== 'saved' || !proof) { setMessage(outcome === 'quota' ? COPY.saveQuota : outcome === 'failed' ? COPY.saveFailed : COPY.saveRefused); return; }
      setMessage(COPY.saved(version.definition.name, version.version));
      setRunTarget({ version, proof: proof.proof }); setBase(null); setView('run');
      void reload();
    } catch { if (live.current) setMessage(COPY.saveFailed); }
    finally { if (live.current) setSaving(false); }
  };
  const run = async () => {
    if (!runTarget || runProgress) return;
    const ids = runScope === 'selection' && selectedIds.length ? selectedIds.filter(id => project.documents.some(ref => ref.id === id)) : project.documents.map(ref => ref.id);
    setMessage(null);
    await startProjectMethodRun(project.id, ids.length, async progress => {
      const { submission, unreadable } = await projectMethodRunSubmission(project, runTarget.version, runTarget.proof, ids, readSource, progress);
      const result = await coordinator.submitProjectMethod(submission);
      if (result.status === 'conflict') throw new Error('conflict');
      return { jobId: result.job.id, unreadable };
    });
  };
  useEffect(() => {
    if (!start || start.state === 'reading') return;
    consumeProjectMethodRunStart(project.id, start);
    if (start.state === 'submitted') {
      setMessage(start.unreadable.length ? COPY.runSkipped(start.unreadable.length) : null);
      setJobId(start.jobId); setView('review'); onReviewJob?.(start.jobId);
    } else {
      setMessage(COPY.runFailed);
      if (!runTarget) setView('list');
    }
  }, [onReviewJob, project.id, runTarget, start]);
  const editReviewedSettings = () => {
    if (!reviewedMethod || !reviewedVersion) return;
    const previous = handBuiltSettingsOf(reviewedVersion.version);
    if (!previous) return;
    resetProof(); setBase(reviewedMethod); setSettings(previous);
    const ids = reviewedVersion.proof.trials.map(trial => trial.sample.id).filter(id => scopeIds.includes(id));
    setSamples(ids); setOptions(null); setSuggested([]);
    setView(ids.length >= 3 ? 'request' : 'samples');
  };
  const startRename = async () => {
    if (!renaming) return;
    const latest = renaming.method.versions.at(-1)!;
    const fromSaved = handBuiltSettingsOf(latest.version);
    if (!fromSaved) return;
    if (latest.version.provenance.model !== 'on-device') {
      const definition = { ...latest.version.definition, name: renaming.name.trim() };
      const renamed = await newProjectMethodVersion(definition, latest.version.provenance.model);
      const next = await successorProjectMethod(latest.version, renaming.method.versions.map(v => v.version), renamed);
      if (!next) { setMessage(COPY.saveRefused); return; }
      const ids = latest.proof.trials.map(trial => trial.sample.id);
      setBase(renaming.method); setRenaming(null); setSamples(ids);
      await tryVersion(next, ids);
      return;
    }
    setBase(renaming.method);
    setSettings({ ...fromSaved, name: renaming.name });
    setSamples(latest.proof.trials.map(t => t.sample.id).filter(id => project.documents.some(ref => ref.id === id)));
    setRenaming(null); resetProof();
    setView('request');
  };

  const back = view === 'request' ? 'samples' : view === 'proof' ? 'request' : view === 'samples' && saved?.length ? 'list' : view === 'run' || view === 'review' ? 'list' : null;
  const allAccepted = trialProgress === null && trials.length > 0 && trials.every(t => decisions.get(t.refId) === 'accepted');

  return <Dialog open title={COPY.title} description={COPY.description} surfaceWidthClass="w-[min(1080px,calc(100vw-32px))]"
    dismissable={!engineBusy} showCloseButton={!engineBusy} onOpenChange={open => { if (!open && !engineBusy) { sampleTrial.current?.abort(); onClose(); } }}>
    <div className="grid max-h-[calc(100vh-180px)] gap-3 overflow-y-auto py-3 pr-1" data-project-methods-view={view}>
      {lastEngineRun ? <ProjectMethodRecoveredReceipt run={lastEngineRun} /> : null}
      {back ? <button className={`${BUTTON} w-fit`} disabled={engineBusy || trialProgress !== null || saving || runProgress !== null} onClick={() => {
        if (view === 'review') onReviewJob?.(null);
        setMessage(null); setReplacing(false); setView(back);
      }} type="button">{COPY.back}</button> : null}

      {view === 'list' ? <section aria-labelledby="project-methods-saved" className={SECTION}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-primary" id="project-methods-saved">{COPY.savedTitle}</h3>
          <button className={PRIMARY} onClick={() => { setBase(null); resetProof(); setView('samples'); }} type="button">{COPY.newMethod}</button>
        </div>
        {loadMessage ? <p className="text-[12px] text-primary" role="status">{loadMessage}</p> : null}
        {saved && !saved.length ? <p className="text-[12px] text-secondary">{COPY.noSaved}</p> : null}
        <ul className="grid gap-2">
          {(saved ?? []).map(method => {
            const latest = method.versions.at(-1)!;
            return <li className="grid gap-2 rounded border border-border bg-panel-raised p-3" data-project-method-saved={method.methodId} key={method.methodId}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-medium text-primary">{method.name}</p>
                  <p className="text-[11px] text-secondary">{COPY.version(latest.version.version)} · {COPY.provenOn(latest.proof.trials.length)}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button className={BUTTON} onClick={() => { setRunTarget(latest); setView('run'); }} type="button">{COPY.rerun}</button>
                  <button className={BUTTON} onClick={() => setRenaming({ method, name: method.name })} type="button">{COPY.rename}</button>
                  <button aria-expanded={expanded === method.methodId} className={BUTTON} onClick={() => setExpanded(expanded === method.methodId ? null : method.methodId)} type="button">{COPY.versions}</button>
                </div>
              </div>
              {renaming?.method === method ? <div className="grid gap-2">
                <label className="grid gap-1 text-[12px] text-primary">{COPY.renameTo}
                  <input className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary" maxLength={80}
                    onChange={event => setRenaming({ method, name: event.currentTarget.value })} value={renaming.name} /></label>
                <p className="text-[11px] text-secondary">{COPY.renameHelp}</p>
                <div className="flex gap-2">
                  <button className={PRIMARY} disabled={!renaming.name.trim() || renaming.name.trim() === method.name} onClick={() => void startRename()} type="button">{COPY.renameContinue}</button>
                  <button className={BUTTON} onClick={() => setRenaming(null)} type="button">{COPY.cancel}</button>
                </div>
              </div> : null}
              {expanded === method.methodId ? <ul className="grid gap-1">
                {method.versions.map(entry => <li className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-primary" key={entry.version.contentDigest}>
                  <span>{entry.version.definition.name} · {COPY.version(entry.version.version)} · {COPY.provenOn(entry.proof.trials.length)}</span>
                  <span className="flex gap-1.5">
                    <button className={BUTTON} onClick={() => { setRunTarget(entry); setView('run'); }} type="button">{COPY.rerun}</button>
                    <button className={`${BUTTON} hover:border-danger`} onClick={() => setDeleting(entry.version)} type="button">{COPY.deleteVersion}</button>
                  </span>
                </li>)}
              </ul> : null}
            </li>;
          })}
        </ul>
      </section> : null}

      {view === 'samples' ? <section aria-labelledby="project-methods-samples" className={SECTION}>
        <h3 className="text-[13px] font-semibold text-primary" id="project-methods-samples">{COPY.samplesTitle}</h3>
        <p className="text-[12px] text-secondary">{COPY.samplesHelp} {COPY.scope(scopeIds.length, scopeIds.length < project.documents.length)}</p>
        {scopeIds.length < 3 ? <p className="text-[12px] text-primary">{COPY.tooFewPhotos}</p> : !options ? <p className="text-[12px] text-secondary" role="status">{COPY.reading(0, scopeIds.length)}</p> : <>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
            {options.map(option => {
              const id = option.sample.id, chosen = samples.includes(id), ref = project.documents.find(item => item.id === id);
              return <li key={id}><button aria-label={COPY.chooseSample(ref?.title ?? id)} aria-pressed={chosen}
                className={`focus-ring grid w-full gap-1 rounded border p-1.5 text-left ${chosen ? 'border-accent bg-accent-surface' : 'border-border bg-panel-raised hover:bg-hover'}`}
                data-project-method-sample-option={id}
                onClick={() => setSamples(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])} type="button">
                <span className="grid h-[96px] place-items-center overflow-hidden rounded bg-input"><LibraryThumbnailImage className="max-h-full max-w-full object-contain" fallback={null} value={ref?.thumbnail} wrapperClassName="flex h-full w-full items-center justify-center" /></span>
                <span className="truncate text-[11px] text-primary">{ref?.title ?? id}</span>
                <span className="text-[10px] text-secondary">{option.group}{suggested.includes(id) ? ` · ${COPY.suggested}` : ''}</span>
              </button></li>;
            })}
          </ul>
          <p aria-live="polite" className="text-[12px] text-primary" role="status">{COPY.sampleCount(samples.length)}{selection?.message ? ` · ${selection.message}` : ''}</p>
          {selection?.coverageMessage ? <p className="text-[11px] text-secondary">{selection.coverageMessage}</p> : null}
          {keptTrials.length && version ? <>
            <p className="text-[11px] text-secondary">{COPY.replacingHelp}</p>
            <button className={`${PRIMARY} w-fit`} data-project-method-try-new="true" disabled={!selection?.canTry} type="button"
              onClick={() => void tryVersion(version, samples, readSource, engineSpend, keptTrials)}>{newSampleCount ? COPY.tryNewSample(newSampleCount) : COPY.continue}</button>
          </> : <button className={`${PRIMARY} w-fit`} disabled={!selection?.canTry} onClick={() => setView('request')} type="button">{COPY.continue}</button>}
        </>}
      </section> : null}

      {view === 'request' ? <section aria-labelledby="project-methods-request" className={SECTION}>
        <h3 className="text-[13px] font-semibold text-primary" id="project-methods-request">{COPY.requestTitle}</h3>
        <label className="grid gap-1 text-[12px] text-primary">{COPY.requestLabel}
          <textarea className="focus-ring min-h-16 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary" maxLength={500} disabled={engineBusy}
            onChange={event => setSettings({ ...settings, request: event.currentTarget.value })} value={settings.request} /></label>
        <label className="grid gap-1 text-[12px] text-primary">{COPY.nameLabel}
          <input className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary" maxLength={80} disabled={engineBusy} placeholder={settings.request.slice(0, 60)}
            onChange={event => setSettings({ ...settings, name: event.currentTarget.value })} value={settings.name} /></label>
        <h4 className="text-[12px] font-semibold text-primary">{COPY.howTitle}</h4>
        <div className="grid gap-3 md:grid-cols-2">
          <ProjectMethodEngineCard project={project} samples={samples} request={settings.request} readSource={readSource} onBusy={setEngineBusy}
            onRunStart={() => setLastEngineRun(null)}
            onAuthored={async (result, previews) => {
              const name = settings.name.trim();
              const authored = await newProjectMethodVersion(name ? { ...result.method, name } : result.method, result.model);
              const current = base?.versions.at(-1)?.version;
              if (current?.contentDigest === authored.contentDigest) return 'matches-current';
              const next = current && base ? await successorProjectMethod(current, base.versions.map(v => v.version), authored) : authored;
              if (!next) return 'cannot-prepare';
              setEngineBusy(false);
              void tryVersion(next, previews.map(preview => preview.refId), readConfirmedProjectMethodSource(previews, readSource), result.spend);
            }} />
          <div className="grid content-start gap-2 rounded border border-border bg-panel-raised p-3" data-project-method-hand-choice="true">
            <p className="text-[12px] font-medium text-primary">{COPY.handTitle}</p>
            <p className="text-[11px] text-secondary">{COPY.handHelp}</p>
            <label className="grid gap-1 text-[12px] text-primary">{COPY.margin} · {COPY.marginValue(Math.round(settings.margin * 100))}
              <input max={20} min={5} onChange={event => setSettings({ ...settings, margin: Number(event.currentTarget.value) / 100 })} step={0.5} type="range" value={settings.margin * 100} /></label>
            <label className="flex items-center gap-1.5 text-[12px] text-primary">
              <input checked={settings.anchorClipped === true} onChange={event => setSettings({ ...settings, anchorClipped: event.currentTarget.checked })} type="checkbox" />
              {COPY.anchorClipped}
            </label>
            <fieldset className="flex flex-wrap items-center gap-3 text-[12px] text-primary"><legend className="mb-1">{COPY.background}</legend>
              {([['#ffffff', COPY.white], ['#f2f2f2', COPY.lightGrey]] as const).map(([value, label]) => <label className="flex items-center gap-1" key={value}>
                <input checked={settings.background === value} name="project-method-background" onChange={() => setSettings({ ...settings, background: value })} type="radio" />{label}</label>)}
            </fieldset>
            <fieldset className="flex flex-wrap items-center gap-3 text-[12px] text-primary"><legend className="mb-1">{COPY.shadow}</legend>
              {([['keep', COPY.keepShadow], ['remove', COPY.removeShadow]] as const).map(([value, label]) => <label className="flex items-center gap-1" key={value}>
                <input checked={settings.shadow === value} name="project-method-shadow" onChange={() => setSettings({ ...settings, shadow: value })} type="radio" />{label}</label>)}
            </fieldset>
            <button className={`${PRIMARY} w-fit`} disabled={engineBusy || !settings.request.trim() || samples.length < 3} onClick={() => void tryOnSamples()} type="button">{COPY.tryOnSamples}</button>
          </div>
        </div>
      </section> : null}

      {view === 'proof' ? <section aria-labelledby="project-methods-proof" className={SECTION}>
        <h3 className="text-[13px] font-semibold text-primary" id="project-methods-proof">{COPY.proofTitle}</h3>
        {engineSpend && version ? <div className="grid gap-1">
          <p className="text-[12px] font-medium text-primary">{version.definition.name}</p>
          <p className="text-[11px] text-secondary" role="status">{COPY.engineSpend(engineSpend)}</p>
        </div> : null}
        <p className="text-[12px] text-secondary">{COPY.proofHelp}</p>
        {trialProgress !== null ? <p className="text-[12px] text-primary" role="status">{COPY.trying(trialProgress, samples.length)}</p> : null}
        <ul className="grid gap-3 lg:grid-cols-2">
          {trials.map(trial => <ProjectMethodSampleCard accepted={decisions.get(trial.refId) === 'accepted'} key={trial.refId}
            onAccept={() => void decide(trial, 'accepted')} onReject={() => void decide(trial, 'rejected')}
            onReplace={() => replaceSample(trial.refId)}
            photo={project.documents.find(item => item.id === trial.refId)} rejected={decisions.get(trial.refId) === 'rejected'} trial={trial} />)}
        </ul>
        {trials.length ? <div className="grid gap-2 rounded border border-border bg-panel-raised p-3">
          {allAccepted && proof ? <p className="text-[12px] font-medium text-primary" data-project-method-proven="true">{METHOD_MODEL_COPY.proven}</p> : null}
          {allAccepted && proof ? <p className="text-[11px] text-secondary">{METHOD_MODEL_COPY.proofLimit}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button className={PRIMARY} disabled={!allAccepted || saving} onClick={() => void save()} type="button">{base ? METHOD_MODEL_COPY.saveVersion : METHOD_MODEL_COPY.save}</button>
            <button className={BUTTON} disabled={saving} onClick={() => { resetProof(); setView('request'); }} type="button">{COPY.adjust}</button>
            {saving ? <span className="self-center text-[12px] text-secondary" role="status">{COPY.saving}</span> : null}
          </div>
        </div> : null}
      </section> : null}

      {view === 'run' && (runTarget || runProgress) ? <section aria-labelledby="project-methods-run" className={SECTION}>
        <h3 className="text-[13px] font-semibold text-primary" id="project-methods-run">{COPY.runTitle}</h3>
        {runTarget ? <p className="text-[12px] text-primary">{runTarget.version.definition.name} · {COPY.version(runTarget.version.version)} · {COPY.provenOn(runTarget.proof.trials.length)}</p> : null}
        {runTarget && !runProgress ? <fieldset className="grid gap-1 text-[12px] text-primary">
          {selectedIds.length ? <label className="flex items-center gap-1.5"><input checked={runScope === 'selection'} name="project-method-scope" onChange={() => setRunScope('selection')} type="radio" />{COPY.runSelection(selectedIds.length)}</label> : null}
          <label className="flex items-center gap-1.5"><input checked={runScope === 'project'} name="project-method-scope" onChange={() => setRunScope('project')} type="radio" />{COPY.runProject(project.documents.length)}</label>
        </fieldset> : null}
        <p className="text-[11px] text-secondary">{COPY.runHelp}</p>
        {runProgress ? <p className="text-[12px] text-primary" role="status">{runProgress.done === runProgress.total ? COPY.starting : COPY.reading(runProgress.done, runProgress.total)}</p> : null}
        {runTarget && !runProgress ? <button className={`${PRIMARY} w-fit`} onClick={() => void run()} type="button">{COPY.run}</button> : null}
      </section> : null}

      {view === 'review' && jobId ? <ProjectMethodReview actions={actions} jobId={jobId} onOpenInAsk={onOpenInAsk} onOpenInEditor={onOpenInEditor} project={project}
        onChangeSettings={reviewedVersion?.version.provenance.model === 'on-device' ? editReviewedSettings : undefined}
        onRunAgain={reviewedVersion ? () => { setRunTarget(reviewedVersion); setView('run'); } : undefined} /> : null}

      {message ? <p aria-live="polite" className="text-[12px] text-primary" data-project-methods-message="true" role="status">{message}</p> : null}
    </div>
    {deleting ? <Dialog description={COPY.deleteConfirm(deleting.definition.name, deleting.version)} onOpenChange={open => { if (!open) setDeleting(null); }} open role="alertdialog" title={COPY.deleteTitle}>
      <div className="flex justify-end gap-2 pt-3">
        <button className={BUTTON} onClick={() => setDeleting(null)} type="button">{COPY.cancel}</button>
        <button className={`${BUTTON} hover:border-danger`} onClick={() => { const target = deleting; setDeleting(null); void deleteProjectMethodVersion(project.id, target).then(() => reload()); }} type="button">{COPY.deleteAction}</button>
      </div>
    </Dialog> : null}
  </Dialog>;
}
