import { useEffect, useId, useMemo, useState } from 'react';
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
import { createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import { dimensionText } from '@/lib/shell/copyFormat';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

export interface GeneralImageTaskPanelProps {
  readonly initialGoal: string;
  readonly onClose: () => void;
  readonly pairWorker: (pairingAddress: string) => Promise<Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }> | null>;
  readonly readAsset: (file: File, role: GeneralImageAssetRole) => Promise<GeneralImageAsset | null>;
  readonly captureCurrentPhoto: () => Promise<GeneralImageCapture | null>;
}

interface PanelState {
  readonly controller: GeneralImageTaskController | null;
  readonly worker: GeneralImageWorkerStatus | null;
  readonly view: GeneralImageTaskView | null;
  readonly error: string | null;
}

const MAX_ASSETS = 8;

function isActive(view: GeneralImageTaskView | null): boolean {
  return view?.phase === 'planning' || view?.phase === 'experimenting' || view?.phase === 'reviewing' || view?.phase === 'publishing';
}

function selectedCandidate(view: GeneralImageTaskView | null): GeneralImageCandidate | null {
  if (!view?.selectedCandidateId) return null;
  return view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null;
}
function currencyFromMicros(micros: number): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(micros / 1_000_000);
}

export function GeneralImageTaskPanel({ initialGoal, onClose, pairWorker, readAsset, captureCurrentPhoto }: GeneralImageTaskPanelProps) {
  const [goal, setGoal] = useState(initialGoal);
  const [pairingAddress, setPairingAddress] = useState('');
  const [assets, setAssets] = useState<readonly GeneralImageAsset[]>([]);
  const [sourceCapture, setSourceCapture] = useState<GeneralImageCapture | null>(null);
  const [sharePreviews, setSharePreviews] = useState(false);
  const [allowImageServices, setAllowImageServices] = useState(false);
  const [maxCostMicros, setMaxCostMicros] = useState(0);
  const [state, setState] = useState<PanelState>({ controller: null, worker: null, view: null, error: null });
  const [loadingAsset, setLoadingAsset] = useState(false);
  const [correction, setCorrection] = useState('');
  const id = useId();
  const source = assets.find(asset => asset.role === 'source') ?? null;
  const mask = assets.find(asset => asset.role === 'mask') ?? null;
  const active = isActive(state.view);
  const selected = selectedCandidate(state.view);

  useEffect(() => {
    const controller = state.controller;
    if (!controller) return;
    setState(previous => ({ ...previous, view: controller.getSnapshot() }));
    return controller.subscribe(() => setState(previous => previous.controller === controller
      ? { ...previous, view: controller.getSnapshot() }
      : previous));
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
      if (!asset) { setState(previous => ({ ...previous, error: COPY.decodeFailed })); return; }
      if (role === 'mask' && source && (asset.width !== source.width || asset.height !== source.height)) {
        setState(previous => ({ ...previous, error: COPY.maskDimensions })); return;
      }
      setAssets(previous => [...previous.filter(item => item.role !== role || role === 'reference'), asset]);
      if (role === 'source') setSourceCapture(null);
      setState(previous => ({ ...previous, error: null }));
    } finally { setLoadingAsset(false); }
  }

  async function useCurrentPhoto() {
    if (loadingAsset || assets.length >= MAX_ASSETS) return;
    setLoadingAsset(true);
    try {
      const capture = await captureCurrentPhoto();
      if (!capture) { setState(previous => ({ ...previous, error: COPY.noSource })); return; }
      setAssets(previous => [...previous.filter(asset => asset.role !== 'source'), capture.asset]);
      setSourceCapture(capture);
      setState(previous => ({ ...previous, error: null }));
    } finally { setLoadingAsset(false); }
  }

  async function start() {
    if (!source) { setState(previous => ({ ...previous, error: COPY.noSource })); return; }
    if (!pairingAddress.trim()) { setState(previous => ({ ...previous, error: COPY.noPairing })); return; }
    const controller = state.controller;
    if (!controller || !state.worker?.providerReady || state.worker.runtime !== 'ready') { setState(previous => ({ ...previous, error: COPY.unavailable })); return; }
    try {
      await controller.start({ goal, assets, binding: sourceCapture?.binding ?? null, sharePreviews, maxImageCostMicros: allowImageServices ? maxCostMicros : 0 });
    } catch { setState(previous => ({ ...previous, error: COPY.unavailable })); }
  }

  async function pair() {
    if (!pairingAddress.trim() || active) { if (!pairingAddress.trim()) setState(previous => ({ ...previous, error: COPY.noPairing })); return; }
    try {
      const paired = await pairWorker(pairingAddress.trim());
      if (!paired) { setState(previous => ({ ...previous, error: COPY.unavailable })); return; }
      setState({ controller: paired.controller, worker: paired.status, view: paired.controller.getSnapshot(), error: paired.status.runtime === 'ready' && paired.status.providerReady ? null : COPY.unavailable });
    } catch { setState(previous => ({ ...previous, error: COPY.unavailable })); }
  }

  return <section className="grid gap-3 rounded border border-border bg-panel p-3" aria-labelledby={`${id}-title`} data-general-image-task="true">
    <div className="flex items-start justify-between gap-3"><div><h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h3>
      <p className="mt-1 text-[12px] leading-5 text-secondary">{COPY.intro}</p></div>
      <button type="button" className={ASK_CONTROL_CLASS} onClick={onClose}>{COPY.close}</button></div>
    <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-goal`}>{COPY.prompt}
      <textarea id={`${id}-goal`} className="focus-ring min-h-20 rounded border border-control bg-input p-2 text-[12px] text-primary" value={goal} onChange={event => setGoal(event.target.value)} disabled={active} /></label>
    <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-pairing`}>{COPY.pairing}
      <input id={`${id}-pairing`} aria-label={COPY.pairing} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" type="password" autoComplete="off" value={pairingAddress} onChange={event => { state.controller?.dispose(); setPairingAddress(event.target.value); setState({ controller: null, worker: null, view: null, error: null }); }} disabled={active} />
      <span className="text-[11px] leading-4 text-secondary">{COPY.pairingMeaning}</span></label>
    <div className="flex flex-wrap items-center gap-2"><button type="button" className={ASK_CONTROL_CLASS} disabled={active} onClick={() => void pair()}>{COPY.pair}</button>
      {state.worker ? <p role="status" className="text-[11px] leading-4 text-secondary">{state.worker.runtime === 'ready' && state.worker.providerReady ? COPY.paired : COPY.unavailable} {state.worker.workerId} · {state.worker.provider} / {state.worker.model}</p> : null}</div>
    <div className="grid gap-2"><div className="flex flex-wrap items-center gap-2"><button type="button" className={ASK_CONTROL_CLASS} onClick={() => void useCurrentPhoto()} disabled={loadingAsset || active}>{COPY.useCurrentPhoto}</button>
      <label className={ASK_CONTROL_CLASS}>{COPY.addReference}<input className="sr-only" type="file" accept="image/*" onChange={event => void addFile('reference', event)} disabled={loadingAsset || active} /></label>
      <label className={ASK_CONTROL_CLASS}>{COPY.addMask}<input className="sr-only" type="file" accept="image/*" onChange={event => void addFile('mask', event)} disabled={loadingAsset || active} /></label></div>
      <p className="text-[11px] leading-4 text-secondary">{COPY.currentPhotoMeaning}</p>
      {assets.map(asset => <div key={asset.id} className="flex items-center gap-2 rounded border border-border p-2"><GeneralImageThumbnail pixels={asset} assetId={asset.id} role={asset.role === 'source' ? 'source' : 'reference'} />
        <p className="min-w-0 flex-1 truncate text-[12px] text-primary">{asset.role}: {asset.name} <span className="text-secondary">{dimensionText(asset.width, asset.height)}</span></p>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={active} onClick={() => { setAssets(previous => previous.filter(value => value.id !== asset.id)); if (asset.role === 'source') setSourceCapture(null); }}>{COPY.remove}</button></div>)}</div>
    <fieldset className="grid gap-2 rounded border border-border p-3"><legend className="px-1 text-[12px] text-primary">{COPY.sharing}</legend>
      <p className="text-[11px] leading-4 text-secondary">{sharing || COPY.noSharing}</p>
      <label className="flex items-start gap-2 text-[12px] text-primary"><input type="checkbox" checked={sharePreviews} disabled={active} onChange={event => setSharePreviews(event.target.checked)} /><span>{COPY.previews}<span className="mt-1 block text-[11px] leading-4 text-secondary">{COPY.previewsMeaning}</span></span></label>
      <label className="flex items-start gap-2 text-[12px] text-primary"><input type="checkbox" checked={allowImageServices} disabled={active} onChange={event => setAllowImageServices(event.target.checked)} /><span>{COPY.imageServices}<span className="mt-1 block text-[11px] leading-4 text-secondary">{COPY.imageServicesMeaning}</span></span></label>
      {allowImageServices ? <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-cost`}>{COPY.maxCost}<input id={`${id}-cost`} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" type="number" min="0" step="0.01" value={maxCostMicros / 1_000_000} disabled={active} onChange={event => setMaxCostMicros(Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000)))} /><span className="text-[11px] text-secondary">{currencyFromMicros(maxCostMicros)} maximum. Planner calls may use the paired provider. {state.worker?.imageService ? `${state.worker.imageService.provider} / ${state.worker.imageService.model}: up to ${currencyFromMicros(state.worker.imageService.maxCostMicrosPerCall)} per image call.` : ''}</span></label> : null}</fieldset>
    {state.error ? <p role="status" className="rounded border border-danger bg-danger-surface p-2 text-[12px] leading-5 text-primary">{state.error}</p> : null}
    {state.view ? <TaskActivity view={state.view} source={source} selected={selected} onSelect={candidate => state.controller?.selectCandidate(candidate)} /> : null}
    {state.view?.phase === 'needs-input' && state.view.question ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); if (correction.trim()) { void state.controller?.answer(correction.trim()); setCorrection(''); } }}><p className="text-[12px] text-primary">{COPY.question}</p><p className="text-[12px] text-secondary">{state.view.question.text}</p><div className="flex flex-wrap gap-2">{state.view.question.options.map(option => <button key={option} type="button" className={ASK_CONTROL_CLASS} onClick={() => void state.controller?.answer(option)}>{option}</button>)}</div><input className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" value={correction} onChange={event => setCorrection(event.target.value)} aria-label={COPY.answer} /><button type="submit" className={`${ASK_PRIMARY_CLASS} w-fit`}>{COPY.answer}</button></form> : null}
    {state.view?.candidates.length ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); if (correction.trim()) { void state.controller?.correct(correction.trim()); setCorrection(''); } }}><label className="grid gap-1 text-[12px] text-primary">{COPY.correction}<input className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" value={correction} onChange={event => setCorrection(event.target.value)} /></label><button type="submit" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={active}>{COPY.sendCorrection}</button></form> : null}
    <div className="flex flex-wrap gap-2"><button type="button" className={ASK_PRIMARY_CLASS} disabled={active || !source || !sourceCapture || !goal.trim() || !state.worker?.providerReady || state.worker.runtime !== 'ready'} onClick={() => void start()}>{active ? COPY.starting : COPY.start}</button>
      {state.view && !['idle', 'published', 'failed', 'stopped', 'unsupported'].includes(state.view.phase) ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => state.controller?.stop()}>{COPY.stop}</button> : null}
      {selected?.review === 'accepted' && (state.view?.phase === 'ready' || state.view?.phase === 'partial') ? <button type="button" className={ASK_PRIMARY_CLASS} onClick={() => void state.controller?.keep()}>{COPY.keep}</button> : null}</div>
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
  return <div className="grid gap-2"><p className="text-[12px] text-primary">{COPY.phase}: <span className="text-secondary">{view.phase}</span></p>
    {selected ? <div className="grid gap-2 rounded border border-border p-2"><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{source ? <div className="grid gap-1"><span className="text-[11px] text-secondary">Source</span><GeneralImageThumbnail pixels={source} assetId="source-review" role="source" className="max-h-64 min-h-32 w-full" /></div> : null}<div className="grid gap-1"><span className="text-[11px] text-secondary">Candidate</span><GeneralImageThumbnail pixels={selected.pixels} assetId={selected.id} role="candidate" className="max-h-64 min-h-32 w-full" /></div></div><p className="text-[12px] text-primary">{selected.reviewSummary}</p><p className="text-[11px] text-secondary">Changed {selected.measurement.changedPixels} of {selected.measurement.totalPixels} pixels. {selected.measurement.maxOutsideMaskDelta === null ? 'No mask was supplied.' : selected.measurement.maxOutsideMaskDelta === 0 ? 'Protected mask pixels remained unchanged.' : `Protected mask changed by up to ${selected.measurement.maxOutsideMaskDelta}.`}</p>{view.unmet.length ? <p className="text-[11px] text-secondary">Unmet: {view.unmet.join(' ')}</p> : null}{view.error ? <p role="status" className="text-[12px] text-primary">{view.error}</p> : null}</div> : null}
    {view.journal.length ? <div className="grid gap-1"><p className="text-[12px] text-primary">{COPY.activity}</p>{view.journal.map(entry => <p key={entry.sequence} className="text-[11px] leading-4 text-secondary">{entry.summary}</p>)}</div> : null}
    {view.candidates.length ? <div className="grid gap-2"><p className="text-[12px] text-primary">{COPY.candidates}</p>{view.candidates.map(candidate => <button type="button" key={candidate.id} className={`grid gap-1 rounded border p-2 text-left ${selected?.id === candidate.id ? 'border-action-border bg-accent-surface' : 'border-border bg-panel-raised'}`} onClick={() => onSelect(candidate.id)}>
      <GeneralImageThumbnail pixels={candidate.pixels} assetId={candidate.id} role="candidate" /><span className="text-[12px] text-primary">{candidate.summary}</span><span className="text-[11px] text-secondary">{candidate.review}</span></button>)}</div> : null}
  </div>;
}
