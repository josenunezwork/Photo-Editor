import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { listProjectMethods, saveProjectRecipeMethod, type GeneralImageMethodFence } from '@/lib/automation/generalImage/methodLibrary';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { Select } from '@/ui/primitives/Select';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { ObjectModelNeedLine } from '@/ui/projects/away/ObjectModelNeedLine';
import { useObjectModelNeed } from '@/ui/projects/away/objectModelNeed';
import { ProjectMethodComparison, prepareMethodComparison } from '@/ui/projects/project-methods-lazy/ProjectMethodComparison';
import { learnProjectBrandMarks } from '@/ui/projects/project-methods-lazy/projectMethodBrandMarks';
import { browserProjectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodBrowserSubject';
import {
  acceptProjectSample, prewarmProjectMethodSampleTrials, proveProjectMethod, tryProjectMethodOnSamples, type ProjectMethodSourceReader, type ProjectSampleTrial,
} from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { rgbaPreviewDataUrl } from '@/ui/projects/project-methods-lazy/projectMethodPreviewThumb';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_SET_PROJECT_LOOK_COPY as COPY } from './askSetProjectLookCopy';
import {
  ASK_SET_LOOK_MIN_SAMPLES, askSetToProjectLook, pickAskSetLookSamples, replaceAskSetLookSample, toggleAskSetLookSample,
  type AskSetProjectLookOffer,
} from './askSetToProjectLook';

/** A placeholder value no candidate photo id can equal, so a real photo id is never swallowed. */
const swapPlaceholderValue = (ids: readonly string[]) => {
  let value = '__swap__';
  while (ids.includes(value)) value += '_';
  return value;
};

interface PreparedLook {
  readonly fence: GeneralImageMethodFence;
  readonly version: GeneralImageMethodVersion;
  readonly trials: readonly ProjectSampleTrial[];
  readonly learnedMarks: boolean;
  readonly markLearningDocumentIds?: readonly string[];
  /** The picked photo ids these trials were run on, so a stale pick can never be saved. */
  readonly pickKey: string;
}

function LookSample({ sample, title, swap }: { readonly sample: ProjectSampleTrial; readonly title: string; readonly swap?: ReactNode }) {
  const result = sample.trial?.result;
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const bounds = result?.status === 'checks-passed' ? result.receipt.measurements?.sourceBounds : undefined;
  const comparison = useMemo(() => candidate ? prepareMethodComparison(candidate, 512, bounds) : null, [bounds, candidate]);
  return <li className="grid min-w-0 content-start gap-2 rounded bg-panel-raised p-3">
    <ProjectMethodComparison title={title} comparison={comparison} afterFallback={COPY.sampleUnavailable} />
    {sample.reason ? <p className="text-[12px] text-secondary">{sample.reason}</p> : null}
    {swap}
  </li>;
}

