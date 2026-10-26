import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp, ImagePlus, Link2, ShieldCheck } from 'lucide-react';
import { dimensionText } from '@/lib/shell/copyFormat';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';
import { GENERAL_IMAGE_COPY as SHARED_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as COPY, generalImageAssetSummary, generalImagePaceMeaning, generalImageWorkerSummary } from './generalImageSetupCopy';
import type { SetupProps } from './generalImageWorkspaceTypes';

export function GeneralImageSetup(props: Readonly<SetupProps>) {
  const id = useId();
  const [expanded, setExpanded] = useState(props.mode === 'edit');
  const previousMode = useRef(props.mode);
  useEffect(() => {
    if (props.mode === 'summary' && previousMode.current !== 'summary') setExpanded(false);
    previousMode.current = props.mode;
  }, [props.mode]);
  const source = props.assets.find(asset => asset.role === 'source') ?? null;
  const visible = props.mode === 'edit' || expanded;
  if (!visible) {
    return <section aria-label={COPY.summary} className="grid gap-2 rounded border border-border bg-panel-raised p-3 animate-pop-in">
      <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="text-[12px] font-medium text-primary">{COPY.summary}</p><p className="mt-1 break-words text-[11px] leading-4 text-secondary">{props.goal || COPY.goal} · {source ? dimensionText(source.width, source.height) : COPY.noPhoto}</p></div><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setExpanded(true)}>{COPY.showSetup}<ChevronDown size={15} aria-hidden="true" /></button></div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-4 text-secondary"><span>{generalImageWorkerSummary(props.worker)}</span><span>{props.sharePreviews ? COPY.visualEvidenceOn : COPY.visualEvidenceOff}</span><span>{props.allowImageServices ? COPY.imageServicesOn : COPY.imageServicesOff}</span></div>
    </section>;
  }
  return <section aria-labelledby={`${id}-title`} className={`grid gap-3 animate-pop-in ${props.mode === 'edit' ? '' : 'rounded border border-border bg-panel p-3'}`}>
    {props.mode === 'edit' ? <h4 id={`${id}-title`} className="sr-only">{COPY.setup}</h4> : <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.setup}</h4><p className="mt-1 text-[11px] leading-4 text-secondary">{COPY.setupMeaning}</p></div><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setExpanded(false)}>{COPY.hideSetup}<ChevronUp size={15} aria-hidden="true" /></button></div>}
    <div className="grid gap-2">
      <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-goal`}>{COPY.goal}<textarea ref={props.goalInputRef} id={`${id}-goal`} className="focus-ring min-h-20 rounded border border-control bg-input p-2 text-[12px] text-primary" value={props.goal} maxLength={4000} onChange={event => props.onGoalChange(event.target.value)} disabled={props.locked} /></label>
    </div>
    <SetupStep icon={<ImagePlus size={16} aria-hidden="true" />} title={COPY.step(1, COPY.photoAndAssets)}>
      <div className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={props.onCapture} disabled={props.loadingAsset || props.locked}>{COPY.useCurrentPhoto}</button><FileButton label={COPY.addReference} role="reference" disabled={props.loadingAsset || props.locked} onAdd={props.onAddFile} /><FileButton label={COPY.addMask} role="mask" disabled={props.loadingAsset || props.locked} onAdd={props.onAddFile} /></div>
      <p className="text-[11px] leading-4 text-secondary">{COPY.currentPhotoMeaning} {COPY.maskMeaning}</p>
      {props.assets.map(asset => <div key={asset.id} className="flex items-center gap-2 rounded border border-border bg-panel p-2"><GeneralImagePreviewImage pixels={asset} assetId={asset.id} role={asset.role === 'source' ? 'source' : 'reference'} /><p className="min-w-0 flex-1 break-words text-[12px] text-primary">{generalImageAssetSummary(asset.name, asset.width, asset.height, asset.role)}</p><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={props.locked} onClick={() => props.onRemoveAsset(asset.id)}>{COPY.remove}</button></div>)}
    </SetupStep>
    <div className="border-b border-border pb-3"><PaceSelect id={`${id}-pace`} descriptionId={`${id}-pace-description`} pace={props.pace} disabled={props.locked} onPaceChange={props.onPaceChange} /></div>
    <SetupStep icon={<Link2 size={16} aria-hidden="true" />} title={COPY.step(2, COPY.pairing)}>
      <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-pairing`}>{COPY.pairingAddress}<input id={`${id}-pairing`} aria-label={COPY.pairingAddress} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" type="password" autoComplete="off" value={props.pairingAddress} onChange={event => props.onPairingAddressChange(event.target.value)} disabled={props.locked} /><span className="text-[11px] leading-4 text-secondary">{COPY.pairingMeaning}</span></label>
      <div className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={props.locked || props.pairing} onClick={props.onPair}>{props.pairing ? COPY.checkingWorker : COPY.checkWorker}</button>{props.worker ? <p className="break-words text-[11px] leading-4 text-secondary">{generalImageWorkerSummary(props.worker)}</p> : null}</div>
    </SetupStep>
    <SetupStep icon={<ShieldCheck size={16} aria-hidden="true" />} title={COPY.step(3, COPY.sharing)}>
      <p className="text-[11px] leading-4 text-secondary">{props.assets.length ? props.assets.map(asset => generalImageAssetSummary(asset.name, asset.width, asset.height, asset.role)).join(' · ') : COPY.noSharing}</p><p className="text-[11px] leading-4 text-secondary">{COPY.modelSharing}</p>
      <CheckRow checked={props.sharePreviews} disabled={props.locked} label={COPY.previews} meaning={COPY.previewsMeaning} onChange={props.onSharePreviewsChange} />
      <CheckRow checked={props.allowImageServices} disabled={props.locked} label={COPY.imageServices} meaning={COPY.imageServicesMeaning} onChange={props.onAllowImageServicesChange} />
      {props.allowImageServices ? <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-cost`}>{COPY.maximumCost}<input id={`${id}-cost`} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" type="number" min="0" max="100" step="0.01" value={props.maxCostMicros / 1_000_000} disabled={props.locked} onChange={event => props.onMaxCostMicrosChange(Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000)))} /><span className="text-[11px] leading-4 text-secondary">{props.costDisclosure}</span></label> : null}
    </SetupStep>
  </section>;
}

function PaceSelect({ id, descriptionId, pace, disabled, onPaceChange }: Readonly<{ id: string; descriptionId: string; pace: SetupProps['pace']; disabled: boolean; onPaceChange: SetupProps['onPaceChange'] }>) { return <div className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-end sm:gap-2"><label className="grid gap-1 text-[12px] text-primary" htmlFor={id}>{PROGRESS_COPY.pace}<select id={id} aria-describedby={descriptionId} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary" value={pace} disabled={disabled} onChange={event => onPaceChange(event.target.value as SetupProps['pace'])}><option value="until-accepted">{SHARED_COPY.paceUntilAccepted}</option><option value="until-complete">{SHARED_COPY.paceUntilComplete}</option><option value="each-candidate">{SHARED_COPY.paceEachCandidate}</option></select></label><p id={descriptionId} className="text-[11px] leading-4 text-secondary">{generalImagePaceMeaning(pace)}</p></div>; }
function SetupStep({ icon, title, children }: Readonly<{ icon: ReactNode; title: string; children: ReactNode }>) { return <section className="grid gap-2 border-b border-border pb-3 last:border-b-0 last:pb-0"><div className="flex items-center gap-2 text-[12px] font-medium text-primary">{icon}{title}</div>{children}</section>; }
function FileButton({ label, role, disabled, onAdd }: Readonly<{ label: string; role: 'reference' | 'mask'; disabled: boolean; onAdd: SetupProps['onAddFile'] }>) { return <label className={`focus-ring-within min-h-11 ${ASK_CONTROL_CLASS}`}><span>{label}</span><input className="sr-only" type="file" accept="image/*" disabled={disabled} onChange={event => onAdd(role, event)} /></label>; }
function CheckRow({ checked, disabled, label, meaning, onChange }: Readonly<{ checked: boolean; disabled: boolean; label: string; meaning: string; onChange: (value: boolean) => void }>) { return <label className="flex min-h-11 items-start gap-2 border-t border-border py-2 text-[12px] text-primary"><input aria-label={label} className="mt-1 min-h-4 min-w-4" type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /><span>{label}<span className="mt-1 block text-[11px] leading-4 text-secondary">{meaning}</span></span></label>; }
