import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { OpenGeneralImageRepairSourceResult } from '@/lib/automation/generalImage/repairTypes';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives/Dialog';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { createGeneralImageCohortWorkerClient } from '@/lib/automation/generalImage/client';
import { listProjectMethods } from '@/lib/automation/generalImage/methodLibrary';
import { generalImageCohortStore } from '@/lib/automation/generalImage/cohortStore';
import type { GeneralImageCohortSnapshot } from '@/lib/automation/generalImage/cohortStoreTypes';
import type { GeneralImageCohortWorkerPort } from '@/lib/automation/generalImage/cohortTypes';
import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createGeneralImageCohortController, type GeneralImageCohortController, type GeneralImageCohortView } from '@/automationRuntime/generalImage/generalImageCohortController';
import { canChooseCohortRepresentative } from './cohortRepresentativePrepare';
import { CohortIntakeError, preflightCohortFiles } from './cohortAssetIntake';
import { createCohortOpenGate } from './cohortOpenResult';
import { isCohortMethodEligible, prepareCohortInput } from './cohortPrepare';
import { CohortRepresentativeSelection, cohortCanaryItem } from './CohortRepresentativeSelection';
import { CohortReview, CohortBlobImage as BlobImage } from './CohortReview';
import { readCohortSubsetDraft, prepareCohortSubsetInput, type CohortSubsetDraft } from './cohortSubsetPrepare';
import { needsCohortPreparationPreview, readCohortPreparationPreview, sameCohortPreparationPreview, type CohortPreparationPreview } from './cohortPreparationPreview';
import { CohortPreparationDetails } from './CohortPreparationDetails';
import { GeneralImageMethodLocalization } from '@/ui/automation/agentRun/generalImage/GeneralImageMethodLocalization';
import { COHORT_COPY as COPY } from './cohortCopy';
import { generalImageModelMoney } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';

interface Props { readonly initialGoal: string; readonly initialStatus?: GeneralImageWorkerStatus; readonly initialProjectId: string | null; readonly projects: readonly Readonly<{ id: string; name: string }>[]; readonly pairingAddress: string; readonly actions: CanvasActions | null; readonly onClose: () => void; readonly onRepair?: (draft: Extract<OpenGeneralImageRepairSourceResult, { status: 'ready' }>, pairingAddress: string) => void }
const ACTIVE = new Set<GeneralImageCohortView['phase']>(['starting', 'selecting', 'canary', 'held', 'running']);
const toMicros = (value: string) => Math.min(1_000_000_000, Math.max(0, Math.round((Number(value) || 0) * 1_000_000)));

