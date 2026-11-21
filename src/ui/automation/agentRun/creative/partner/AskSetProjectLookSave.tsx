import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { listProjectMethods, saveProjectRecipeMethod, type GeneralImageMethodFence } from '@/lib/automation/generalImage/methodLibrary';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { readProjectIncarnationV1 } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { Dialog } from '@/ui/primitives/Dialog';
import { ProjectMethodComparison, prepareMethodComparison } from '@/ui/projects/project-methods-lazy/ProjectMethodComparison';
import { learnProjectBrandMarks } from '@/ui/projects/project-methods-lazy/projectMethodBrandMarks';
import { browserProjectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodBrowserSubject';
import {
  acceptProjectSample, proveProjectMethod, tryProjectMethodOnSamples, type ProjectMethodSourceReader, type ProjectSampleTrial,
} from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { rgbaPreviewDataUrl } from '@/ui/projects/project-methods-lazy/projectMethodPreviewThumb';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_SET_PROJECT_LOOK_COPY as COPY } from './askSetProjectLookCopy';
import { askSetToProjectLook, type AskSetProjectLookOffer } from './askSetToProjectLook';

interface PreparedLook {
  readonly fence: GeneralImageMethodFence;
  readonly version: GeneralImageMethodVersion;
  readonly trials: readonly ProjectSampleTrial[];
  readonly learnedMarks: boolean;
  readonly markLearningDocumentIds?: readonly string[];
}

function LookSample({ sample, title }: { readonly sample: ProjectSampleTrial; readonly title: string }) {
  const result = sample.trial?.result;
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const bounds = result?.status === 'checks-passed' ? result.receipt.measurements?.sourceBounds : undefined;
  const comparison = useMemo(() => candidate ? prepareMethodComparison(candidate, 512, bounds) : null, [bounds, candidate]);
  return <li className="grid min-w-0 content-start gap-2 rounded border border-border bg-panel-raised p-2">
    <ProjectMethodComparison title={title} comparison={comparison} afterFallback={COPY.sampleUnavailable} />
    {sample.reason ? <p className="text-[12px] text-secondary">{sample.reason}</p> : null}
  </li>;
}

export default function AskSetProjectLookSave({ offer, onClose, onSaved }: {
  readonly offer: AskSetProjectLookOffer;
  readonly onClose: () => void;
  readonly onSaved: (name: string) => void;
}) {
  const nameId = useId();
  const [name, setName] = useState(offer.settings.name.slice(0, 80));
  const [prepared, setPrepared] = useState<PreparedLook | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const { project, samples, isCurrent } = offer;
  const canSave = prepared?.trials.length === samples.length
    && prepared.trials.every(sample => sample.trial?.result.status === 'checks-passed');

  useEffect(() => {
    const abort = new AbortController();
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
      const trials = await tryProjectMethodOnSamples(originalProject, version, {}, ids, readSource,
        undefined, abort.signal, browserProjectMethodSubjectEvidence, marks);
      if (abort.signal.aborted) return;
      if (!isCurrent()) throw new Error(COPY.changed);
      // Kept heads can lose the corner marks the old samples still have. Apply must learn from the live project.
      const markLearningDocumentIds = samples.every(({ photo }) => heads.get(photo.id) === photo) ? ids : undefined;
      setPrepared({ fence: list.fence, version, trials, learnedMarks: marks.templates.length > 0, markLearningDocumentIds });
    };
    void prepare().catch(error => {
      if (!abort.signal.aborted) setMessage(error instanceof Error && error.message === COPY.changed ? COPY.changed : COPY.readFailed);
    });
    return () => abort.abort();
  }, [isCurrent, offer.settings, project, samples]);

  const save = async () => {
    const signal = lifetime.current?.signal;
    const authorized = (durableProject: Readonly<LibraryProject>) => Boolean(signal && !signal.aborted && isCurrent())
      && durableProject.createdAt === project.createdAt && durableProject.updatedAt === project.updatedAt
      && durableProject.deletedAt === undefined;
    if (!canSave || !prepared || !name.trim() || savingRef.current) return;
    if (!authorized(project)) { setMessage(COPY.changed); return; }
    savingRef.current = true;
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
        if (!signal?.aborted) onSaved(proof.context.version.definition.name);
      } else if (!signal?.aborted) {
        setMessage(saved.status === 'stale' || saved.status === 'project-missing' ? COPY.changed
          : saved.status === 'quota' ? COPY.quota : COPY.failed);
      }
    } catch {
      if (!signal?.aborted) setMessage(COPY.failed);
    } finally {
      savingRef.current = false;
      if (!signal?.aborted) setSaving(false);
    }
  };

  const close = () => { if (!savingRef.current) onClose(); };
  return <Dialog open title={COPY.title} description={COPY.review(offer.settings.size)} dismissable={!saving}
    showCloseButton={!saving} surfaceWidthClass="w-[min(920px,calc(100vw-32px))]" onOpenChange={open => { if (!open) close(); }}
    footer={<>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={saving} onClick={close}>{COPY.cancel}</button>
      <button type="button" className={ASK_PRIMARY_CLASS} disabled={!canSave || !name.trim() || saving} onClick={() => void save()}>
        {saving ? COPY.saving : COPY.acceptAndSave}
      </button>
    </>}>
    <div className="grid gap-3">
      <label htmlFor={nameId} className="grid w-full max-w-sm gap-1 text-[12px]">
        {COPY.name}
        <input id={nameId} className="focus-ring rounded border border-border bg-input px-2 py-1.5" maxLength={80}
          value={name} onChange={event => setName(event.currentTarget.value)} disabled={saving} />
      </label>
      {message ? <p role="status" className="text-[12px]">{message}</p> : null}
      {prepared ? <>
        {!canSave ? <p role="status" className="text-[12px]">{COPY.checksFailed}</p> : null}
        <ul className="grid gap-2 md:grid-cols-3">
          {prepared.trials.map(sample => <LookSample key={sample.refId} sample={sample}
            title={samples.find(({ photo }) => photo.id === sample.refId)?.photo.title ?? sample.refId} />)}
        </ul>
      </> : !message ? <p role="status" className="text-[12px]">{COPY.preparing}</p> : null}
    </div>
  </Dialog>;
}
