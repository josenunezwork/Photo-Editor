import { ENGINE_CONNECTION_COPY, REPLAY_ENGINE_WORKER_ID } from './generalImageConnectionCopy';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';
import { dimensionText } from '@/lib/shell/copyFormat';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { desktopEngineStart } from './desktopEngineStart';
import { GeneralImagePreviewImage, generalImagePreviewStyle } from './GeneralImagePreviewImage';
import { GeneralImagePaceControl } from './GeneralImagePaceControl';
import { GeneralImageReconnect, useGeneralImageReconnect } from './GeneralImageReconnect';
import { EngineDoorSeat } from './engineDoorSeat';
import { EngineSignal } from './EngineSignal';
import { generalImageConnection, generalImageSessionAddress } from './generalImageConnection';
import { GENERAL_IMAGE_COPY as SHARED_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as COPY, generalImageAssetSummary, generalImageEngineSetupCopy, generalImageModelMoney, generalImageRoutingSummary, generalImageServiceName, generalImageWorkerSummary } from './generalImageSetupCopy';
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
  const regionCapabilities = props.regionCapabilities ?? [];
  const record = props.mode === 'summary';
  const visible = props.mode === 'edit' || expanded;
  const serviceName = generalImageServiceName(props.worker);
  // A request sent from Ask's own box is its words, not a second box: Change Request opens the box, and an emptied
  // request keeps it open. The textarea stays mounted (hidden) so focus and the goal ref never move between elements.
  const [requestOpen, setRequestOpen] = useState(!props.requestFromAsk || !props.goal.trim());
  const requestHidden = !requestOpen && props.goal.trim() !== '';
  const focusRequest = useRef(false);
  const goalRef = props.goalInputRef;
  useEffect(() => { if (!props.goal.trim()) setRequestOpen(true); }, [props.goal]);
  useEffect(() => {
    if (requestOpen && focusRequest.current) { focusRequest.current = false; goalRef.current?.focus(); }
  }, [requestOpen, goalRef]);
  const engineSetup = generalImageEngineSetupCopy();
  const appEngine = engineSetup.mode === 'app';
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const { reconnect, reconnecting } = useGeneralImageReconnect();
  const [reconnectAddress, setReconnectAddress] = useState<string | null>(null);
  const [startAddress, setStartAddress] = useState<string | null>(null);
  const connectStatus = useRef<HTMLParagraphElement>(null);
  const focusConnection = useRef(false);
  const localReady = props.worker?.runtime === 'ready' && props.worker.providerReady;
  const showReconnect = reconnecting || connection.needsReconnect === true || (reconnectAddress !== null && (props.pairing || !props.worker));
  const pairAfterAddressChange = useRef(false);
  const pairAfterStart = useRef(false);
  const mounted = useRef(true);
  const { onPair, pairing, pairingAddress } = props;
  const latestPairing = useRef({ worker: props.worker, pairingAddress, pairing, reconnecting, onPair, onPairingAddressChange: props.onPairingAddressChange });
  latestPairing.current = { worker: props.worker, pairingAddress, pairing, reconnecting, onPair, onPairingAddressChange: props.onPairingAddressChange };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!pairAfterAddressChange.current || reconnectAddress !== pairingAddress || reconnecting || pairing) return;
    pairAfterAddressChange.current = false;
    onPair();
  }, [onPair, pairing, pairingAddress, reconnectAddress, reconnecting]);
  useEffect(() => {
    if (!pairAfterStart.current || startAddress !== pairingAddress || reconnecting || pairing) return;
    pairAfterStart.current = false;
    setStartAddress(null);
    onPair();
  }, [onPair, pairing, pairingAddress, reconnecting, startAddress]);
  useEffect(() => {
    if (showReconnect || !focusConnection.current) return;
    focusConnection.current = false;
    if (document.activeElement === document.body) connectStatus.current?.focus({ preventScroll: true });
  }, [showReconnect]);
  function startDesktopEngine(event: ReactMouseEvent<HTMLButtonElement>) {
    focusConnection.current = true;
    void desktopEngineStart.start(event, () => {
      void generalImageConnection.discover();
      if (!mounted.current) return;
      const address = generalImageSessionAddress();
      if (!address) return;
      const current = latestPairing.current;
      if (!current.worker && address === current.pairingAddress) {
        if (!current.reconnecting && !current.pairing) current.onPair();
        return;
      }
      pairAfterStart.current = true;
      setStartAddress(address);
      current.onPairingAddressChange(address);
    });
  }
  function reconnectEngine() {
    focusConnection.current = true;
    if (props.worker) props.onPairingAddressChange('');
    void reconnect(() => {
      const address = generalImageSessionAddress();
      if (!address) return;
      // Rebinding only pairs the worker. The form keeps the request and shows sharing choices before Start.
      props.onSharePreviewsChange(false);
      props.onAllowImageServicesChange(false, 'reconnect');
      props.onMaxCostMicrosChange(0);
      pairAfterAddressChange.current = true;
      setReconnectAddress(address);
      if (props.worker || address !== pairingAddress) props.onPairingAddressChange(address);
    });
  }
  if (!visible) return <section aria-label={COPY.summary} className="grid gap-1 border-t border-border py-2 animate-pop-in"><div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="text-[12px] font-medium text-primary">{COPY.summary}</p><p className="mt-1 break-words text-[11px] leading-4 text-secondary">{props.goal || COPY.goal} · {source ? dimensionText(source.width, source.height) : COPY.noPhoto}</p></div><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setExpanded(true)}>{COPY.showSetup}</button></div><p className="text-[11px] leading-4 text-secondary">{[COPY.modelAllowance(generalImageModelMoney(props.maxModelCostMicros)), props.sharePreviews ? COPY.visualEvidenceOn : COPY.visualEvidenceOff, props.allowImageServices ? COPY.imageServicesOn : COPY.imageServicesOff].join(' · ')}</p></section>;
  if (!record) {
    const connected = localReady && !showReconnect;
    const engineState = props.worker?.workerId === REPLAY_ENGINE_WORKER_ID ? 'replay' : connected ? 'connected' : props.pairing ? 'connecting' : props.worker?.runtime === 'ready' && !props.worker.providerReady ? 'model-missing' : props.worker ? 'unavailable' : 'not-running';
    const selectionLabel = props.selectionChoice === 'protected' ? COPY.selectionProtected : props.selectionChoice === 'ignore' ? COPY.selectionIgnore : COPY.selectionEditable;
    const paceLabel = props.pace === 'until-complete' ? SHARED_COPY.paceUntilComplete : props.pace === 'each-candidate' ? SHARED_COPY.paceEachCandidate : SHARED_COPY.paceUntilAccepted;
    const routing = generalImageRoutingSummary(props.worker);
    const addressField = <section aria-label={COPY.pairing} className="flex flex-wrap items-end gap-2"><label className="grid min-w-0 flex-1 gap-1 text-[12px] text-primary" htmlFor={`${id}-pairing`}>{COPY.pairingAddress}<input id={`${id}-pairing`} aria-label={COPY.pairingAddress} className="control-field focus-ring h-7 rounded bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" type="password" autoComplete="off" value={props.pairingAddress} onChange={event => { setReconnectAddress(null); setStartAddress(null); pairAfterStart.current = false; props.onPairingAddressChange(event.target.value); }} disabled={props.locked || reconnecting} /><span className="text-[11px] leading-4 text-secondary">{COPY.pairingMeaning}</span></label><button type="button" className={ASK_CONTROL_CLASS} disabled={props.locked || props.pairing || reconnecting} onClick={props.onPair}><SteadyLabel busy={props.pairing} rest={COPY.checkWorker} working={COPY.checkingWorker} /></button></section>;
    // With Ask's words carried in and the photo captured, only the request, the sharing sentence, its choices and Start
    // stay in the open; references, a mask and the edit area fold into one closed More options after the choices.
    const compact = requestHidden && source !== null;
    const fileButtons = <>
      <FileButton label={COPY.addReference} role="reference" disabled={props.loadingAsset || props.locked} onAdd={props.onAddFile} />
      <FileButton label={COPY.addMask} role="mask" disabled={props.loadingAsset || props.locked} onAdd={props.onAddFile} />
    </>;
    const editArea = <details data-general-image-edit-area="true">
      <summary className="focus-ring inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11">{COPY.editArea(selectionLabel)}</summary>
      <div className="grid gap-2">
        <fieldset className="grid gap-1" disabled={props.locked || props.loadingAsset}><legend className="text-[12px] text-primary">{COPY.selectionChoice}</legend><p className="text-[11px] leading-4 text-secondary">{props.capturedSelection === false ? COPY.selectionUnavailable : COPY.selectionMeaning}</p><RadioGroup label={COPY.selectionChoice} hideLabel name={`${id}-selection`} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" value={props.selectionChoice} onValueChange={value => props.onSelectionChoiceChange(value as typeof props.selectionChoice)} options={[{ value: 'editable', label: COPY.selectionEditable }, { value: 'protected', label: COPY.selectionProtected }, { value: 'ignore', label: COPY.selectionIgnore }]} /></fieldset>
        <p className="text-[11px] leading-4 text-secondary">{COPY.maskMeaning}</p>
      </div>
    </details>;
    return <section aria-labelledby={`${id}-title`} className="grid gap-3 animate-pop-in">
      <h4 id={`${id}-title`} className="sr-only">{COPY.setup}</h4>
      <section aria-label={COPY.stepConnect} data-general-image-step="connect" className={engineState === 'connected' ? 'grid gap-1' : 'grid gap-1 border-b border-border pb-3'}>
        {showReconnect ? <GeneralImageReconnect phase={connection.phase} reconnecting={reconnecting || pairing || pairAfterAddressChange.current}
          disabled={props.locked || props.loadingAsset} onReconnect={reconnectEngine} />
          // No engine yet: the engine door's body, whose one button starts it (desktop) or copies its start command
          // (browser); the address field lives only inside the door's fix state.
          : engineState === 'not-running' && connection.phase !== 'connected'
            ? <div data-general-image-engine-status="not-running"><EngineDoorSeat statusRef={connectStatus} onStart={startDesktopEngine} address={addressField} addressLabel={engineSetup.addressDisclosure} addressOpen={!appEngine && props.addressOpen === true} /></div>
            : <p ref={connectStatus} tabIndex={-1} role="status" data-general-image-engine-status={engineState} className={`flex items-start gap-2 ${engineState === 'connected' ? 'text-[11px] leading-4 text-secondary' : 'text-[12px] leading-5 text-primary'}`}>
              <span aria-hidden="true" className="inline-flex h-5 w-4 shrink-0 items-center justify-center"><EngineSignal tone={engineState === 'replay' || engineState === 'connected' ? 'ready' : engineState === 'connecting' || engineState === 'not-running' ? 'checking' : 'action'} live={connected} still={engineState === 'not-running'} /></span>
              {engineState === 'replay' ? <span>{ENGINE_CONNECTION_COPY.replay}</span> : engineState === 'connected' ? <span>{COPY.workerReady}</span> : engineState === 'connecting' ? <span>{COPY.engineConnecting}</span> : engineState === 'model-missing' ? <span>{ENGINE_CONNECTION_COPY.modelMissing} {ENGINE_CONNECTION_COPY.providerSetup}</span> : <span>{COPY.workerUnavailable}</span>}
            </p>}
        {/* A lost pairing, or an engine this tab reaches that the form has not paired yet: the address stays one step away, as in the door. */}
        {showReconnect || (!connected && engineState !== 'replay' && !(engineState === 'not-running' && connection.phase !== 'connected'))
          ? <details data-general-image-address="true" open={(!appEngine && props.addressOpen === true) || undefined}>
            <summary className="focus-ring inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11">{engineSetup.addressDisclosure}</summary>
            {addressField}
          </details> : null}
      </section>
      <section aria-label={COPY.stepRequest} data-general-image-step="request" className="grid gap-2 border-b border-border pb-3">
        {requestHidden ? <div className="flex flex-wrap items-start justify-between gap-2"><p data-general-image-request="ask" className="min-w-0 flex-1 break-words text-[13px] leading-5 text-primary">{COPY.requestQuote(props.goal)}</p><button type="button" className={ASK_CONTROL_CLASS} disabled={props.locked} onClick={() => { focusRequest.current = true; setRequestOpen(true); }}>{COPY.changeRequest}</button></div> : null}
        {/* MAGIC1 E5: `hidden` alone loses to the `grid` utility, which showed Ask's words twice; the class hides it too. */}
        <label hidden={requestHidden} className={`${requestHidden ? 'hidden' : 'grid'} gap-1 text-[12px] text-primary`} htmlFor={`${id}-goal`}>{COPY.goal}<textarea ref={props.goalInputRef} id={`${id}-goal`} aria-label={COPY.goal} className="control-field focus-ring min-h-20 rounded bg-control-fill p-2 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover" value={props.goal} maxLength={4000} onChange={event => props.onGoalChange(event.target.value)} disabled={props.locked} /></label>
        {/* UX10 B3: starters fill an empty box, so they show only while it is empty; a typed or carried-over request hides them. */}
        {!requestHidden && !props.goal.trim() && regionCapabilities.length > 0 ? <RegionStarters disabled={props.locked} onChoose={props.onGoalChange} supportsText={regionCapabilities.some(capability => capability.scoreModes.some(mode => mode.promptKind === 'text'))} /> : null}
        <section aria-label={COPY.photoAndAssets} className="grid gap-2">
          <div data-general-image-attach="true" className="flex flex-wrap items-center gap-2">
            {/* Capturing stays the person's own action (ADR 0091: the source is visible before submission; ADR 0093:
                opening captures nothing), so the photo is taken by this one button, never by Start. */}
            <button type="button" className={source ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS} onClick={() => props.onCapture(props.selectionChoice)} disabled={props.loadingAsset || props.locked}>{COPY.useCurrentPhoto}</button>
            {compact ? null : fileButtons}
          </div>
          {compact ? null : editArea}
          {props.selectionNeedsRecapture ? <p className="text-[11px] leading-4 text-secondary">{COPY.selectionRecapture}</p> : null}
          {source ? <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2"><GeneralImagePreviewImage key={source.id} pixels={source} assetId={source.id} role="source" className="h-14 w-20" alt={COPY.photoAndAssets} /><div className="min-w-0"><p className="break-words text-[12px] font-medium text-primary">{generalImageAssetSummary(source.name, source.width, source.height, source.role)}</p><button type="button" className={`${ASK_CONTROL_CLASS} mt-2`} disabled={props.locked} onClick={() => props.onRemoveAsset(source.id)}>{COPY.remove}</button></div></div> : null}
          {props.assets.filter(asset => asset.role !== 'source').map(asset => <div key={asset.id} className="flex items-center gap-2 border-t border-border py-2"><GeneralImagePreviewImage pixels={asset} assetId={asset.id} role="reference" /><p className="min-w-0 flex-1 break-words text-[12px] text-primary">{generalImageAssetSummary(asset.name, asset.width, asset.height, asset.role)}</p><button type="button" className={ASK_CONTROL_CLASS} disabled={props.locked} onClick={() => props.onRemoveAsset(asset.id)}>{COPY.remove}</button></div>)}
        </section>
      </section>
      <details data-general-image-limits="true" className="border-t border-border">
        <summary className="focus-ring inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11 gap-x-2">{COPY.limits}<span className="text-[11px] text-secondary">{COPY.limitsSummary(generalImageModelMoney(props.maxModelCostMicros), paceLabel)}</span></summary>
        <div className="grid gap-3 border-t border-border p-3">
          <ModelLimitField id={id} {...props} />
          <GeneralImagePaceControl id={`${id}-pace`} pace={props.pace} disabled={props.locked} onPaceChange={props.onPaceChange} />
        </div>
      </details>
      <section aria-label={COPY.stepShare} data-general-image-step="share" className="grid content-start gap-1">
        <p className="text-[12px] leading-5 text-primary">{COPY.sharingSummary(connected && props.worker ? `${props.worker.provider} / ${props.worker.model}` : null)}</p>
        <CheckRow checked={props.sharePreviews} disabled={props.locked} label={COPY.previews} onChange={props.onSharePreviewsChange} />
        {/* GIA-ASK decision 1: the image-service choice and its one sentence sit beside the previews choice only when the engine names a service. */}
        {serviceName ? <div data-general-image-image-service="true" className="grid gap-2">
          <CheckRow checked={props.allowImageServices} disabled={props.locked} label={COPY.imageServiceConsent} meaning={props.allowImageServices ? COPY.imageServiceConsentMeaning(serviceName) : undefined} onChange={props.onAllowImageServicesChange} />
          {props.allowImageServices ? <ImageLimitField id={id} {...props} /> : null}
        </div> : null}
        {compact ? <details className="border-t border-border">
          <summary className="focus-ring inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11">{COPY.moreOptions}</summary>
          <div className="grid gap-2 pb-2">
            <div className="flex flex-wrap items-center gap-2">{fileButtons}</div>
            {editArea}
          </div>
        </details> : null}
        <details data-general-image-shared="true" className="border-t border-border">
          <summary className="focus-ring inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11">{COPY.whatIsShared}</summary>
          <div className="grid gap-2 pb-2 text-[11px] leading-4 text-secondary">
            {props.worker ? <p className="break-words">{generalImageWorkerSummary(props.worker)}</p> : null}
            {props.assets.length ? null : <p>{COPY.noSharing}</p>}
            <p>{COPY.modelSharing}</p>
            {routing ? <p className="break-words">{routing}</p> : null}
            <p>{COPY.previewsMeaning}</p>
            <p>{COPY.imageServicesMeaning}</p>
          </div>
        </details>
      </section>
    </section>;
  }
  return <section aria-labelledby={`${id}-title`} className="grid gap-3 animate-pop-in">
    {record ? <div className="flex flex-wrap items-start justify-between gap-2"><div><h4 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.summary}</h4><p className="mt-1 text-[11px] leading-4 text-secondary">{COPY.setupMeaning}</p></div><button type="button" className={ASK_CONTROL_CLASS} onClick={() => setExpanded(false)}>{COPY.hideSetup}</button></div> : <h4 id={`${id}-title`} className="sr-only">{COPY.setup}</h4>}
    <section aria-label={COPY.photoAndAssets} className="grid gap-2 border-b border-border pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[12px] font-medium text-primary">{COPY.photoAndAssets}</p>{!record ? <div className="flex flex-wrap gap-2"><button type="button" className={ASK_CONTROL_CLASS} onClick={() => props.onCapture(props.selectionChoice)} disabled={props.loadingAsset || props.locked}>{COPY.useCurrentPhoto}</button><FileButton label={COPY.addReference} role="reference" disabled={props.loadingAsset || props.locked} onAdd={props.onAddFile} /><FileButton label={COPY.addMask} role="mask" disabled={props.loadingAsset || props.locked} onAdd={props.onAddFile} /></div> : null}</div>
      <p className="text-[11px] leading-4 text-secondary">{COPY.currentPhotoMeaning} {COPY.maskMeaning}</p>
      {!record ? <fieldset className="grid gap-1 border-t border-border pt-2" disabled={props.locked || props.loadingAsset}><legend className="text-[12px] text-primary">{COPY.selectionChoice}</legend><p className="text-[11px] leading-4 text-secondary">{props.capturedSelection === false ? COPY.selectionUnavailable : COPY.selectionMeaning}</p><RadioGroup label={COPY.selectionChoice} hideLabel name={`${id}-selection`} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" value={props.selectionChoice} onValueChange={value => props.onSelectionChoiceChange(value as typeof props.selectionChoice)} options={[{ value: 'editable', label: COPY.selectionEditable }, { value: 'protected', label: COPY.selectionProtected }, { value: 'ignore', label: COPY.selectionIgnore }]} /></fieldset> : null}
      {!record && props.selectionNeedsRecapture ? <p className="text-[11px] leading-4 text-secondary">{COPY.selectionRecapture}</p> : null}
      {source ? <div className={`grid gap-2 ${record ? 'grid-cols-[5rem_minmax(0,1fr)] items-center' : ''}`}>{record ? <GeneralImagePreviewImage key={source.id} pixels={source} assetId={source.id} role="source" className="h-14 w-20" alt={COPY.photoAndAssets} /> : <div className="mx-auto" style={generalImagePreviewStyle(source)}><GeneralImagePreviewImage key={source.id} pixels={source} assetId={source.id} role="source" className="h-full w-full" alt={COPY.photoAndAssets} /></div>}<div className="min-w-0"><p className="break-words text-[12px] font-medium text-primary">{generalImageAssetSummary(source.name, source.width, source.height, source.role)}</p><button type="button" className={`${ASK_CONTROL_CLASS} mt-2`} disabled={props.locked} onClick={() => props.onRemoveAsset(source.id)}>{COPY.remove}</button></div></div> : <div className="rounded bg-inset p-6 text-center"><p className="text-[12px] text-secondary">{COPY.noPhoto}</p></div>}
      {props.assets.filter(asset => asset.role !== 'source').map(asset => <div key={asset.id} className="flex items-center gap-2 border-t border-border py-2"><GeneralImagePreviewImage pixels={asset} assetId={asset.id} role="reference" /><p className="min-w-0 flex-1 break-words text-[12px] text-primary">{generalImageAssetSummary(asset.name, asset.width, asset.height, asset.role)}</p><button type="button" className={ASK_CONTROL_CLASS} disabled={props.locked} onClick={() => props.onRemoveAsset(asset.id)}>{COPY.remove}</button></div>)}
    </section>
    <div className="grid gap-3 border-b border-border pb-3"><label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-goal`}>{COPY.goal}<textarea ref={props.goalInputRef} id={`${id}-goal`} aria-label={COPY.goal} className="control-field focus-ring min-h-20 rounded bg-control-fill p-2 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover" value={props.goal} maxLength={4000} onChange={event => props.onGoalChange(event.target.value)} disabled={props.locked} /></label>{!props.goal.trim() && regionCapabilities.length > 0 ? <RegionStarters disabled={props.locked} onChoose={props.onGoalChange} supportsText={regionCapabilities.some(capability => capability.scoreModes.some(mode => mode.promptKind === 'text'))} /> : null}<GeneralImagePaceControl id={`${id}-pace`} pace={props.pace} disabled={props.locked} onPaceChange={props.onPaceChange} /></div>
    <div className="grid gap-3">{appEngine ? <details data-general-image-address="true" className="border-b border-border pb-3"><summary className="focus-ring inline-flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11">{engineSetup.addressDisclosure}</summary><section className="grid gap-2 pt-2"><p className="text-[12px] font-medium text-primary">{COPY.pairing}</p><div className="flex flex-wrap items-end gap-2"><label className="grid min-w-0 flex-1 gap-1 text-[12px] text-primary" htmlFor={`${id}-pairing`}>{COPY.pairingAddress}<input id={`${id}-pairing`} aria-label={COPY.pairingAddress} className="control-field focus-ring h-7 rounded bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" type="password" autoComplete="off" value={props.pairingAddress} onChange={event => props.onPairingAddressChange(event.target.value)} disabled={props.locked} /><span className="text-[11px] leading-4 text-secondary">{COPY.pairingMeaning}</span></label><button type="button" className={ASK_CONTROL_CLASS} disabled={props.locked || props.pairing} onClick={props.onPair}><SteadyLabel busy={props.pairing} rest={COPY.checkWorker} working={COPY.checkingWorker} /></button></div></section></details> : <section className="grid gap-2 border-b border-border pb-3"><p className="text-[12px] font-medium text-primary">{COPY.pairing}</p><div className="flex flex-wrap items-end gap-2"><label className="grid min-w-0 flex-1 gap-1 text-[12px] text-primary" htmlFor={`${id}-pairing`}>{COPY.pairingAddress}<input id={`${id}-pairing`} aria-label={COPY.pairingAddress} className="control-field focus-ring h-7 rounded bg-control-fill px-2 text-[12px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" type="password" autoComplete="off" value={props.pairingAddress} onChange={event => props.onPairingAddressChange(event.target.value)} disabled={props.locked} /><span className="text-[11px] leading-4 text-secondary">{COPY.pairingMeaning}</span></label><button type="button" className={ASK_CONTROL_CLASS} disabled={props.locked || props.pairing} onClick={props.onPair}><SteadyLabel busy={props.pairing} rest={COPY.checkWorker} working={COPY.checkingWorker} /></button></div></section>}<section className="grid content-start gap-2"><div className="flex flex-wrap items-baseline gap-x-3 gap-y-1"><p className="text-[12px] font-medium text-primary">{COPY.sharing}</p><p className="break-words text-[11px] leading-4 text-secondary">{generalImageWorkerSummary(props.worker)}</p></div>{props.assets.length ? null : <p className="text-[12px] leading-4 text-primary">{COPY.noSharing}</p>}<p className="text-[12px] leading-4 text-primary">{COPY.modelSharing}</p>{generalImageRoutingSummary(props.worker) ? <p className="break-words text-[11px] leading-4 text-secondary">{generalImageRoutingSummary(props.worker)}</p> : null}<div className="grid gap-1"><label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-model-cost`}>{COPY.maximumModelCost}<input id={`${id}-model-cost`} aria-describedby={`${id}-model-cost-disclosure`} className="numeric control-field focus-ring h-7 rounded bg-control-fill px-2 text-[12px] tabular-nums text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" type="number" min="0" max="100" step="0.01" value={props.maxModelCostMicros / 1_000_000} disabled={props.locked} onChange={event => props.onMaxModelCostMicrosChange(Math.min(100_000_000, Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000))))} /></label><span id={`${id}-model-cost-disclosure`} className="text-[11px] leading-4 text-secondary">{COPY.modelCostMeaning}</span></div><CheckRow checked={props.sharePreviews} disabled={props.locked} label={COPY.previews} meaning={COPY.previewsMeaning} onChange={props.onSharePreviewsChange} /><CheckRow checked={props.allowImageServices} disabled={props.locked} label={serviceName ? COPY.imageServiceConsent : COPY.imageServices} meaning={COPY.imageServicesMeaning} onChange={props.onAllowImageServicesChange} />{props.allowImageServices ? <ImageLimitField id={id} {...props} /> : null}</section></div>
  </section>;
}

