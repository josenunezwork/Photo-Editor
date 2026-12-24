import { useEffect, useId, useRef, useState } from 'react';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import { Select } from '@/ui/primitives/Select';
import type { GeneralImageMethodEvidence, GeneralImageMethodVersion, GeneralImageMethodView } from '@/lib/automation/generalImage/methodTypes';
import { parseGeneralImageMethodQualification, parseStoredGeneralImageMethodQualification, sameGeneralImageMethodQualification, type GeneralImageMethodQualification } from '@/lib/automation/generalImage/methodQualification';
import { matchesGeneralImageMethodSupportSetCapability } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { matchesGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import type { GeneralImageMethodRetrievalContext } from '@/lib/automation/generalImage/methodRetrieval';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_METHODS_COPY as COPY } from './generalImageMethodsCopy';
import type { GeneralImageMethodLearningObservation } from '@/lib/automation/generalImage/methodLearning';
import type { GeneralImageProjectMethodLearning, GeneralImageReadOnlyMethodHistory } from '@/lib/automation/generalImage/methodLibrary';
import { GeneralImageMethodLocalization } from './GeneralImageMethodLocalization';
import { GeneralImageMethodObservations } from './GeneralImageMethodObservations';
import { GENERAL_IMAGE_METHOD_LEARNING_COPY as LEARNING_COPY } from './generalImageMethodLearningCopy';
import { GeneralImageMethodCompatibility } from './GeneralImageMethodCompatibility';
import { GENERAL_IMAGE_METHOD_COMPATIBILITY_COPY as COMPATIBILITY_COPY } from './generalImageMethodCompatibilityCopy';
import { inspectGeneralImageMethodCompatibility } from '@/lib/automation/generalImage/methodCompatibility';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { lookHasUnreadableVersion } from '@/lib/automation/generalImage/methodUnavailable';
import { latestProjectMethods } from './generalImageMethodsSelection';

interface Props {
  readonly retrievalContext?: GeneralImageMethodRetrievalContext;
  readonly projectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string }>[];
  readonly onProjectChange: (projectId: string | null) => void;
  readonly starting: boolean;
  readonly selectionMode: 'automatic' | 'manual';
  readonly onSelectionModeChange: (mode: 'automatic' | 'manual') => void;
  readonly admitted: readonly GeneralImageMethodVersion[];
  readonly assignmentProjectId: string | null;
  readonly assignmentFence: Readonly<{ incarnation: string; epoch: string }> | null;
  readonly started: boolean;
  readonly controller: GeneralImageTaskController | null;
  readonly methods: readonly GeneralImageMethodView[];
  readonly selected: readonly GeneralImageMethodVersion[];
  readonly onSelectedChange: (methods: readonly GeneralImageMethodVersion[], fence: Readonly<{ incarnation: string; epoch: string }> | null) => void;
}

