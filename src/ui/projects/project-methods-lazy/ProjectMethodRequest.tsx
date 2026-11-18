import { useId, useRef } from 'react';
import { ProjectMethodEngineCard, useProjectMethodAuthoringConnection, type ProjectMethodEngineCardProps } from './ProjectMethodEngineCard';
import type { HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY, SECTION } from './projectMethodsStyles';

interface Props extends Omit<ProjectMethodEngineCardProps, 'engine' | 'request' | 'onUseOnDevice'> {
  readonly settings: HandBuiltMethodSettings;
  readonly engineBusy: boolean;
  readonly blockedReason: string | null;
  readonly onSettingsChange: (settings: HandBuiltMethodSettings) => void;
  readonly onTry: () => void;
  readonly onUseOnDevice: () => void;
  readonly onReturnToResults?: () => void;
}

function marginPercent(margin: number) {
  return Math.round(margin * 1000) / 10;
}

export function projectMethodSettingsSummary(settings: HandBuiltMethodSettings): string {
  return COPY.handSummary(settings.background === '#ffffff' ? 'white' : 'grey', marginPercent(settings.margin), settings.shadow, settings.anchorClipped === true);
}

export function ProjectMethodRequest({ settings, engineBusy, blockedReason, onSettingsChange, onTry, onUseOnDevice, onReturnToResults, ...engineProps }: Props) {
  const engine = useProjectMethodAuthoringConnection();
  const canWrite = engine.client !== null;
  const blockedReasonId = useId();
  const onDeviceDetails = useRef<HTMLDetailsElement>(null);
  const marginSlider = useRef<HTMLInputElement>(null);
  const useOnDevice = () => {
    if (onDeviceDetails.current) onDeviceDetails.current.open = true;
    marginSlider.current?.focus();
    onUseOnDevice();
  };
  const name = <label className="grid max-w-sm gap-1 text-[12px] text-primary">{COPY.nameLabel}
    <input aria-describedby={!canWrite && blockedReason === COPY.handNameNeeded ? blockedReasonId : undefined}
      className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary" maxLength={80} disabled={engineBusy}
      onChange={event => onSettingsChange({ ...settings, name: event.currentTarget.value })} value={settings.name} />
  </label>;
  const engineCard = __AGENTIC_PROVIDERS__ ? <ProjectMethodEngineCard {...engineProps} engine={engine} key="engine" onUseOnDevice={useOnDevice} request={settings.request} /> : null;
  const handForm = <div className="grid gap-3" data-project-method-hand-choice="true">
    <fieldset className="grid gap-3" disabled={engineBusy}>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
        <label className="grid w-56 gap-1 text-[12px] text-primary">
          <span>{COPY.margin} <span aria-hidden="true" className="ml-1 tabular-nums text-secondary">{COPY.marginValue(marginPercent(settings.margin))}</span></span>
          <input max={20} min={5} onChange={event => onSettingsChange({ ...settings, margin: Number(event.currentTarget.value) / 100 })}
            ref={marginSlider} step="any" type="range" value={settings.margin * 100} />
        </label>
        <fieldset className="flex flex-wrap items-center gap-3 text-[12px] text-primary"><legend className="mb-1">{COPY.background}</legend>
          {([['#ffffff', COPY.white], ['#f2f2f2', COPY.lightGrey]] as const).map(([value, label]) => <label className="flex items-center gap-1" key={value}>
            <input checked={settings.background === value} name="project-method-background" onChange={() => onSettingsChange({ ...settings, background: value })} type="radio" />{label}
          </label>)}
        </fieldset>
        <fieldset className="flex flex-wrap items-center gap-3 text-[12px] text-primary"><legend className="mb-1">{COPY.shadow}</legend>
          {([['keep', COPY.keepShadow], ['remove', COPY.removeShadow]] as const).map(([value, label]) => <label className="flex items-center gap-1" key={value}>
            <input checked={settings.shadow === value} name="project-method-shadow" onChange={() => onSettingsChange({ ...settings, shadow: value })} type="radio" />{label}
          </label>)}
        </fieldset>
      </div>
      <label className="flex w-fit items-center gap-1.5 text-[12px] text-primary">
        <input checked={settings.anchorClipped === true} onChange={event => onSettingsChange({ ...settings, anchorClipped: event.currentTarget.checked })} type="checkbox" />
        {COPY.anchorClipped}
      </label>
    </fieldset>
    <p className="text-[12px] text-secondary" role="status">{projectMethodSettingsSummary(settings)}</p>
    {!canWrite ? name : null}
    <div className="flex flex-wrap items-center gap-2">
      <button aria-describedby={blockedReason ? blockedReasonId : undefined} className={`${PRIMARY} w-fit`}
        disabled={engineBusy || blockedReason !== null} onClick={onTry} type="button">{COPY.tryOnSamples}</button>
      {blockedReason ? <p className="text-[12px] text-secondary" id={blockedReasonId}>{blockedReason}</p> : null}
    </div>
  </div>;
  return <section aria-labelledby="project-methods-request" className={SECTION}>
    <h3 className="text-sm font-semibold text-primary" id="project-methods-request">{COPY.requestTitle}</h3>
    {canWrite ? [
      <div className="grid gap-3" key="description">
        <label className="grid gap-1 text-[12px] text-primary">{COPY.requestLabel}
          <textarea className="focus-ring min-h-16 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary" maxLength={500} disabled={engineBusy}
            onChange={event => onSettingsChange({ ...settings, request: event.currentTarget.value })} value={settings.request} />
        </label>
        {name}
      </div>,
      engineCard,
      <details className="border-t border-border pt-3" key="secondary" ref={onDeviceDetails}>
        <summary className="focus-ring w-fit cursor-pointer text-[12px] text-primary">{COPY.handTitle}</summary>
        <div className="pt-3">{handForm}</div>
      </details>,
    ] : [<div key="local">{handForm}</div>, engineCard]}
    {onReturnToResults ? <button className={`${BUTTON} w-fit`} disabled={engineBusy} onClick={onReturnToResults} type="button">{COPY.engineReturnToSamples}</button> : null}
  </section>;
}