function RegionStarters({ disabled, onChoose, supportsText }: Readonly<{ disabled: boolean; onChoose: (value: string) => void; supportsText: boolean }>) {
  const starters = [COPY.selectiveLight, COPY.protectBackground, COPY.textBehindSubject, COPY.reframeSubject, ...(supportsText ? [COPY.allMatchingObjects] : [])];
  return <section aria-label={COPY.regionStarters} className="grid gap-1"><p className="text-[12px] font-medium text-primary">{COPY.regionStarters}</p><div className="flex flex-wrap gap-1">{starters.map(starter => <button className={ASK_CONTROL_CLASS} disabled={disabled} key={starter} onClick={() => onChoose(starter)} type="button">{starter}</button>)}</div></section>;
}

/** The per-task image limit. One field, one state: it shows wherever the image-service choice is. */
function ImageLimitField({ id, locked, worker, maxCostMicros, onMaxCostMicrosChange, costDisclosure }: Readonly<{ id: string } & Pick<SetupProps, 'locked' | 'worker' | 'maxCostMicros' | 'onMaxCostMicrosChange' | 'costDisclosure'>>) {
  const minHoldMicros = worker?.imageService?.maxCostMicrosPerCall ?? 0;
  const belowMinHold = minHoldMicros > 0 && maxCostMicros < minHoldMicros;
  return <div className="grid gap-1"><label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-cost`}>{COPY.maximumCost}<input id={`${id}-cost`} aria-describedby={`${id}-cost-disclosure`} aria-invalid={belowMinHold || undefined} className="numeric control-field focus-ring h-7 rounded bg-control-fill px-2 text-[12px] tabular-nums text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" type="number" min={minHoldMicros > 0 ? String(minHoldMicros / 1_000_000) : '0'} max="100" step="0.01" value={maxCostMicros / 1_000_000} disabled={locked} onChange={event => onMaxCostMicrosChange(Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000)))} /></label><span id={`${id}-cost-disclosure`} className="text-[11px] leading-4 text-secondary">{costDisclosure}</span>{belowMinHold && !locked ? <button type="button" data-general-image-raise-allowance="true" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => onMaxCostMicrosChange(minHoldMicros)}>{COPY.raiseLimitTo(generalImageModelMoney(minHoldMicros))}</button> : null}</div>;
}

/** The spending limit: the model allowance for this request and its follow-ups, with its meaning as the description. */
function ModelLimitField({ id, locked, maxModelCostMicros, onMaxModelCostMicrosChange }: Readonly<{ id: string } & Pick<SetupProps, 'locked' | 'maxModelCostMicros' | 'onMaxModelCostMicrosChange'>>) {
  return <div className="grid gap-1"><label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-model-cost`}>{COPY.maximumModelCost}<input id={`${id}-model-cost`} aria-describedby={`${id}-model-cost-disclosure`} className="numeric control-field focus-ring h-7 rounded bg-control-fill px-2 text-[12px] tabular-nums text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" type="number" min="0" max="100" step="0.01" value={maxModelCostMicros / 1_000_000} disabled={locked} onChange={event => onMaxModelCostMicrosChange(Math.min(100_000_000, Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000))))} /></label><span id={`${id}-model-cost-disclosure`} className="text-[11px] leading-4 text-secondary">{COPY.modelCostMeaning}</span></div>;
}

function FileButton({ label, role, disabled, onAdd }: Readonly<{ label: string; role: 'reference' | 'mask'; disabled: boolean; onAdd: SetupProps['onAddFile'] }>) { return <label className={`focus-ring-within ${ASK_CONTROL_CLASS}`}><span>{label}</span><input className="sr-only" type="file" accept="image/*" disabled={disabled} onChange={event => onAdd(role, event)} /></label>; }
function CheckRow({ checked, disabled, label, meaning, onChange }: Readonly<{ checked: boolean; disabled: boolean; label: string; meaning?: string; onChange: (value: boolean) => void }>) { return <Checkbox className="border-t border-border py-2" rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" aria-label={label} label={label} description={meaning} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />; }