/** This view requests storage only on an explicit gesture and keeps model text inert. */
const NO_PROJECT = '__no-project__';
export function GeneralImageMethods({ retrievalContext, projectId, projects, onProjectChange, starting, selectionMode, onSelectionModeChange, admitted, assignmentProjectId, assignmentFence, started, controller, methods, selected, onSelectedChange }: Readonly<Props>) {
  const id = useId();
  const [library, setLibrary] = useState<readonly GeneralImageMethodVersion[] | null>(null);
  const [readOnlyHistory, setReadOnlyHistory] = useState<readonly GeneralImageReadOnlyMethodHistory[]>([]);
  const [libraryEvidence, setLibraryEvidence] = useState<readonly Readonly<{ methodId: string; contentDigest: string; summary: GeneralImageMethodEvidence }>[]>([]);
  const [libraryLearning, setLibraryLearning] = useState<readonly GeneralImageProjectMethodLearning[]>([]);
  const [libraryFence, setLibraryFence] = useState<Readonly<{ incarnation: string; epoch: string }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const currentSelected = useRef(selected); currentSelected.current = selected;
  const currentProject = useRef(projectId);
  const currentController = useRef(controller);
  const preparedCapability = useRef(retrievalContext?.methodPreparedReference); preparedCapability.current = retrievalContext?.methodPreparedReference;
  const supportSetCapability = useRef(retrievalContext?.methodSupportSet); supportSetCapability.current = retrievalContext?.methodSupportSet;
  const mounted = useRef(true);
  currentProject.current = projectId;
  currentController.current = controller;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setLibrary(null); setReadOnlyHistory([]); setLibraryEvidence([]); setLibraryLearning([]); setLibraryFence(null); setMessage(null); setSaved(new Set()); setBusy(false); }, [projectId]);
  useEffect(() => { setLibrary(null); setReadOnlyHistory([]); setLibraryEvidence([]); setLibraryLearning([]); setLibraryFence(null); }, [retrievalContext?.methodPreparedReference, retrievalContext?.methodSupportSet]);
  const canSave = !!projectId && started && projectId === assignmentProjectId && assignmentFence !== null;
  const keyOf = (method: Pick<GeneralImageMethodVersion, 'methodId' | 'contentDigest'>) => `${method.methodId}:${method.contentDigest}`;

  async function load() {
    if (!projectId || busy || starting) return;
    const project = projectId;
    const capability = preparedCapability.current;
    const supportSet = supportSetCapability.current;
    setBusy(true); setMessage(null);
    try {
      const store = await import('@/lib/automation/generalImage/methodLibrary');
      const result = await (supportSet ? store.listProjectMethods(project, capability, supportSet) : capability ? store.listProjectMethods(project, capability) : store.listProjectMethods(project));
      if (currentProject.current !== project || preparedCapability.current !== capability || supportSetCapability.current !== supportSet) return;
      if (result.status !== 'ready') { setMessage(COPY.storageError); return; }
      if (result.unreadableMethodIds) setMessage(COPY.someUnreadable);
      setLibraryFence(result.fence);
      setReadOnlyHistory(result.readOnlyHistory ?? []);
      setLibraryEvidence(result.evidence ?? []);
      setLibrary(result.methods.filter(method => !lookHasUnreadableVersion(result, method.methodId)));
      setLibraryLearning(result.learning ?? []);
      const available = new Map(result.methods.filter(method => !lookHasUnreadableVersion(result, method.methodId)).map(method => [keyOf(method), method]));
      const retained = currentSelected.current.flatMap(method => { const current = available.get(keyOf(method)); return current ? [current] : []; });
      currentSelected.current = retained;
      onSelectedChange(retained, result.fence);
    } catch { if (currentProject.current === project) setMessage(COPY.storageError); }
    finally { if (currentProject.current === project) setBusy(false); }
  }
  async function save(method: GeneralImageMethodView) {
    if (!projectId || !canSave || !assignmentFence || busy || !controller?.exportMethod || !controller.methodEvidence) return;
    const project = projectId;
    const captured = controller.getSnapshot();
    const capability = preparedCapability.current;
    const supportSet = supportSetCapability.current;
    let evidence: GeneralImageMethodEvidence | null = null;
    let checkedQualification: GeneralImageMethodQualification | null = null;
    const stillAuthorized = () => {
      if (!mounted.current || currentProject.current !== project || currentController.current !== controller || preparedCapability.current !== capability || supportSetCapability.current !== supportSet) return false;
      const current = controller.getSnapshot();
      const currentEvidence = evidence ? controller.methodEvidence?.(method.methodId, method.contentDigest) : null;
      return (!evidence || !!currentEvidence && currentEvidence.basis === evidence.basis && currentEvidence.requirementCount === evidence.requirementCount && currentEvidence.sourceDigest === evidence.sourceDigest && currentEvidence.serviceContextDigest === evidence.serviceContextDigest && currentEvidence.qualification === evidence.qualification && sameGeneralImageMethodQualification(currentEvidence.qualification, checkedQualification, capability, supportSet))
        && captured.taskId !== null && current.taskId === captured.taskId && current.intentRevision === captured.intentRevision
        && !current.pendingDirection && !['stopped', 'expired', 'failed'].includes(current.phase)
        && !!current.methods?.some(item => item.methodId === method.methodId && item.contentDigest === method.contentDigest && item.status === 'tested-here' && !item.retired);
    };
    if (!stillAuthorized()) { setMessage(COPY.saveUnavailable); return; }
    setBusy(true); setMessage(null);
    try {
      const version = await controller.exportMethod(method.methodId, method.contentDigest);
      if (!version || !stillAuthorized()) { if (mounted.current && currentProject.current === project) setMessage(COPY.saveUnavailable); return; }
      if (version.definition.schema === 'general-image-method-v5' && !matchesGeneralImageMethodSupportSetCapability(version.definition, supportSet)) { setMessage(COPY.supportSetSaveUnavailable); return; }
      if (version.definition.schema === 'general-image-method-v4' && !matchesGeneralImageMethodPreparedReferenceCapability(version.definition, capability)) { setMessage(COPY.preparedSaveUnavailable); return; }
      const currentEvidence = controller.methodEvidence(method.methodId, method.contentDigest);
      checkedQualification = parseGeneralImageMethodQualification(currentEvidence?.qualification, capability, supportSet);
      evidence = currentEvidence && checkedQualification ? { ...currentEvidence } : null;
      if (!evidence || checkedQualification?.methodContentDigest !== method.contentDigest || checkedQualification.serviceContextDigest !== (evidence.serviceContextDigest ?? null) || typeof evidence.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.sourceDigest) || (version.definition.artifact.kind === 'image-service' && (typeof evidence.serviceContextDigest !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.serviceContextDigest))) || !stillAuthorized()) { if (mounted.current && currentProject.current === project) setMessage(COPY.saveUnavailable); return; }
      const store = await import('@/lib/automation/generalImage/methodLibrary');
      if (!stillAuthorized()) return;
      const result = await (supportSet ? store.saveProjectMethod(project, assignmentFence, version, stillAuthorized, evidence, capability, supportSet) : capability ? store.saveProjectMethod(project, assignmentFence, version, stillAuthorized, evidence, capability) : store.saveProjectMethod(project, assignmentFence, version, stillAuthorized, evidence));
      if (currentProject.current !== project) return;
      if (result.status !== 'saved' && result.status !== 'existing') { setMessage(COPY.saveError); return; }
      setSaved(previous => new Set([...previous, keyOf(version)]));
      setLibrary(previous => previous ? [...previous.filter(item => keyOf(item) !== keyOf(version)), version] : previous);
      setLibraryEvidence(previous => [...previous.filter(item => keyOf(item) !== keyOf(version)), { methodId: version.methodId, contentDigest: version.contentDigest, summary: evidence! }]);
      setMessage(COPY.saved);
    } catch { if (currentProject.current === project) setMessage(COPY.saveError); }
    finally { if (currentProject.current === project) setBusy(false); }
  }
  async function retainObservation(method: GeneralImageMethodView, observation: GeneralImageMethodLearningObservation) {
    if (!projectId || !canSave || !assignmentFence || busy || starting || !controller) return;
    const project = projectId;
    const captured = controller.getSnapshot();
    const capability = preparedCapability.current;
    const supportSet = supportSetCapability.current;
    const stillAuthorized = () => {
      if (!mounted.current || currentProject.current !== project || currentController.current !== controller || preparedCapability.current !== capability || supportSetCapability.current !== supportSet) return false;
      const current = controller.getSnapshot();
      return current.taskId !== null && current.taskId === captured.taskId && current.intentRevision === captured.intentRevision
        && !current.pendingDirection && !current.transitionPending && !['stopped', 'expired', 'failed', 'publishing'].includes(current.phase)
        && !!current.methods?.some(item => keyOf(item) === keyOf(method) && !item.retired
          && item.learningObservations?.includes(observation));
    };
    if (keyOf(observation) !== keyOf(method) || !stillAuthorized()) { setMessage(LEARNING_COPY.unavailable); return; }
    setBusy(true); setMessage(null);
    try {
      const store = await import('@/lib/automation/generalImage/methodLibrary');
      const listed = await (supportSetCapability.current ? store.listProjectMethods(project, preparedCapability.current, supportSetCapability.current) : preparedCapability.current ? store.listProjectMethods(project, preparedCapability.current) : store.listProjectMethods(project));
      if (!stillAuthorized()) return;
      const record = listed.status === 'ready' ? listed.learning?.find(item => keyOf(item) === keyOf(method)) : null;
      if (listed.status !== 'ready' || listed.fence.incarnation !== assignmentFence.incarnation || listed.fence.epoch !== assignmentFence.epoch || !record?.qualified) { setMessage(LEARNING_COPY.unavailable); return; }
      const result = await store.appendProjectMethodLearning(project, assignmentFence, record, observation, stillAuthorized);
      if (!stillAuthorized()) return;
      setMessage(result.status === 'appended' ? LEARNING_COPY.retained : result.status === 'full' ? LEARNING_COPY.full : LEARNING_COPY.error);
      if (result.status === 'appended') {
        const refreshed = await (supportSetCapability.current ? store.listProjectMethods(project, preparedCapability.current, supportSetCapability.current) : preparedCapability.current ? store.listProjectMethods(project, preparedCapability.current) : store.listProjectMethods(project));
        if (stillAuthorized() && refreshed.status === 'ready') { setLibraryLearning(refreshed.learning ?? []); setLibraryFence(refreshed.fence); }
      }
    } catch { if (mounted.current && currentProject.current === project) setMessage(LEARNING_COPY.error); }
    finally { if (mounted.current && currentProject.current === project) setBusy(false); }
  }
  async function removeObservation(record: GeneralImageProjectMethodLearning, index: number | null) {
    if (!projectId || !libraryFence || busy || starting) return;
    const project = projectId;
    const stillAuthorized = () => mounted.current && currentProject.current === project;
    setBusy(true); setMessage(null);
    try {
      const store = await import('@/lib/automation/generalImage/methodLibrary');
      const result = await store.removeProjectMethodLearning(project, libraryFence, record, index, stillAuthorized);
      if (!stillAuthorized()) return;
      setMessage(result.status === 'removed' ? LEARNING_COPY.removed : LEARNING_COPY.error);
      if (result.status === 'removed') {
        const refreshed = await (supportSetCapability.current ? store.listProjectMethods(project, preparedCapability.current, supportSetCapability.current) : preparedCapability.current ? store.listProjectMethods(project, preparedCapability.current) : store.listProjectMethods(project));
        if (stillAuthorized() && refreshed.status === 'ready') { setLibraryLearning(refreshed.learning ?? []); setLibraryFence(refreshed.fence); }
      }
    } catch { if (stillAuthorized()) setMessage(LEARNING_COPY.error); }
    finally { if (stillAuthorized()) setBusy(false); }
  }
  async function remove(version: GeneralImageMethodVersion) {
    if (!projectId || !libraryFence || busy || starting) return;
    const project = projectId;
    const capability = preparedCapability.current;
    const supportSet = supportSetCapability.current;
    const stillCurrent = () => mounted.current && currentProject.current === project;
    let deleted = false;
    setBusy(true); setMessage(null);
    try {
      const store = await import('@/lib/automation/generalImage/methodLibrary');
      if (!stillCurrent()) return;
      const result = await store.deleteProjectMethod(project, libraryFence, version.methodId, version.contentDigest);
      if (!stillCurrent()) return;
      if (result.status !== 'deleted' && result.status !== 'missing') { setMessage(COPY.deleteError); return; }
      deleted = true;
      const key = keyOf(version);
      const retained = currentSelected.current.filter(item => keyOf(item) !== key);
      currentSelected.current = retained;
      // A completed deletion revokes the old fence even if the following read fails.
      setLibrary(null); setReadOnlyHistory([]); setLibraryEvidence([]); setLibraryLearning([]); setLibraryFence(null);
      onSelectedChange(retained, null);
      setSaved(previous => new Set([...previous].filter(item => item !== key)));
      const refreshed = await (supportSet ? store.listProjectMethods(project, capability, supportSet) : capability ? store.listProjectMethods(project, capability) : store.listProjectMethods(project));
      if (!stillCurrent() || preparedCapability.current !== capability || supportSetCapability.current !== supportSet) return;
      if (refreshed.status !== 'ready') { setMessage(COPY.storageError); return; }
      setLibrary(refreshed.methods.filter(method => !lookHasUnreadableVersion(refreshed, method.methodId))); setReadOnlyHistory(refreshed.readOnlyHistory ?? []);
      setLibraryEvidence(refreshed.evidence ?? []); setLibraryLearning(refreshed.learning ?? []); setLibraryFence(refreshed.fence);
      const available = new Map(refreshed.methods.map(method => [keyOf(method), method]));
      const remaining = currentSelected.current.flatMap(method => { const current = available.get(keyOf(method)); return current ? [current] : []; });
      currentSelected.current = remaining;
      onSelectedChange(remaining, refreshed.fence);
    } catch { if (stillCurrent()) setMessage(deleted ? COPY.storageError : COPY.deleteError); }
    finally { if (stillCurrent()) setBusy(false); }
  }
  return <section aria-label={COPY.open} className="grid gap-2 border-t border-border py-2 text-[12px] leading-5 text-secondary">
    <p>{COPY.introduction}</p>
    {started && methods.length === 0 ? <p className="p-6 text-center text-secondary">{COPY.none}</p> : null}
    {methods.map(method => {
      const definition = controller?.inspectMethod?.(method.methodId, method.contentDigest) ?? null;
      const key = keyOf(method);
      const recordedQualification = parseStoredGeneralImageMethodQualification(method.qualification);
      const preparedSaveSupported = definition?.definition.schema === 'general-image-method-v5'
        ? matchesGeneralImageMethodSupportSetCapability(definition.definition, retrievalContext?.methodSupportSet)
        : definition?.definition.schema === 'general-image-method-v4'
        ? matchesGeneralImageMethodPreparedReferenceCapability(definition.definition, retrievalContext?.methodPreparedReference)
        : recordedQualification?.preparation?.proofRevision !== 'sam-source-reference-v1' && recordedQualification?.preparation?.proofRevision !== 'sam-support-set-v1';
      const retained = libraryLearning.find(item => keyOf(item) === key);
      const snapshot = controller?.getSnapshot();
      const learningDisabled = busy || starting || !canSave || !!snapshot?.transitionPending || !!snapshot?.pendingDirection || !snapshot?.taskId || ['stopped', 'expired', 'failed', 'publishing'].includes(snapshot.phase);
      const requirements = controller?.getSnapshot().requirements ?? [];
      const reviewedTexts = (method.latestTrial?.requirementIds ?? []).flatMap(id => {
        const requirement = requirements.find(item => item.id === id);
        return requirement ? [requirement.text] : [];
      });
      return <article key={key} data-method-status={method.status} data-method-id={method.methodId} data-method-digest={method.contentDigest} className="grid gap-1 rounded bg-panel-raised p-3">
        <p className="break-words text-primary">{method.name} · {COPY.version(method.version)}</p>
        <p>{COPY.status[method.status]} · {COPY.trials(method.trials)}{method.retired ? ` · ${COPY.retired}` : ''}{method.origin ? ` · ${COPY.origin[method.origin]}` : ''}</p>
        <p>{qualificationLabel(method.qualification, retrievalContext?.methodPreparedReference, retrievalContext?.methodSupportSet)}</p>
        {definition ? <><p className="break-words">{COPY.purposeSummary(definition.definition.purpose)}</p><p className="break-words">{COPY.applicabilitySummary(definition.definition.appliesWhen)}</p></> : null}
        {method.latestTrial?.summary ? <p className="break-words">{method.latestTrial.summary}</p> : null}
        {reviewedTexts.length ? <p className="break-words">{COPY.reviewedRequirements(reviewedTexts)}</p> : null}
        <GeneralImageMethodObservations observations={(method.learningObservations ?? []).filter(item => keyOf(item) === key)} disabled={learningDisabled || !(saved.has(key) || method.saved || retained?.qualified)} onRetain={observation => void retainObservation(method, observation)} />
        {retained ? <GeneralImageMethodObservations title={LEARNING_COPY.retainedHistory} observations={retained.observations} disabled={busy || starting} onRemove={index => void removeObservation(retained, index)} /> : null}
        {retained?.warning ? <><p>{LEARNING_COPY.invalid}</p><button type="button" className={`${ASK_CONTROL_CLASS} min-h-7 [@media(pointer:coarse)]:min-h-11 w-fit`} aria-disabled={busy || starting || undefined} onClick={() => void removeObservation(retained, null)}>{LEARNING_COPY.clear}</button></> : null}
        {definition ? <MethodInspector version={definition} context={retrievalContext} observedPreparation={controller?.methodEvidence?.(method.methodId, method.contentDigest)?.preparation ?? recordedQualification?.preparation} /> : null}
        {method.status === 'tested-here' && !method.retired && canSave ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-7 [@media(pointer:coarse)]:min-h-11 w-fit`} disabled={!recordedQualification || !preparedSaveSupported} aria-disabled={busy || undefined} onClick={() => void save(method)}><SteadyLabel busy={busy} rest={COPY.save} working={COPY.saving} /></button> : null}
        {saved.has(key) || method.saved ? <p>{COPY.saved}</p> : null}
      </article>;
    })}
    <section aria-label={COPY.project} className="grid gap-2 border-t border-border pt-2">
      <p className="font-medium text-primary">{COPY.project}</p>
      {!started ? <div className="grid gap-1 text-primary">{COPY.chooseProject}
        <Select label={COPY.chooseProject} className="min-h-7 [@media(pointer:coarse)]:min-h-11" disabled={starting || busy} value={projectId ?? NO_PROJECT}
          options={[{ value: NO_PROJECT, label: COPY.noProject }, ...projects.map(project => ({ value: project.id, label: project.name }))]}
          onChange={id => onProjectChange(projects.some(project => project.id === id) ? id : null)} />
      </div> : null}
      {!projectId ? <p>{COPY.projectUnavailable}</p> : started && !canSave ? <p>{projectId !== assignmentProjectId ? COPY.staleProject : COPY.storageError}</p> : <>
        {!started ? <><p>{COPY.projectDisclosure}</p><RadioGroup label={COPY.selectionMode} name={`${id}-mode`} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" disabled={busy || starting} value={selectionMode}
          options={[{ value: 'automatic', label: COPY.automatic, description: COPY.automaticMeaning }, { value: 'manual', label: COPY.manual }]}
          onValueChange={mode => onSelectionModeChange(mode as 'automatic' | 'manual')} /></> : <details><summary className="focus-ring min-h-7 cursor-pointer rounded px-2 py-1 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.included}</summary>{admitted.length ? <ul>{admitted.map(method => <li key={keyOf(method)}>{COPY.includedVersion(method.definition.name, method.version)}</li>)}</ul> : <p className="p-6 text-center text-secondary">{COPY.noIncluded}</p>}</details>}
        {library === null ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-7 [@media(pointer:coarse)]:min-h-11 w-fit`} aria-disabled={busy || starting || undefined} onClick={() => void load()}><SteadyLabel busy={busy} rest={COPY.load} working={COPY.loading} /></button> : null}
        {!started && library?.length === 0 && readOnlyHistory.length === 0 ? <p className="p-6 text-center text-secondary">{COPY.empty}</p> : null}
        {!started ? (selectionMode === 'automatic' && library ? latestProjectMethods(library, retrievalContext) : library)?.map(version => {
          const key = keyOf(version);
          const checked = selected.some(item => keyOf(item) === key);
          return <article className="grid gap-1 rounded bg-panel-raised p-3" key={key}>
            {selectionMode === 'manual' ? <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" aria-label={COPY.select(version.definition.name)} checked={checked} disabled={busy || starting || (!checked && selected.length >= 8 && !selected.some(item => item.methodId === version.methodId))} onChange={event => onSelectedChange(event.target.checked ? [...selected.filter(item => item.methodId !== version.methodId), version] : selected.filter(item => keyOf(item) !== key), libraryFence)}
              label={<>{COPY.select(version.definition.name)} · {COPY.version(version.version)}</>} /> : <p className="text-primary">{COPY.includedVersion(version.definition.name, version.version)}</p>}
            <p>{qualificationLabel(libraryEvidence.find(item => keyOf(item) === key)?.summary.qualification, retrievalContext?.methodPreparedReference, retrievalContext?.methodSupportSet)}</p>
            <GeneralImageMethodObservations title={LEARNING_COPY.retainedHistory} observations={libraryLearning.find(item => keyOf(item) === key)?.observations ?? []} disabled={busy || starting} onRemove={index => { const record = libraryLearning.find(item => keyOf(item) === key); if (record) void removeObservation(record, index); }} />
            {libraryLearning.find(item => keyOf(item) === key)?.warning ? <><p>{LEARNING_COPY.invalid}</p><button type="button" className={`${ASK_CONTROL_CLASS} min-h-7 [@media(pointer:coarse)]:min-h-11 w-fit`} aria-disabled={busy || starting || undefined} onClick={() => { const record = libraryLearning.find(item => keyOf(item) === key); if (record) void removeObservation(record, null); }}>{LEARNING_COPY.clear}</button></> : null}
            <MethodInspector version={version} context={retrievalContext} observedPreparation={libraryEvidence.find(item => keyOf(item) === key)?.summary.preparation} />
            <button type="button" className={`${ASK_CONTROL_CLASS} min-h-7 [@media(pointer:coarse)]:min-h-11 w-fit`} aria-disabled={busy || starting || undefined} onClick={() => void remove(version)}>{COPY.remove(version.definition.name)}</button>
          </article>;
        }) : null}
        {!started && selectionMode === 'automatic' && library?.some(version => inspectGeneralImageMethodCompatibility(version, retrievalContext).state === 'unavailable') ? <details><summary className="focus-ring min-h-7 cursor-pointer rounded px-2 py-1 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COMPATIBILITY_COPY.excluded}</summary>{library.filter(version => inspectGeneralImageMethodCompatibility(version, retrievalContext).state === 'unavailable').map(version => <article key={keyOf(version)} className="grid gap-1 rounded bg-panel-raised p-3"><p className="text-primary">{COPY.includedVersion(version.definition.name, version.version)}</p><GeneralImageMethodCompatibility method={version} context={retrievalContext} /></article>)}</details> : null}
        {readOnlyHistory.length ? <section aria-label={COPY.readOnlyHistory} className="grid gap-2"><h4 className="font-medium text-primary">{COPY.readOnlyHistory}</h4>{readOnlyHistory.map(entry => <article key={keyOf(entry.version)} className="grid gap-1 rounded bg-panel-raised p-3"><p className="text-primary">{COPY.includedVersion(entry.version.definition.name, entry.version.version)}</p><p>{entry.reason === 'requires-support-set-support' ? COPY.supportSetSupportRequired : COPY.preparedSupportRequired}</p><MethodInspector version={entry.version} context={retrievalContext} observedPreparation={entry.evidence.preparation} /></article>)}</section> : null}
        {!started && selectionMode === 'manual' && selected.length ? <p>{COPY.selected(selected.length)}</p> : null}
      </>}
    </section>
    {message ? <p role="status" className="text-primary">{message}</p> : null}
  </section>;
}

function qualificationLabel(qualification: GeneralImageMethodEvidence['qualification'] | null | undefined, capability?: GeneralImageMethodRetrievalContext['methodPreparedReference'], supportSet?: GeneralImageMethodRetrievalContext['methodSupportSet']): string {
  const checked = parseGeneralImageMethodQualification(qualification, capability, supportSet);
  const recorded = checked ?? parseStoredGeneralImageMethodQualification(qualification);
  if (!checked && recorded?.preparation?.proofRevision === 'sam-support-set-v1') return COPY.recordedSupportSetReviewWithoutSupport(recorded.basis);
  if (!checked && recorded?.preparation?.proofRevision === 'sam-source-reference-v1') return COPY.recordedReviewWithoutSupport(recorded.basis);
  return checked?.basis === 'expert' ? COPY.expertExample : checked?.basis === 'human' ? COPY.humanExample : COPY.unqualifiedExample;
}

function MethodInspector({ version, context, observedPreparation }: Readonly<{ version: GeneralImageMethodVersion; context?: GeneralImageMethodRetrievalContext; observedPreparation?: GeneralImageMethodRegionPreparationSummary }>) {
  const definition = version.definition;
  return <details><summary className="focus-ring min-h-7 cursor-pointer rounded px-2 py-1 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.inspect}</summary>
    <GeneralImageMethodCompatibility method={version} context={context} />
    <GeneralImageMethodLocalization method={version} observedPreparation={observedPreparation} />
    <dl className="grid gap-2 break-words"><div><dt className="text-primary">{COPY.purpose}</dt><dd>{definition.purpose}</dd></div><div><dt className="text-primary">{COPY.applies}</dt><dd>{definition.appliesWhen}</dd></div><div><dt className="text-primary">{COPY.excludes}</dt><dd>{definition.excludes}</dd></div><div><dt className="text-primary">{COPY.guidance}</dt><dd className="whitespace-pre-wrap">{definition.guidance}</dd></div>
      {definition.parameters.length ? <div><dt className="text-primary">{COPY.parameters}</dt><dd>{definition.parameters.map(parameter => parameter.name).join(', ')}</dd></div> : null}
      {definition.referenceSlots.length ? <div><dt className="text-primary">{COPY.references}</dt><dd>{definition.referenceSlots.map(slot => `${slot.name} (${slot.required ? COPY.required : COPY.optional})`).join(', ')}</dd></div> : null}
    </dl>
    {definition.artifact.kind === 'python' ? <details><summary className="focus-ring min-h-7 cursor-pointer rounded px-2 py-1 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.code}</summary><pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all pb-2">{definition.artifact.program}</pre></details> : definition.artifact.kind === 'composition' ? <p>{COPY.native}: {definition.artifact.plan.kind}</p> : definition.artifact.kind === 'image-service' ? <section className="grid gap-1 border-t border-border pt-2" aria-label={COPY.serviceTemplate}>
      <p className="font-medium text-primary">{COPY.serviceTemplate}</p>
      <p className="whitespace-pre-wrap break-words">{definition.artifact.promptParts.map((part, index) => part.kind === 'literal' ? <span key={index}>{part.text}</span> : <span key={index} className="font-medium text-primary">{COPY.parameterPlaceholder(part.name)}</span>)}</p>
      <p>{definition.artifact.target === 'region-required' ? COPY.serviceRegion : COPY.serviceAllowedArea}</p>
      <p>{COPY.serviceFreshReview}</p>
    </section> : null}
  </details>;
}