export default function AskSetProjectLookSave({ offer, onClose, onSaved }: {
  readonly offer: AskSetProjectLookOffer;
  readonly onClose: () => void;
  readonly onSaved: (name: string) => void;
}) {
  const nameId = useId();
  const nameRequiredId = useId();
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState(offer.settings.name.slice(0, 80));
  const [prepared, setPrepared] = useState<PreparedLook | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const { project, isCurrent } = offer;
  const modelNeed = useObjectModelNeed();
  const { watch: watchSubject, start: startNeed, finish: finishNeed, clear: clearNeed } = modelNeed;
  const candidates = offer.candidates ?? offer.samples;
  const [picked, setPicked] = useState<readonly string[]>(() => offer.samples.map(({ photo }) => photo.id));
  const samples = useMemo(() => pickAskSetLookSamples(candidates, picked), [candidates, picked]);
  const pickKey = samples.map(({ photo }) => photo.id).join('\n');
  const canSave = samples.length >= ASK_SET_LOOK_MIN_SAMPLES && prepared?.pickKey === pickKey
    && prepared.trials.length === samples.length
    && prepared.trials.every(sample => sample.trial?.result.status === 'checks-passed');

  // Trials start as soon as the project is read, so warm the worker on the next task rather than at an idle moment
  // (no `requestIdleCallback` in the scope). An unused worker closes on the pool's idle timer after the dialog shuts.
  useEffect(() => prewarmProjectMethodSampleTrials(undefined, { document: globalThis.document }), []);

  useEffect(() => {
    const abort = new AbortController();
    setPrepared(null);
    setMessage(null);
    clearNeed();
    if (samples.length < ASK_SET_LOOK_MIN_SAMPLES) return () => abort.abort();
    lifetime.current = abort;
    const prepare = async () => {
      const [version, list, incarnation] = await Promise.all([
        askSetToProjectLook(offer.settings), listProjectMethods(project.id), readProjectIncarnationV1(project.id, project.createdAt),
      ]);
      if (abort.signal.aborted) return;
      if (list.status === 'project-missing' || !isCurrent()) throw new Error(COPY.changed);
      if (list.status !== 'ready') throw new Error(COPY.readFailed);
      if (list.fence.incarnation !== incarnation) throw new Error(COPY.changed);
      const ids = samples.map(({ photo }) => photo.id);
      const heads = new Map(project.documents.map(photo => [photo.id, photo]));
      const originalProject = { ...project, documents: samples.map(({ photo }) => photo) };
      const readSource: ProjectMethodSourceReader = (source, id) => readProjectMethodSource(source, id, {
        ensureReadPermission, file: samples.find(sample => sample.photo.id === id)?.file,
      });
      const marks = await learnProjectBrandMarks(originalProject, readSource, abort.signal);
      const needToken = startNeed();
      const trials = await tryProjectMethodOnSamples(originalProject, version, {}, ids, readSource,
        undefined, abort.signal, watchSubject(browserProjectMethodSubjectEvidence), marks);
      if (abort.signal.aborted) return;
      finishNeed(needToken);
      if (!isCurrent()) throw new Error(COPY.changed);
      // Kept heads can lose the corner marks the old samples still have. Apply must learn from the live project.
      const markLearningDocumentIds = samples.every(({ photo }) => heads.get(photo.id) === photo) ? ids : undefined;
      setPrepared({ fence: list.fence, version, trials, learnedMarks: marks.templates.length > 0, markLearningDocumentIds, pickKey });
    };
    void prepare().catch(error => {
      if (!abort.signal.aborted) setMessage(error instanceof Error && error.message === COPY.changed ? error.message : COPY.readFailed);
    });
    return () => abort.abort();
  }, [attempt, isCurrent, offer.settings, pickKey, project, samples, watchSubject, startNeed, finishNeed, clearNeed]);

  const save = async () => {
    const signal = lifetime.current?.signal;
    const authorized = (durableProject: Readonly<LibraryProject>) => Boolean(signal && !signal.aborted && isCurrent())
      && durableProject.createdAt === project.createdAt && durableProject.updatedAt === project.updatedAt
      && durableProject.deletedAt === undefined;
    if (!canSave || !prepared || !name.trim() || savingRef.current) return;
    if (!authorized(project)) { setMessage(COPY.changed); return; }
    savingRef.current = true;
    let closed = false;
    setSaving(true);
    setMessage(null);
    try {
      for (const sample of prepared.trials) {
        if (!await acceptProjectSample(sample)) throw new Error(COPY.failed);
      }
      const proof = await proveProjectMethod(prepared.version, {}, prepared.trials, name.trim());
      if (!proof) throw new Error(COPY.failed);
      const result = prepared.trials[0]?.trial?.result;
      const previewUrl = result?.status === 'checks-passed' ? rgbaPreviewDataUrl(result.candidate.preview) : null;
      const saved = await saveProjectRecipeMethod(project.id, prepared.fence, proof.context, proof.proof, authorized, {
        ...(previewUrl ? { samplePreviewDataUrl: previewUrl } : {}),
        ...(prepared.markLearningDocumentIds ? { markLearningDocumentIds: prepared.markLearningDocumentIds } : {}),
        ...(prepared.learnedMarks ? { provedWithLearnedMarks: true } : {}),
        savedAt: Date.now(),
      });
      if (saved.status === 'saved' || saved.status === 'existing') {
        closed = true;
        if (!signal?.aborted) onSaved(proof.context.version.definition.name);
      } else if (!signal?.aborted) {
        const kept = saved.status === 'quota' ? await listProjectMethods(project.id) : null;
        const unreadable = kept?.status === 'ready' ? (kept.unreadableMethodIds?.length ?? 0) + (kept.unavailableMethods?.length ?? 0) : 0;
        setMessage(unreadable > 0 ? COPY.quotaWithUnreadable : saved.status === 'stale' || saved.status === 'project-missing' ? COPY.changed
          : saved.status === 'quota' ? COPY.quota : COPY.failed);
      }
    } catch {
      if (!signal?.aborted) setMessage(COPY.failed);
    } finally {
      savingRef.current = false;
      if (!signal?.aborted) {
        setSaving(false);
        // The save ended with a message rather than closing: put focus back on Save if it fell to the page.
        const active = globalThis.document?.activeElement;
        if (!closed && (!active || active === globalThis.document.body)) saveButtonRef.current?.focus();
      }
    }
  };

  const close = () => { if (!savingRef.current) onClose(); };
  const nameBlank = !name.trim();
  const saveOff = !canSave || nameBlank || saving;
  const retryPrepare = () => { setAttempt(current => current + 1); saveButtonRef.current?.focus(); };
  return <Dialog open title={COPY.title} description={COPY.review(offer.settings.size, samples.length)} dismissable={!saving}
    showCloseButton={!saving} surfaceWidthClass="w-[min(920px,calc(100vw-32px))]" onOpenChange={open => { if (!open) close(); }}
    footer={<>
      <button type="button" className={ASK_CONTROL_CLASS} aria-disabled={saving || undefined} onClick={close}>{COPY.cancel}</button>
      <button ref={saveButtonRef} type="button" className={ASK_PRIMARY_CLASS} aria-disabled={saveOff}
        aria-describedby={nameBlank && !saving ? nameRequiredId : undefined} onClick={() => void save()}>
        <SteadyLabel busy={saving} rest={COPY.acceptAndSave} working={COPY.saving} />
      </button>
    </>}>
    <div className="grid gap-3">
      <label htmlFor={nameId} className="grid w-full max-w-sm gap-1 text-[12px]">
        {COPY.name}
        <input id={nameId} className={FIELD_CLASS.panel} maxLength={80}
          value={name} onChange={event => setName(event.currentTarget.value)} disabled={saving} />
      </label>
      {nameBlank && !saving ? <p id={nameRequiredId} className="text-[12px] text-secondary">{COPY.nameRequired}</p> : null}
      {candidates.length > ASK_SET_LOOK_MIN_SAMPLES ? <fieldset className="grid gap-1 text-[12px]" disabled={saving}>
        <legend className="mb-1">{COPY.pickLegend} <span className="text-secondary">{COPY.pickCount(picked.length)}</span></legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {candidates.map(({ photo }) => {
            const on = picked.includes(photo.id);
            return <Checkbox key={photo.id} label={photo.title} checked={on} disabled={saving || (!on && picked.length >= 5)}
              onChange={() => setPicked(current => toggleAskSetLookSample(current, photo.id))} />;
          })}
        </div>
        {picked.length < ASK_SET_LOOK_MIN_SAMPLES ? <p role="status">{COPY.pickTooFew}</p> : null}
      </fieldset> : null}
      {message ? <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="text-[12px]">{message}</p>
        {message === COPY.readFailed ? <button type="button" className={ASK_CONTROL_CLASS} onClick={retryPrepare}>{COPY.retryPrepare}</button> : null}
      </div> : null}
      {/* Here because the samples were tried when this opened; after the download the person presses Try Again. */}
      <ObjectModelNeedLine need={modelNeed} onAgain={retryPrepare} />
      {prepared?.pickKey === pickKey ? <>
        {!canSave ? <p role="status" className="text-[12px]">{COPY.checksFailed}</p> : null}
        <ul className="grid gap-2 md:grid-cols-3">
          {prepared.trials.map(sample => {
            const title = samples.find(({ photo }) => photo.id === sample.refId)?.photo.title ?? sample.refId;
            const others = candidates.filter(({ photo }) => !picked.includes(photo.id));
            const placeholderValue = swapPlaceholderValue(others.map(({ photo }) => photo.id));
            return <LookSample key={sample.refId} sample={sample} title={title}
              swap={others.length > 0 ? <Select
                className="w-full [@media(pointer:coarse)]:min-h-11"
                disabled={saving}
                label={COPY.swapWith(title)}
                onChange={next => { if (next !== placeholderValue) setPicked(current => replaceAskSetLookSample(current, sample.refId, next)); }}
                options={[
                  { value: placeholderValue, label: COPY.swapPlaceholder },
                  ...others.map(({ photo }) => ({ value: photo.id, label: photo.title })),
                ]}
                value={placeholderValue}
              /> : null} />;
          })}
        </ul>
      </> : !message && samples.length >= ASK_SET_LOOK_MIN_SAMPLES ? <p role="status" className="text-[12px]">{COPY.preparing}</p> : null}
    </div>
  </Dialog>;
}