/** A user gesture opens one frozen, compute-only set; original documents remain outside this surface. */
export function CohortTask({ initialGoal, initialStatus, initialProjectId, projects, pairingAddress: initialPairing, actions, onClose, onRepair }: Readonly<Props>) {
  const [projectId, setProjectId] = useState(initialProjectId ?? '');
  const [address, setAddress] = useState(initialPairing);
  const [goal, setGoal] = useState(initialGoal);
  const [methods, setMethods] = useState<readonly GeneralImageMethodVersion[]>([]);
  const [methodKey, setMethodKey] = useState('');
  const [subsetDraft, setSubsetDraft] = useState<CohortSubsetDraft | null>(null);
  const [files, setFiles] = useState<readonly File[]>([]);
  const [values, setValues] = useState<readonly Readonly<Record<string, GeneralImageMethodScalar>>[]>([]);
  const [representative, setRepresentative] = useState(false);
  const selectionSheet = useRef<Uint8Array | null>(null);
  const releaseSelectionSheet = () => { selectionSheet.current?.fill(0); selectionSheet.current = null; };
  const [visualSharing, setVisualSharing] = useState(false);
  const [imageSharing, setImageSharing] = useState(false);
  const [modelMicros, setModelMicros] = useState(20_000_000);
  const [imageMicros, setImageMicros] = useState(30_000_000);
  const [totalMicros, setTotalMicros] = useState(50_000_000);
  const [status, setStatus] = useState<GeneralImageWorkerStatus | null>(initialStatus ?? null);
  const [controller, setController] = useState<GeneralImageCohortController | null>(null);
  const [view, setView] = useState<GeneralImageCohortView | null>(null);
  const [previous, setPrevious] = useState<readonly GeneralImageCohortSnapshot[]>([]);
  const [recovered, setRecovered] = useState<GeneralImageCohortSnapshot | null>(null);
  const [recoveryReadOnly, setRecoveryReadOnly] = useState(false);
  const [loadedCanary, setCanary] = useState<Readonly<{ snapshot: GeneralImageCohortSnapshot; source: Blob; result: Blob; preparation: CohortPreparationPreview | null }> | null>(null);
  const [expandedPreview, setExpandedPreview] = useState<'source' | 'support' | 'result' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mounted = useRef(true);
  const request = useRef<AbortController | null>(null);
  const [initialWorker] = useState(() => initialStatus && initialPairing ? createGeneralImageCohortWorkerClient(initialPairing) : null);
  const worker = useRef<GeneralImageCohortWorkerPort | null>(initialWorker);
  const gate = useRef(createCohortOpenGate());
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const method = methods.find(value => `${value.methodId}:${value.contentDigest}` === methodKey) ?? null;
  const draftPhotos = subsetDraft?.sources ?? files;
  const imageMethod = method?.definition.artifact.kind === 'image-service';
  const snapshot = view?.snapshot ?? recovered;
  const canary = loadedCanary?.snapshot === snapshot ? loadedCanary : null;
  const expandedBlob = !canary ? null : expandedPreview === 'source' ? canary.source : expandedPreview === 'support' ? canary.preparation?.overlayThumbnail ?? null : expandedPreview === 'result' ? canary.result : null;
  const active = view ? ACTIVE.has(view.phase) : false;
  const locked = busy || active || snapshot !== null;

  useEffect(() => { const openGate = gate.current; mounted.current = true; return () => { mounted.current = false; request.current?.abort(); selectionSheet.current?.fill(0); selectionSheet.current = null; openGate.revoke(); }; }, []);
  useEffect(() => () => { if (controller && ACTIVE.has(controller.getSnapshot().phase)) void controller.stop(); }, [controller]);
  useEffect(() => {
    if (!controller) return;
    const update = () => setView(controller.getSnapshot());
    update(); return controller.subscribe(update);
  }, [controller]);
  useEffect(() => {
    let cancelled = false;
    setMethods([]); setMethodKey(''); setPrevious([]); setRecovered(null); setRecoveryReadOnly(false);
    if (!projectId) return;
    void Promise.all([listProjectMethods(projectId), generalImageCohortStore.list(projectId)]).then(([result, sets]) => {
      if (cancelled) return;
      if (result.status === 'ready') setMethods(result.methods.filter(method => method.definition.schema === 'general-image-method-v3' || isCohortMethodEligible(method)));
      else setError(COPY.projectMethodsUnavailable);
      setPrevious(sets);
    }, () => { if (!cancelled) setError(COPY.projectMethodsUnavailable); });
    return () => { cancelled = true; };
  }, [projectId]);
  useEffect(() => {
    let cancelled = false;
    setCanary(null);
    if (!snapshot || view?.phase !== 'held') { setExpandedPreview(null); return; }
    const first = cohortCanaryItem(snapshot);
    if (!first || first.state !== 'ready') return;
    void Promise.all([generalImageCohortStore.readSource(snapshot.fence, first.itemId), generalImageCohortStore.readReadyResult(snapshot.fence.projectId, snapshot.fence.cohortId, first.itemId)]).then(([source, result]) => {
      if (!result || result.revision !== first.revision) { if (!cancelled) setError(COPY.openFailed); return; }
      if (!cancelled) void (async () => {
        const preparation = await readCohortPreparationPreview(generalImageCohortStore, snapshot, first);
        if (needsCohortPreparationPreview(snapshot) && !preparation?.overlayThumbnail) { if (!cancelled) setError(COPY.canarySupportUnavailable); return; }
        if (!await generalImageCohortStore.isReadyResultCurrent(result) || preparation && !await generalImageCohortStore.isPreparationCurrent(preparation)) { if (!cancelled) setError(preparation ? COPY.canarySupportUnavailable : COPY.openFailed); return; }
        if (!cancelled) setCanary({ snapshot, source, result: result.png, preparation });
      })().catch(() => { if (!cancelled) setError(COPY.openFailed); });
    }, () => { if (!cancelled) setError(COPY.openFailed); });
    return () => { cancelled = true; };
  }, [snapshot, view?.phase]);

  async function pair() {
    if (!address.trim() || locked) return;
    request.current?.abort(); const pending = new AbortController(); request.current = pending; setBusy(true); setError(null);
    try {
      const next = createGeneralImageCohortWorkerClient(address.trim());
      const checked = await next.status(pending.signal);
      if (!mounted.current || pending.signal.aborted) return;
      if (checked.runtime !== 'ready' || !checked.providerReady || !checked.cohortCapabilities?.ready || checked.cohortCapabilities.version !== 'general-image-cohort-v1') { worker.current = null; setStatus(null); setError(COPY.workerMissing); return; }
      worker.current = next; setStatus(checked);
    } catch { if (mounted.current && !pending.signal.aborted) setError(COPY.workerMissing); }
    finally { if (request.current === pending && mounted.current) { request.current = null; setBusy(false); } }
  }
  function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    releaseSelectionSheet();
    const next = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (next.length > 12) { setSubsetDraft(null); setFiles([]); setValues([]); setError(COPY.intakeError('count', null)); return; }
    setSubsetDraft(null); setFiles(next); setValues([]); setError(null);
  }
  function selectMethod(key: string) {
    releaseSelectionSheet();
    setMethodKey(key);
    if (!subsetDraft) { setValues([]); return; }
    const selectedMethod = methods.find(item => `${item.methodId}:${item.contentDigest}` === key);
    const sameContent = selectedMethod?.contentDigest === subsetDraft.sourceMethodDigest;
    setValues(sameContent ? subsetDraft.values : []);
    setMessage(selectedMethod && !sameContent ? COPY.subsetSettingsReset : COPY.subsetDraft);
  }
  async function start() {
    if (locked || !projectId || !method || !status || !worker.current) { setError(COPY.workerMissing); return; }
    if (!draftPhotos.length) { setError(COPY.chooseFiles); return; }
    if (!goal.trim()) { setError(COPY.chooseGoal); return; }
    if (goal.length > 300) { setError(COPY.goalTooLong); return; }
    if (representative && !canChooseCohortRepresentative(status, method, visualSharing, { modelMicros, imageMicros: imageMethod ? imageMicros : 0, totalMicros })) { setError(COPY.representativeUnavailable); return; }
    if (!visualSharing) { setError(COPY.consentNeeded); return; }
    if (imageMethod && !imageSharing) { setError(COPY.imageConsentNeeded); return; }
    if (imageMethod && !status.imageService) { setError(COPY.imageUnavailable); return; }
    const pending = new AbortController(); request.current = pending; setBusy(true); setError(null);
    try {
      const latestMethods = await listProjectMethods(projectId);
      if (pending.signal.aborted || !mounted.current) return;
      const currentMethod = latestMethods.status === 'ready' ? latestMethods.methods.find(item => item.methodId === method.methodId && item.contentDigest === method.contentDigest) : null;
      if (!currentMethod || latestMethods.status !== 'ready' || !isCohortMethodEligible(currentMethod, status)) { setError(COPY.projectMethodsUnavailable); return; }
      const projectTicket = await generalImageCohortStore.captureProjectTicket(projectId, latestMethods.fence);
      if (pending.signal.aborted || !mounted.current) return;
      if (!projectTicket) { setError(COPY.projectMethodsUnavailable); return; }
      const currentSets = await generalImageCohortStore.list(projectId);
      if (pending.signal.aborted || !mounted.current) return;
      if (currentSets.length >= 2) { setPrevious(currentSets); setError(COPY.setLimit); return; }
      const sources = subsetDraft?.sources ?? await preflightCohortFiles(files, { signal: pending.signal });
      if (pending.signal.aborted || !mounted.current) return;
      const prepareInput = { representative, signal: pending.signal, isCurrent: () => mounted.current && request.current === pending && !pending.signal.aborted, onSelectionSheetPrepared: (png: Uint8Array) => { releaseSelectionSheet(); selectionSheet.current = png; }, projectId, projectTicket, goal: goal.trim(), method: currentMethod, sources, values, status, visualSharing, imageSharing, budgets: { modelMicros, imageMicros: imageMethod ? imageMicros : 0, totalMicros } };
      const input = subsetDraft ? await prepareCohortSubsetInput({ ...prepareInput, draft: subsetDraft }) : await prepareCohortInput(prepareInput);
      if (!input || pending.signal.aborted || !mounted.current) { if (!pending.signal.aborted && mounted.current) setError(COPY.prepareFailed); return; }
      const next = createGeneralImageCohortController(worker.current, generalImageCohortStore);
      setController(next); setView(next.getSnapshot());
      const started = await next.start(input);
      if (!started && mounted.current && !pending.signal.aborted) setError(next.getSnapshot().error ?? COPY.unavailable);
      if (started && mounted.current) { setFiles([]); setValues([]); setSubsetDraft(null); }
    } catch (error) { if (mounted.current && !pending.signal.aborted) setError(error instanceof CohortIntakeError ? COPY.intakeError(error.reason, error.fileName) : COPY.prepareFailed); }
    finally { releaseSelectionSheet(); if (request.current === pending && mounted.current) { request.current = null; setBusy(false); } }
  }
  async function proceed() {
    const first = snapshot ? cohortCanaryItem(snapshot) : null;
    if (!controller || !snapshot || !first || !canary || view?.phase !== 'held') return;
    try {
      const result = await generalImageCohortStore.readReadyResult(snapshot.fence.projectId, snapshot.fence.cohortId, first.itemId);
      let preparation: CohortPreparationPreview | undefined;
      if (needsCohortPreparationPreview(snapshot)) {
        const fresh = await readCohortPreparationPreview(generalImageCohortStore, snapshot, first);
        if (!fresh?.overlayThumbnail || !canary.preparation || !sameCohortPreparationPreview(canary.preparation, fresh)
          || !await generalImageCohortStore.isPreparationCurrent(fresh)) { setError(COPY.canarySupportUnavailable); return; }
        preparation = fresh;
      }
      if (!result || result.revision !== first.revision || !await generalImageCohortStore.isReadyResultCurrent(result)
        || !await controller.continue(preparation)) setError(COPY.openFailed);
    } catch { if (mounted.current) setError(needsCohortPreparationPreview(snapshot) ? COPY.canarySupportUnavailable : COPY.openFailed); }
  }
  async function stop() { releaseSelectionSheet(); gate.current.revoke(); request.current?.abort(); setBusy(true); try { await controller?.stop(); } finally { if (mounted.current) setBusy(false); } }
  async function open(itemId: string, name: string) {
    if (!snapshot || !actions?.openFileByMode) return;
    const outcome = await gate.current.open({ projectId: snapshot.fence.projectId, cohortId: snapshot.fence.cohortId, itemId, name, store: generalImageCohortStore, openFile: actions.openFileByMode, markOpened: controller ? result => controller.markOpened(result) : undefined });
    if (!mounted.current) return;
    if (outcome === 'opened') setMessage(COPY.opened);
    else if (outcome === 'opened-unrecorded') setMessage(COPY.openedUnrecorded);
    else if (outcome !== 'cancelled') setError(COPY.openFailed);
  }
  async function repair(itemId: string, revision: number) {
    if (!snapshot || active || request.current || !actions?.openGeneralImageRepairSource || !onRepair) return;
    const pending = new AbortController(); request.current = pending; setBusy(true); setError(null); setMessage(null);
    try {
      const result = await actions.openGeneralImageRepairSource({ fence: snapshot.fence, itemId, expectedRevision: revision }, pending.signal);
      if (!mounted.current) return;
      if (result.status === 'ready' && !pending.signal.aborted) onRepair(result, address);
      else if (result.status === 'ready') setMessage(COPY.repairOpenedWithoutCapture);
      else if (result.status === 'opened-without-capture') setMessage(COPY.repairOpenedWithoutCapture);
      else if (!pending.signal.aborted) setError(COPY.repairOpenFailed);
    } catch { if (mounted.current && !pending.signal.aborted) setError(COPY.repairOpenFailed); }
    finally { if (request.current === pending && mounted.current) { request.current = null; setBusy(false); } }
  }
  async function recoverSet(set: GeneralImageCohortSnapshot) {
    if (busy || active || set.fence.projectId !== projectId) return;
    setBusy(true); setError(null);
    try {
      const recoveredSet = await generalImageCohortStore.withLease(set.fence.cohortId, lease => generalImageCohortStore.quarantineInflight(projectId, set.fence.cohortId, lease));
      if (!mounted.current) return;
      if (recoveredSet) { setRecoveryReadOnly(false); setRecovered(recoveredSet); return; }
      const latest = await generalImageCohortStore.read(projectId, set.fence.cohortId);
      if (!mounted.current) return;
      if (!latest) { setError(COPY.unavailable); return; }
      setRecoveryReadOnly(true); setRecovered(latest);
    } catch { if (mounted.current) setError(COPY.unavailable); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function createSubset(selectedItemIds: readonly string[]) {
    if (!snapshot || active || recoveryReadOnly || busy || request.current) return;
    setBusy(true); setError(null);
    try {
      const draft = await readCohortSubsetDraft({ snapshot, selectedItemIds });
      if (!mounted.current) return;
      if (!draft) { setError(COPY.subsetFailed); return; }
      releaseSelectionSheet(); setRepresentative(false); gate.current.revoke(); setController(null); setView(null); setRecovered(null); setRecoveryReadOnly(false);
      setCanary(null); setExpandedPreview(null); setFiles([]); setSubsetDraft(draft); setGoal(draft.goal); setValues(draft.values);
      setMethodKey(''); setVisualSharing(false); setImageSharing(false); setStatus(null); worker.current = null;
      setMessage(COPY.subsetDraft);
      setPrevious(await generalImageCohortStore.list(projectId));
    } catch { if (mounted.current) setError(COPY.subsetFailed); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function newSet() {
    if (busy || request.current) return;
    releaseSelectionSheet(); setRepresentative(false); setSubsetDraft(null); setFiles([]); setValues([]); gate.current.revoke(); setRecovered(null); setRecoveryReadOnly(false); setController(null); setView(null); setCanary(null); setMessage(null);
    try { if (projectId) setPrevious(await generalImageCohortStore.list(projectId)); } catch { if (mounted.current) setError(COPY.unavailable); }
  }
  async function removeSet() {
    if (!snapshot || active || busy) return;
    setBusy(true); setError(null); gate.current.revoke();
    try {
      const result = await generalImageCohortStore.withLease(snapshot.fence.cohortId, async lease => { await generalImageCohortStore.delete(snapshot.fence, lease); return true; });
      if (!result) { setError(COPY.unavailable); return; }
      setRecovered(null); setController(null); setView(null); setPrevious(await generalImageCohortStore.list(projectId)); setConfirmDelete(false); setMessage(COPY.deleted);
    } catch { setError(COPY.unavailable); }
    finally { if (mounted.current) setBusy(false); }
  }
  const imageRecipient = status?.imageService ? `${status.imageService.provider} / ${status.imageService.model}` : null;
  return <section aria-label={COPY.title} className="flex h-full min-h-0 flex-col rounded border border-border bg-panel">
    <header className="flex min-h-11 items-center justify-between gap-2 border-b border-border px-3"><h3 className="text-[13px] font-medium text-primary">{COPY.title}</h3><div className="flex flex-wrap gap-1">{active || (busy && request.current !== null) ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => void stop()}>{COPY.stop}</button> : null}<button className={`${ASK_CONTROL_CLASS} min-h-11`} type="button" disabled={active || busy} onClick={onClose}>{COPY.back}</button></div></header>
    <div className="min-h-0 flex-1 overflow-y-auto p-3"><div className="grid gap-3 text-[12px] leading-5 text-primary">
      <p className="text-secondary">{COPY.scope}</p>
      {!snapshot && view?.phase === 'selecting' ? <p role="status">{COPY.phase.selecting}</p> : null}
      {error ? <p role="alert" className="rounded border border-danger bg-danger-surface p-2">{error}</p> : null}{message ? <p role="status">{message}</p> : null}
      {!snapshot ? <>
        <label className="grid gap-1">{COPY.project}<select className="min-h-11 rounded border border-control bg-input px-2" value={projectId} disabled={locked} onChange={event => { setSubsetDraft(null); setFiles([]); setValues([]); setProjectId(event.target.value); }}><option value="">{COPY.noProject}</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label className="grid gap-1">{COPY.method}<select className="min-h-11 rounded border border-control bg-input px-2" value={methodKey} disabled={locked} onChange={event => selectMethod(event.target.value)}><option value="">{COPY.noMethod}</option>{methods.map(item => <option disabled={!isCohortMethodEligible(item, status)} key={`${item.methodId}:${item.contentDigest}`} value={`${item.methodId}:${item.contentDigest}`}>{item.definition.name} · {item.version}</option>)}</select></label>
        {method ? <GeneralImageMethodLocalization method={method} /> : null}
        {method?.definition.regionPreparation && !isCohortMethodEligible(method, status) ? <p className="text-secondary">{COPY.localizationUnavailable}</p> : null}
        {projectId && methods.length === 0 ? <p className="text-secondary">{COPY.noMethods}</p> : null}
        <label className="grid gap-1">{COPY.files}<input aria-label={COPY.files} type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={locked} onChange={selectFiles} /><span className="text-secondary">{COPY.filesMeaning}</span><span>{COPY.photosSelected(draftPhotos.length)}</span></label>
        {draftPhotos.length ? <ul className="grid gap-1 text-secondary">{draftPhotos.map((file, index) => <li key={`${file.name}:${index}`} className="break-words">{file.name}</li>)}</ul> : null}
        <label className="grid gap-1">{COPY.goal}<textarea className="min-h-20 rounded border border-control bg-input p-2" maxLength={300} value={goal} disabled={locked} onChange={event => setGoal(event.target.value)} /></label>
        {method && draftPhotos.length && method.definition.parameters.length ? <fieldset aria-label={COPY.parameters} disabled={locked} className="grid gap-2"><legend>{COPY.parameters}</legend>{draftPhotos.map((file, index) => <details key={`${file.name}:${index}`}><summary className="min-h-11 cursor-pointer">{COPY.perPhoto(file.name)}</summary><div className="grid gap-2">{method.definition.parameters.map(parameter => <Parameter key={parameter.name} parameter={parameter} value={values[index]?.[parameter.name] ?? parameter.default} onChange={value => setValues(previous => { const next = [...previous]; next[index] = { ...next[index], [parameter.name]: value }; return next; })} />)}</div></details>)}</fieldset> : null}
        <div className="flex gap-2"><label className="grid flex-1 gap-1">{COPY.pairing}<input type="password" autoComplete="off" className="min-h-11 rounded border border-control bg-input px-2" value={address} disabled={locked} onChange={event => { setAddress(event.target.value); setStatus(null); worker.current = null; }} /></label><button type="button" className={`${ASK_CONTROL_CLASS} self-end`} disabled={locked} onClick={() => void pair()}>{busy ? COPY.checking : COPY.checkWorker}</button></div>
        {methods.some(item => item.definition.regionPreparation && !isCohortMethodEligible(item, status)) ? <p className="text-secondary">{COPY.localizationUnavailable}</p> : null}
        {status ? <p className="text-secondary">{COPY.recipients(status.provider, status.modelRouting.critic.model, status.modelRouting['expert-critic'].model, imageRecipient)}</p> : null}
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={visualSharing} disabled={locked} onChange={event => setVisualSharing(event.target.checked)} />{COPY.visualSharing}</label>
        {imageMethod ? <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={imageSharing} disabled={locked} onChange={event => setImageSharing(event.target.checked)} />{COPY.imageSharing}</label> : null}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3"><Budget label={COPY.modelBudget} value={modelMicros} disabled={locked} onChange={setModelMicros} /><Budget label={COPY.imageBudget} value={imageMicros} disabled={locked} onChange={setImageMicros} /><Budget label={COPY.totalBudget} value={totalMicros} disabled={locked} onChange={setTotalMicros} /></div><p className="text-secondary">{COPY.costMeaning}</p>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={representative} disabled={locked || (!representative && !canChooseCohortRepresentative(status, method, visualSharing, { modelMicros, imageMicros: imageMethod ? imageMicros : 0, totalMicros }))} onChange={event => setRepresentative(event.target.checked)} />{COPY.representative}</label>
        <p className="text-secondary">{COPY.representativeMeaning}</p>
        {!canChooseCohortRepresentative(status, method, visualSharing, { modelMicros, imageMicros: imageMethod ? imageMicros : 0, totalMicros }) ? <p className="text-secondary">{COPY.representativeUnavailable}</p> : null}
        <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={busy} onClick={() => void start()}>{busy ? COPY.loading : representative ? COPY.representativeTest : COPY.test}</button>
        {previous.map(set => <button key={set.fence.cohortId} type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={busy} onClick={() => void recoverSet(set)}>{COPY.previousSet(set.manifest.goal)}</button>)}
      </> : <>
        {view ? <p role="status">{COPY.phase[view.phase]}</p> : null}
        <p className="text-secondary">{COPY.reserved(generalImageModelMoney(snapshot.reservedBudget.modelMicros), generalImageModelMoney(snapshot.reservedBudget.imageMicros), generalImageModelMoney(snapshot.reservedBudget.totalMicros))}</p>
        <CohortRepresentativeSelection snapshot={snapshot} />
        {view?.error ? <p className="text-primary">{view.error}</p> : null}
        {recoveryReadOnly ? <p className="text-secondary">{COPY.activeElsewhere}</p> : null}
        {view?.phase === 'held' ? <section aria-label={snapshot.manifest.canarySelectionPolicy?.kind === 'representative' ? COPY.representativeReview : COPY.canary} className="grid gap-2"><h4>{snapshot.manifest.canarySelectionPolicy?.kind === 'representative' ? COPY.representativeReview : COPY.canary}</h4><GeneralImageMethodLocalization method={snapshot.manifest.method} /><p className="text-secondary">{COPY.canaryMeaning}</p>{needsCohortPreparationPreview(snapshot) ? <p className="text-secondary">{COPY.localizationCanary}</p> : null}{canary ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><figure className="grid gap-1"><figcaption>{COPY.original}</figcaption><BlobImage blob={canary.source} alt={COPY.original} /><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setExpandedPreview('source')}>{COPY.enlargeOriginal}</button></figure>{canary.preparation?.overlayThumbnail ? <figure className="grid gap-1"><figcaption>{COPY.support}</figcaption><BlobImage blob={canary.preparation.overlayThumbnail} alt={COPY.support} /><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setExpandedPreview('support')}>{COPY.enlargeSupport}</button><CohortPreparationDetails preview={canary.preparation} /></figure> : null}<figure className="grid gap-1"><figcaption>{COPY.result}</figcaption><BlobImage blob={canary.result} alt={COPY.result} /><button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => setExpandedPreview('result')}>{COPY.enlargeResult}</button></figure></div> : <p>{COPY.loading}</p>}<button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={!canary} onClick={() => void proceed()}>{COPY.continue}</button></section> : null}
        <CohortReview snapshot={snapshot} store={generalImageCohortStore} active={active || recoveryReadOnly} busy={busy} canRepair={Boolean(actions?.openGeneralImageRepairSource && onRepair)} canOpen={Boolean(actions?.openFileByMode)} onRepair={item => void repair(item.itemId, item.revision)} onOpen={item => void open(item.itemId, item.name)} onSubset={ids => void createSubset(ids)} />
        {!active ? <>{!recoveryReadOnly ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={busy} onClick={() => setConfirmDelete(true)}>{COPY.deleteSet}</button> : null}<button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={busy} onClick={() => void newSet()}>{COPY.newSet}</button></> : null}
        <Dialog open={confirmDelete} onOpenChange={setConfirmDelete} title={COPY.deleteSet} description={COPY.confirmDelete} role="alertdialog" initialFocusRef={cancelDelete}><div className="flex gap-2"><button type="button" className={ASK_CONTROL_CLASS} disabled={busy} onClick={() => void removeSet()}>{COPY.confirm}</button><button ref={cancelDelete} type="button" className={ASK_CONTROL_CLASS} disabled={busy} onClick={() => setConfirmDelete(false)}>{COPY.cancel}</button></div></Dialog>
      </>}
    </div></div>
    <Dialog open={expandedPreview !== null && canary !== null} onOpenChange={open => { if (!open) setExpandedPreview(null); }} title={expandedPreview === 'source' ? COPY.enlargeOriginal : expandedPreview === 'support' ? COPY.enlargeSupport : COPY.enlargeResult} description={expandedPreview === 'support' ? COPY.supportSize : COPY.nativeSize} surfaceWidthClass="max-w-[min(95vw,70rem)]"><div className="max-h-[70vh] overflow-auto">{expandedBlob && expandedPreview ? <BlobImage blob={expandedBlob} alt={expandedPreview === 'source' ? COPY.original : expandedPreview === 'support' ? COPY.support : COPY.result} native /> : null}</div></Dialog>
  </section>;
}

