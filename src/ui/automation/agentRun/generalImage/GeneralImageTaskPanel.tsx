import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type {
  GeneralImageAsset,
  GeneralImageAssetRole,
  GeneralImageCandidate,
  GeneralImageCapture,
  GeneralImagePixels,
  GeneralImageTaskController,
  GeneralImageTaskView,
  GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { createGeneralImagePreview, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GeneralImageWorkerUpdateRequiredError } from '@/lib/automation/generalImage/errors';
import { dimensionText } from '@/lib/shell/copyFormat';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GeneralImageAssignmentLedger } from './GeneralImageAssignmentLedger';
import { LocalImageReview } from './LocalImageReview';
import { generalImageAssignmentCostDisclosure, generalImageCostDisclosure, generalImageMeasurementCopy, generalImageProgramFindingCopy, GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

export interface GeneralImageTaskPanelProps {
  readonly initialGoal: string;
  readonly onClose: () => void;
  readonly pairWorker: (pairingAddress: string, signal: AbortSignal) => Promise<Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }> | null>;
  readonly readAsset: (file: File, role: GeneralImageAssetRole) => Promise<GeneralImageAsset | null>;
  readonly captureCurrentPhoto: () => Promise<GeneralImageCapture | null>;
}

interface PanelState {
  readonly controller: GeneralImageTaskController | null;
  readonly worker: GeneralImageWorkerStatus | null;
  readonly view: GeneralImageTaskView | null;
  readonly error: string | null;
}

const MAX_ASSETS = 7;

function isActive(view: GeneralImageTaskView | null): boolean {
  return view?.phase === 'planning' || view?.phase === 'experimenting' || view?.phase === 'reviewing' || view?.phase === 'publishing';
}

function selectedCandidate(view: GeneralImageTaskView | null): GeneralImageCandidate | null {
  if (!view?.selectedCandidateId) return null;
  return view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null;
}