function Budget({ label, value, disabled, onChange }: Readonly<{ label: string; value: number; disabled: boolean; onChange: (value: number) => void }>) { return <label className="grid gap-1">{label}<input type="number" min="0" max="1000" step="0.01" disabled={disabled} className="min-h-11 rounded border border-control bg-input px-2" value={value / 1_000_000} onChange={event => onChange(toMicros(event.target.value))} /></label>; }
function Parameter({ parameter, value, onChange }: Readonly<{ parameter: GeneralImageMethodVersion['definition']['parameters'][number]; value: GeneralImageMethodScalar; onChange: (value: GeneralImageMethodScalar) => void }>) {
  if (parameter.type === 'boolean') return <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={value === true} onChange={event => onChange(event.target.checked)} />{parameter.name}</label>;
  return <label className="grid gap-1">{parameter.name}<input className="min-h-11 rounded border border-control bg-input px-2" type={parameter.type === 'number' ? 'number' : 'text'} min={parameter.type === 'number' ? parameter.min : undefined} max={parameter.type === 'number' ? parameter.max : undefined} maxLength={parameter.type === 'text' ? parameter.maxLength : undefined} value={String(value)} onChange={event => onChange(parameter.type === 'number' ? Number(event.target.value) : event.target.value)} /></label>;
}