export function GeneralImageTaskPanel({ initialGoal, onClose, pairWorker, readAsset, captureCurrentPhoto }: GeneralImageTaskPanelProps) {
  const pairingRequest = useRef<AbortController | null>(null);
  const currentController = useRef<GeneralImageTaskController | null>(null);
  const mounted = useRef(true);
  const [pairing, setPairing] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; pairingRequest.current?.abort(); }; }, []);
  const [goal, setGoal] = useState(initialGoal);
  const [pairingAddress, setPairingAddress] = useState('');
  const [assets, setAssets] = useState<readonly GeneralImageAsset[]>([]);
  const [sourceCapture, setSourceCapture] = useState<GeneralImageCapture | null>(null);
  const [sharePreviews, setSharePreviews] = useState(false);
  const [allowImageServices, setAllowImageServices] = useState(false);
  const [maxCostMicros, setMaxCostMicros] = useState(0);
  const [assignmentAllowanceMicros, setAssignmentAllowanceMicros] = useState<number | null>(null);
  const [state, setState] = useState<PanelState>({ controller: null, worker: null, view: null, error: null });
  const [loadingAsset, setLoadingAsset] = useState(false);
  const [correction, setCorrection] = useState('');
  const id = useId();
  const goalInput = useRef<HTMLTextAreaElement>(null);
  const source = assets.find(asset => asset.role === 'source') ?? null;
  const active = isActive(state.view);
  const selected = selectedCandidate(state.view);
  const locked = active || !!state.view?.taskId;
  const canCorrect = !!state.view && ['ready', 'partial', 'unsupported'].includes(state.view.phase);
  const continuationPhase = state.view?.phase === 'published' || state.view?.phase === 'stopped' || state.view?.phase === 'expired';
  const canContinue = !!state.view && continuationPhase && state.view.canContinue && !state.view.transitionPending;
  const hasRemainingRequirements = !!state.view?.requirements.some(requirement => requirement.status === 'open' || requirement.status === 'declined');
  const canResetTask = !!state.view?.taskId && !active && !state.view.transitionPending;

  useEffect(() => {
    const controller = state.controller;
    currentController.current = controller;
    if (!controller) return;
    setState(previous => ({ ...previous, view: controller.getSnapshot() }));
    const unsubscribe = controller.subscribe(() => setState(previous => previous.controller === controller
      ? { ...previous, view: controller.getSnapshot() }
      : previous));
    return () => {
      if (currentController.current === controller) currentController.current = null;
      unsubscribe();
    };
  }, [state.controller]);

  useEffect(() => () => state.controller?.dispose(), [state.controller]);

  const sharing = useMemo(() => assets.map(asset => `${asset.role}: ${asset.name} (${dimensionText(asset.width, asset.height)})`).join('; '), [assets]);

  async function addFile(role: GeneralImageAssetRole, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (!file || loadingAsset || assets.length >= MAX_ASSETS) return;
    setLoadingAsset(true);
    try {
      const asset = await readAsset(file, role);
      if (!mounted.current) return;
      if (!asset) { setState(previous => ({ ...previous, error: COPY.decodeFailed })); return; }
      if (role === 'mask' && source && (asset.width !== source.width || asset.height !== source.height)) {
        setState(previous => ({ ...previous, error: COPY.maskDimensions })); return;
      }
      if (role === 'mask') {
        const bytes = decodeGeneralImagePixels(asset);
        let editable = 0;
        for (let index = 3; bytes && index < bytes.length; index += 4) if (bytes[index] !== 0) editable += 1;
        if (!bytes || editable === 0 || editable === asset.width * asset.height) { setState(previous => ({ ...previous, error: COPY.maskCoverage })); return; }
      }
      setAssets(previous => [...previous.filter(item => item.role !== role || role === 'reference'), asset]);
      if (role === 'source') setSourceCapture(null);
      setState(previous => ({ ...previous, error: null }));
    } catch { if (mounted.current) setState(previous => ({ ...previous, error: COPY.decodeFailed })); } finally { if (mounted.current) setLoadingAsset(false); }
  }

  async function capturePhoto() {
    if (loadingAsset || assets.length >= MAX_ASSETS) return;
    setLoadingAsset(true);
    try {
      const capture = await captureCurrentPhoto();
      if (!mounted.current) return;
      if (!capture) { setState(previous => ({ ...previous, error: COPY.noSource })); return; }
      setAssets(previous => [...previous.filter(asset => asset.role !== 'source' && (asset.role !== 'mask' || (asset.width === capture.asset.width && asset.height === capture.asset.height))), capture.asset]);
      setSourceCapture(capture);
      setState(previous => ({ ...previous, error: null }));
    } catch { if (mounted.current) setState(previous => ({ ...previous, error: COPY.decodeFailed })); } finally { if (mounted.current) setLoadingAsset(false); }
  }

  async function start() {
    if (!source) { setState(previous => ({ ...previous, error: COPY.noSource })); return; }
    if (!pairingAddress.trim()) { setState(previous => ({ ...previous, error: COPY.noPairing })); return; }
    const controller = state.controller;
    if (!controller || !state.worker?.providerReady || state.worker.runtime !== 'ready') { setState(previous => ({ ...previous, error: COPY.unavailable })); return; }
    try {
      const allowance = allowImageServices ? maxCostMicros : 0;
      setAssignmentAllowanceMicros(allowance);
      await controller.start({ goal, assets, binding: sourceCapture?.binding ?? null, sourceKey: sourceCapture?.sourceKey ?? null, sharePreviews, maxImageCostMicros: allowance });
    } catch { setState(previous => ({ ...previous, error: COPY.unavailable })); }
  }

  async function pair() {
    if (!pairingAddress.trim() || active) { if (!pairingAddress.trim()) setState(previous => ({ ...previous, error: COPY.noPairing })); return; }
    pairingRequest.current?.abort();
    state.controller?.dispose();
    setState({ controller: null, worker: null, view: null, error: null });
    const request = new AbortController(); pairingRequest.current = request; setPairing(true);
    try {
      const paired = await pairWorker(pairingAddress.trim(), request.signal);
      if (request.signal.aborted || !mounted.current) { paired?.controller.dispose(); return; }
      if (!paired) { setState(previous => ({ ...previous, error: COPY.unavailable })); return; }
      setState({ controller: paired.controller, worker: paired.status, view: paired.controller.getSnapshot(), error: paired.status.runtime === 'ready' && paired.status.providerReady ? null : COPY.unavailable });
    } catch (error) { if (!request.signal.aborted && mounted.current) setState(previous => ({ ...previous, error: error instanceof GeneralImageWorkerUpdateRequiredError ? COPY.workerUpdateRequired : COPY.unavailable })); }
    finally { if (pairingRequest.current === request && mounted.current) setPairing(false); }
  }

  const keepImeComposition = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing && event.key === 'Enter') event.preventDefault();
  };

  async function continueAssignment(remainingOnly: boolean) {
    if (!canContinue) return;
    const direction = correction.trim();
    if (remainingOnly && direction) return;
    const controller = state.controller;
    const taskId = state.view?.taskId ?? null;
    if (!controller || taskId === null) return;
    await controller.continueAssignment(remainingOnly ? null : (direction || null));
    const nextTaskId = controller.getSnapshot().taskId;
    if (mounted.current && currentController.current === controller && nextTaskId !== null && nextTaskId !== taskId) setCorrection('');
  }

  async function resetTask() {
    if (!canResetTask || !pairingAddress.trim()) return;
    state.controller?.dispose();
    setState({ controller: null, worker: null, view: null, error: null });
    setAssets([]); setSourceCapture(null); setSharePreviews(false); setAllowImageServices(false); setAssignmentAllowanceMicros(null); setCorrection('');
    await pair();
    if (mounted.current) goalInput.current?.focus();
  }

  return <section className="grid gap-3 rounded border border-border bg-panel p-3" aria-labelledby={`${id}-title`} data-general-image-task="true">
    <div className="flex items-start justify-between gap-3"><div><h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h3>
      <p className="mt-1 text-[12px] leading-5 text-secondary">{COPY.intro}</p></div>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!!state.view?.transitionPending} onClick={onClose}>{COPY.close}</button></div>
    <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-goal`}>{COPY.prompt}
      <textarea ref={goalInput} id={`${id}-goal`} className="focus-ring min-h-20 rounded border border-control bg-input p-2 text-[12px] text-primary" value={goal} maxLength={4000} onChange={event => setGoal(event.target.value)} disabled={locked} /></label>
    <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-pairing`}>{COPY.pairing}
      <input id={`${id}-pairing`} aria-label={COPY.pairing} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" type="password" autoComplete="off" value={pairingAddress} onChange={event => { pairingRequest.current?.abort(); setPairing(false); state.controller?.dispose(); setPairingAddress(event.target.value); setState({ controller: null, worker: null, view: null, error: null }); }} disabled={locked} />
      <span className="text-[11px] leading-4 text-secondary">{COPY.pairingMeaning}</span></label>
    <div className="flex flex-wrap items-center gap-2"><button type="button" className={ASK_CONTROL_CLASS} disabled={locked || pairing} onClick={() => void pair()}>{pairing ? COPY.pairingBusy : COPY.pair}</button>
      {state.worker ? <p role="status" className="text-[11px] leading-4 text-secondary">{state.worker.runtime === 'ready' && state.worker.providerReady ? COPY.paired : COPY.unavailable} {state.worker.workerId} · {state.worker.provider} / {state.worker.model}</p> : null}</div>
    <div className="grid gap-2"><div className="flex flex-wrap items-center gap-2"><button type="button" className={ASK_CONTROL_CLASS} onClick={() => void capturePhoto()} disabled={loadingAsset || locked}>{COPY.useCurrentPhoto}</button>
      <label className={`focus-ring-within ${ASK_CONTROL_CLASS}`}>{COPY.addReference}<input className="sr-only" type="file" accept="image/*" onChange={event => void addFile('reference', event)} disabled={loadingAsset || locked} /></label>
      <label className={`focus-ring-within ${ASK_CONTROL_CLASS}`}>{COPY.addMask}<input className="sr-only" type="file" accept="image/*" onChange={event => void addFile('mask', event)} disabled={loadingAsset || locked} /></label></div>
      <p className="text-[11px] leading-4 text-secondary">{COPY.currentPhotoMeaning} {COPY.maskMeaning}</p>
      {assets.map(asset => <div key={asset.id} className="flex items-center gap-2 rounded border border-border p-2"><GeneralImageThumbnail pixels={asset} assetId={asset.id} role={asset.role === 'source' ? 'source' : 'reference'} />
        <p className="min-w-0 flex-1 truncate text-[12px] text-primary">{asset.role}: {asset.name} <span className="text-secondary">{dimensionText(asset.width, asset.height)}</span></p>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={locked} onClick={() => { setAssets(previous => previous.filter(value => value.id !== asset.id)); if (asset.role === 'source') setSourceCapture(null); }}>{COPY.remove}</button></div>)}</div>
    <fieldset className="grid gap-2 rounded border border-border p-3"><legend className="px-1 text-[12px] text-primary">{COPY.sharing}</legend>
      <p className="text-[11px] leading-4 text-secondary">{sharing || COPY.noSharing}</p><p className="text-[11px] leading-4 text-secondary">{COPY.modelSharing}</p>
      <label className="flex items-start gap-2 text-[12px] text-primary"><input type="checkbox" checked={sharePreviews} disabled={locked} onChange={event => setSharePreviews(event.target.checked)} /><span>{COPY.previews}<span className="mt-1 block text-[11px] leading-4 text-secondary">{COPY.previewsMeaning} {state.worker ? `${state.worker.provider} / ${state.worker.model}` : ''}</span></span></label>
      <label className="flex items-start gap-2 text-[12px] text-primary"><input type="checkbox" checked={allowImageServices} disabled={locked} onChange={event => setAllowImageServices(event.target.checked)} /><span>{COPY.imageServices}<span className="mt-1 block text-[11px] leading-4 text-secondary">{COPY.imageServicesMeaning}</span></span></label>
      {allowImageServices ? <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-cost`}>{COPY.maxCost}<input id={`${id}-cost`} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" type="number" min="0" max="100" step="0.01" value={maxCostMicros / 1_000_000} disabled={locked} onChange={event => setMaxCostMicros(Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000)))} /><span className="text-[11px] text-secondary">{state.view && assignmentAllowanceMicros !== null ? generalImageAssignmentCostDisclosure(state.view.imageCostMicros, assignmentAllowanceMicros, state.worker?.imageService ?? null) : generalImageCostDisclosure(maxCostMicros, state.worker?.imageService ?? null)}</span></label> : null}</fieldset>
    {state.error ? <p role="status" className="rounded border border-danger bg-danger-surface p-2 text-[12px] leading-5 text-primary">{state.error}</p> : null}
    {state.view?.source && selected ? <LocalImageReview source={state.view.source} candidate={selected.pixels} /> : null}
    {state.view ? <>{state.view.assignmentId ? <p className="text-[12px] text-primary">{COPY.task(state.view.step, GENERAL_IMAGE_LIMITS.maxAssignmentTasks)}</p> : null}<TaskActivity view={state.view} source={state.view.source} selected={selected} onSelect={candidate => state.controller?.selectCandidate(candidate)} />
      {state.view.assignmentId ? <GeneralImageAssignmentLedger requirements={state.view.requirements} selectedCandidate={selected} steps={state.view.steps} /> : null}</> : null}
    {state.view?.phase === 'needs-input' && state.view.question ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); if (correction.trim()) { void state.controller?.answer(correction.trim()); setCorrection(''); } }}><p className="text-[12px] text-primary">{COPY.question}</p><p className="text-[12px] text-secondary">{state.view.question.text}</p><div className="flex flex-wrap gap-2">{state.view.question.options.map(option => <button key={option} type="button" className={ASK_CONTROL_CLASS} onClick={() => void state.controller?.answer(option)}>{option}</button>)}</div><input className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" value={correction} onChange={event => setCorrection(event.target.value)} onKeyDown={keepImeComposition} aria-label={COPY.answer} /><button type="submit" className={`${ASK_PRIMARY_CLASS} w-fit`}>{COPY.answer}</button></form> : null}
    {canCorrect || (active && !!state.view?.candidates.length) ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); if (canCorrect && correction.trim()) { void state.controller?.correct(correction.trim()); setCorrection(''); } }}><label className="grid gap-1 text-[12px] text-primary">{COPY.correction}<input className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" value={correction} onChange={event => setCorrection(event.target.value)} onKeyDown={keepImeComposition} /></label><button type="submit" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={!canCorrect}>{COPY.sendCorrection}</button></form> : null}
    {state.view?.transitionPending ? <p role="status" className="text-[12px] text-secondary">{COPY.transitionPending}</p> : null}
    {continuationPhase ? <div className="grid gap-2 rounded border border-border p-2"><label className="grid gap-1 text-[12px] text-primary">{COPY.continuationDirection}<input className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" value={correction} onChange={event => setCorrection(event.target.value)} onKeyDown={keepImeComposition} maxLength={4000} disabled={!canContinue} /></label><p className="text-[11px] leading-4 text-secondary">{COPY.continuationMeaning}</p><div className="flex flex-wrap gap-2"><button type="button" className={ASK_PRIMARY_CLASS} disabled={!canContinue} onClick={() => void continueAssignment(false)}>{COPY.continueAssignment}</button>{hasRemainingRequirements ? <button type="button" className={ASK_CONTROL_CLASS} disabled={!canContinue || !!correction.trim()} onClick={() => void continueAssignment(true)}>{COPY.continueRemaining}</button> : null}</div></div> : null}
    <div className="flex flex-wrap gap-2"><button type="button" className={ASK_PRIMARY_CLASS} disabled={locked || loadingAsset || pairing || !source || !sourceCapture || !goal.trim() || !state.worker?.providerReady || state.worker.runtime !== 'ready'} onClick={() => void start()}>{active ? COPY.starting : COPY.start}</button>
      {state.view && !['idle', 'published', 'failed', 'stopped', 'expired', 'unsupported'].includes(state.view.phase) ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => state.controller?.stop()}>{COPY.stop}</button> : null}
      {state.view?.taskId && !active ? <button type="button" className={ASK_CONTROL_CLASS} disabled={!canResetTask || pairing} onClick={() => void resetTask()}>{COPY.newTask}</button> : null}
      {selected && selected.measurement.changedPixels === 0 ? <p className="text-[12px] text-secondary">{COPY.noChangesToKeep}</p> : null}
      {selected && selected.measurement.changedPixels !== 0 && selected.review === 'accepted' && state.view && ['ready', 'partial', 'unsupported'].includes(state.view.phase) ? <button type="button" className={ASK_PRIMARY_CLASS} onClick={() => void state.controller?.keep()}>{COPY.keep}</button> : null}
      {selected && selected.measurement.changedPixels !== 0 && selected.review !== 'accepted' && selected.hardChecks === 'passed' && state.view && ['ready', 'partial', 'unsupported'].includes(state.view.phase) ? <button type="button" className={ASK_PRIMARY_CLASS} onClick={() => void state.controller?.keep('human')}>{COPY.keepAfterReview}</button> : null}</div>
  </section>;
}

function GeneralImageThumbnail({ pixels, assetId, role, className = 'h-10 w-10' }: Readonly<{ pixels: GeneralImagePixels; assetId: string; role: 'source' | 'reference' | 'candidate'; className?: string }>) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void createGeneralImagePreview(pixels, assetId, role).then(preview => { if (current) setUrl(preview.dataUrl); }, () => { if (current) setUrl(null); });
    return () => { current = false; };
  }, [assetId, pixels, role]);
  return url ? <img className={`${className} rounded object-contain`} src={url} alt="" /> : <div className={`${className} rounded border border-border`} aria-hidden="true" />;
}

function TaskActivity({ view, source, selected, onSelect }: Readonly<{ view: GeneralImageTaskView; source: GeneralImageAsset | null; selected: GeneralImageCandidate | null; onSelect: (id: string) => void }>) {
  const reviewBasis = selected === null ? null : selected.review === 'accepted' ? COPY.modelAccepted : selected.review === 'pending' ? COPY.modelReviewInProgress : selected.review === 'unreviewed' ? selected.reviewSummary === 'No visual evidence was shared with the model.' ? COPY.notReviewed : COPY.criticUnavailable : COPY.modelRequestedChanges;
  return <div className="grid gap-2">{view.summary ? <p className="text-[12px] text-secondary">{view.summary}</p> : null}{view.error ? <p role="status" className="text-[12px] text-primary">{view.error}</p> : null}{view.unmet.length ? <p className="text-[12px] text-secondary">{COPY.unmet} {view.unmet.join(' ')}</p> : null}<p role="status" aria-live="polite" aria-atomic="true" className="text-[12px] text-primary">{COPY.phase}: <span className="text-secondary">{view.phase}</span>{view.phase === 'needs-input' && view.question ? <span className="sr-only"> {COPY.question} {view.question.text}</span> : null}</p>
    {selected ? <div className="grid gap-2 rounded border border-border p-2"><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{source ? <div className="grid gap-1"><span className="text-[11px] text-secondary">{COPY.source}</span><GeneralImageThumbnail pixels={source} assetId="source-review" role="source" className="max-h-64 min-h-32 w-full" /></div> : null}<div className="grid gap-1"><span className="text-[11px] text-secondary">{COPY.candidate}</span><GeneralImageThumbnail pixels={selected.pixels} assetId={selected.id} role="candidate" className="max-h-64 min-h-32 w-full" /></div></div><p className="text-[12px] text-primary">{selected.reviewSummary}</p><p className="text-[11px] text-secondary">{generalImageMeasurementCopy(selected.measurement)}</p><p className="text-[11px] text-secondary">{COPY.reviewBasis}: {reviewBasis} {selected.hardChecks === 'passed' ? COPY.hardChecksPassed : COPY.hardChecksFailed}</p></div> : null}
    {view.observations.length ? <div className="grid gap-1 rounded border border-border p-2"><p className="text-[12px] text-primary">{COPY.localFindings}</p>{view.observations.map(observation => <p key={observation.sequence} className="text-[11px] leading-4 text-secondary">{'report' in observation ? generalImageProgramFindingCopy(observation.report.summary, observation.report.measurements) : `${observation.diagnostic.stage}: ${observation.diagnostic.code}`}</p>)}</div> : null}
    {view.journal.length ? <div className="grid gap-1"><p className="text-[12px] text-primary">{COPY.activity}</p>{view.journal.map(entry => <p key={entry.sequence} className="text-[11px] leading-4 text-secondary">{entry.summary}</p>)}</div> : null}
    {view.candidates.length ? <div className="grid gap-2"><p className="text-[12px] text-primary">{COPY.candidates}</p>{view.candidates.map(candidate => <button type="button" key={candidate.id} aria-pressed={selected?.id === candidate.id} className={`focus-ring grid gap-1 rounded border p-2 text-left ${selected?.id === candidate.id ? 'border-action-border bg-accent-surface' : 'border-border bg-panel-raised'}`} onClick={() => onSelect(candidate.id)}>
      <GeneralImageThumbnail pixels={candidate.pixels} assetId={candidate.id} role="candidate" /><span className="text-[12px] text-primary">{candidate.summary}</span><span className="text-[11px] text-secondary">{candidate.review}</span></button>)}</div> : null}
  </div>;
}
