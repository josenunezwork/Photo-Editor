import { useId, useRef, useState } from 'react';
import { clsx } from 'clsx';

import { fittedLeftOutText } from '@/lib/effect/fittedSteps';
import { ADJUSTMENT_PARTS, adjustmentPartOf, type AdjustmentPart } from '@/lib/effect/copiedAdjustments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { operationNotificationPolicy, shownEverywhere } from '@/lib/platform/notifications';
import { openProjectHub } from '@/lib/shell/projectHub';
import type { CopiedAdjustment } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { closeGiveEdit, useGiveEditStore, type GiveEditRequest } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { inProjectTurn, projectChangeUndone, recordedWrite } from '@/state/projectUndoStack';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { isLayeredFormat } from '@/ui/canvas/canvasFileRouting';
import { ADJUSTMENT_PART_LABEL, boundReasonText } from '@/ui/dialogs/pasteAdjustmentsCopy';
import { Adjustment } from '@/ui/icons/glyphs/correct';
import { Checkbox, Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS, DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { projectEditorSession, projectSessionHasUnsavedEdit } from '@/ui/projects/projectEditorSession';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { useLibraryThumbnail, useSteadyPicture } from '@/ui/projects/useLibraryThumbnailSource';
import { giveEditChange, giveEditToPhotos, type GiveEditResult } from './giveEdit';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';
import { forgetGivenEdit, rememberGivenEdit, type GivenEdit } from './givenEdits';

const UNDO_MS = 30_000;
const NOTICE_KEY = 'give-edit';

function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

/** Linked to a file with layers, as far as its record tells. The run looks into the file itself. */
const linksToLayers = ({ layerCount, source }: LibraryDocumentRef): boolean => (source.kind === 'handle' || source.kind === 'folder')
  && (layerCount > 1 || isLayeredFormat({ name: source.kind === 'handle' ? source.handle.name : source.path, type: '' }));

/** Why a photo cannot get the edit now, or null. */
function refusalOf(project: LibraryProject, ref: LibraryDocumentRef): string | null {
  if (ref.source.kind === 'placeholder') return COPY.placeholder;
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const open = projectEditorSession(project.id, ref.id, tabs, activeTabId, useEditorStore.getState().document);
  if (!open && linksToLayers(ref)) return COPY.layered;
  return projectSessionHasUnsavedEdit(ref, open) ? COPY.unsaved : null;
}

/** One notice for the whole run, and one step in the project's Undo. */
function tellGiven(project: Pick<LibraryProject, 'id' | 'createdAt'>, { given, notes, refused, steps }: GiveEditResult, edit: GivenEdit, actions: CanvasActions): void {
  const { showToast } = actions;
  const details = [...refused.map(({ reason, title }) => (title ? `${title}: ${reason}` : reason)), ...notes].map((message) => ({ message }));
  const policy = { ...shownEverywhere(operationNotificationPolicy(null, 'success'), NOTICE_KEY), ending: { kind: 'timed', delayMs: UNDO_MS }, replaceKey: NOTICE_KEY } as const;
  if (given.length === 0) {
    if (refused.length > 0) showToast(COPY.givenNone, 'refused', undefined, details, policy);
    return;
  }
  rememberGivenEdit(edit);
  const step = giveEditChange(project, given, steps, actions);
  // Taken back, the edit is not the project's any more, and a later photo is not offered it.
  const change = { ...step, kept: { ...step.kept!, undo: async () => {
    const outcome = await step.kept!.undo();
    if (outcome.restored > 0) forgetGivenEdit(project.id);
    return outcome;
  } } };
  // Recorded after the run: a project's turn is too short to hold it.
  void recordedWrite(project.id, () => Promise.resolve(), () => change);
  showToast(COPY.given(given.length, refused.length), 'success', { label: COPY.undo, run: () => {
    void inProjectTurn(project.id, async () => {
      showToast(projectChangeUndone(change) ? COPY.alreadyUndone : await undoProjectGridChange(change), 'info');
    }).catch(() => showToast(COPY.undoFailed, 'error'));
  } }, details, policy);
}

/** The picture is the project's own, so a photo that got the edit shows it while the others still wait. */
function PhotoChoice({ isTicked, onToggle, photo, projectId, refusal }: { projectId: string; isTicked: boolean; onToggle: () => void; photo: LibraryDocumentRef; refusal: string | null }) {
  const picture = useLibraryStore(({ projects }) => projects.find(({ id }) => id === projectId)?.documents.find(({ id }) => id === photo.id)?.thumbnail ?? photo.thumbnail);
  const stored = useLibraryThumbnail(picture);
  const source = useSteadyPicture(photo.id, stored.source, stored.pending);
  return (
    <li className="min-w-0" data-give-edit-photo={photo.id}>
      {/* A larger target for the tick box under it, which is what a keyboard or screen reader uses. */}
      <div aria-hidden="true" className={clsx('relative aspect-[3/2] overflow-hidden rounded bg-inset', !isTicked && 'opacity-dim', !refusal && 'cursor-pointer')} onClick={refusal ? undefined : onToggle}>
        {source ? <img alt="" className="absolute inset-0 h-full w-full object-contain" draggable={false} src={source} /> : null}
      </div>
      <Checkbox checked={isTicked} className="min-w-0" description={refusal ?? (photo.flag === 'reject' ? COPY.rejected : undefined)} disabled={refusal !== null}
        disabledReason={refusal ?? undefined} label={<span className="block truncate" title={photo.title}>{photo.title}</span>} onChange={onToggle} />
    </li>
  );
}

function GiveEditBody({ onClose, open, project, request }: { onClose: () => void; open: boolean; project: LibraryProject; request: GiveEditRequest }) {
  const { copied, fromPhotoId, photoIds } = request;
  const formId = useId();
  const reasonId = useId();
  const submitRef = useRef<HTMLButtonElement>(null);
  const actions = useCanvasActions();
  // The list is the one the dialog opened with: nothing behind it can add or edit a photo.
  const [rows] = useState(() => project.documents.filter(({ id }) => id !== fromPhotoId).map((photo) => ({ photo, refusal: refusalOf(project, photo) })));
  const willing = rows.filter(({ refusal }) => !refusal).map(({ photo }) => photo.id);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(rows.filter(({ photo, refusal }) => !refusal
    && (photoIds ? photoIds.includes(photo.id) : photo.flag !== 'reject')).map(({ photo }) => photo.id)));
  const [left, setLeft] = useState<ReadonlySet<AdjustmentPart>>(new Set());
  const [added, setAdded] = useState<ReadonlySet<CopiedAdjustment>>(new Set());
  const [run, setRun] = useState<{ readonly abort: AbortController; readonly all: number; readonly done: number; readonly isStopping: boolean; readonly refused: number } | null>(null);

  const parts = ADJUSTMENT_PARTS.flatMap((part) => {
    const labels = copied.items.filter(({ bound, node }) => bound === null && adjustmentPartOf(node.type) === part).map(({ label }) => label);
    return labels.length > 0 ? [{ labels: [...new Set(labels)].join(', '), part }] : [];
  });
  const items = copied.items.filter((item) => (item.bound === null ? !left.has(adjustmentPartOf(item.node.type)) : added.has(item)));
  const isAllTicked = willing.length > 0 && willing.every((id) => ticked.has(id));
  const refusal = !actions ? COPY.unavailable : items.length === 0 ? COPY.nothingChosen : ticked.size === 0 ? COPY.noPhotos : null;

  const stop = () => {
    run?.abort.abort();
    setRun((current) => current && { ...current, isStopping: true });
  };
  const give = async () => {
    if (refusal || !actions || run) return;
    const abort = new AbortController();
    const at = Date.now();
    const chosen = rows.filter(({ photo }) => ticked.has(photo.id)).map(({ photo }) => photo.id);
    setRun({ abort, all: chosen.length, done: 0, isStopping: false, refused: 0 });
    // On the project page the cards change one by one, and the photos passing through the editor stay out of sight.
    const target = { section: 'projects', projectId: project.id } as const;
    await (actions.leaveEditorForProjectHub?.(target) ?? openProjectHub(target));
    try {
      const result = await giveEditToPhotos({ project, photoIds: chosen, items, actions, signal: abort.signal,
        onDone: (done, refused) => setRun((current) => current && { ...current, done, refused }) });
      tellGiven(project, result, { projectId: project.id, createdAt: project.createdAt, at, fromPhotoId, photoName: copied.photoName, items, toldUpTo: at }, actions);
    } catch {
      actions.showToast(COPY.failed, 'error');
    } finally {
      onClose();
    }
  };

  return (
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={run ? (
        <>
          <span aria-live="polite" className="mr-auto flex min-w-0 flex-1 items-center gap-3 self-center text-[12px] text-secondary">
            <PhotoArches className="max-w-60" done={run.done} failed={run.refused} total={run.all} />
            {COPY.running(run.done, run.all)}
          </span>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={run.isStopping} onClick={stop} type="button">{run.isStopping ? COPY.stopping : COPY.stop}</button>
        </>
      ) : (
        <>
          <span className="mr-auto self-center text-[11px] leading-4 text-secondary">{COPY.keeps}</span>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">Cancel</button>
          <button aria-describedby={refusal ? reasonId : undefined} aria-disabled={refusal ? 'true' : undefined}
            className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, refusal && DIALOG_SUBMIT_REASON_CLASS)} form={formId}
            onClick={refusal ? (event) => event.preventDefault() : undefined} ref={submitRef} title={refusal ?? undefined} type="submit">
            {COPY.give(ticked.size)}
          </button>
          {refusal ? <span className="sr-only" id={reasonId}>{refusal}</span> : null}
        </>
      )}
      icon={Adjustment}
      initialFocusRef={submitRef}
      onOpenChange={(next) => { if (!next) (run ? stop : onClose)(); }}
      open={open}
      scrollHint
      subtitle={COPY.from(copied.photoName, project.name)}
      surfaceWidthClass={DIALOG_WIDTH_LG}
      title={COPY.title}
    >
      <form id={formId} onSubmit={(event) => { event.preventDefault(); void give(); }}>
        <fieldset className="space-y-4" disabled={run !== null}>
          <fieldset className="grid grid-cols-2 gap-x-4">
            <legend className="pb-1 text-[12px] text-secondary">{COPY.parts}</legend>
            {parts.map(({ labels, part }) => (
              <Checkbox checked={!left.has(part)} description={labels} key={part} label={ADJUSTMENT_PART_LABEL[part]} onChange={() => setLeft((current) => toggled(current, part))} />
            ))}
            {copied.items.map((item) => (item.bound === null ? null : (
              <Checkbox checked={added.has(item)} description={boundReasonText(item.bound, copied.photoName)} key={item.node.id} label={item.label}
                onChange={() => setAdded((current) => toggled(current, item))} />
            )))}
            {copied.leftBehind ? <p className="col-span-2 pt-1 text-[11px] leading-4 text-secondary">{fittedLeftOutText(copied.leftBehind)}.</p> : null}
          </fieldset>
          <fieldset>
            <legend className="sr-only">{COPY.photos}</legend>
            <div className="flex min-h-8 items-center justify-between border-t border-hairline pt-2">
              <span aria-hidden="true" className="text-[12px] text-secondary">{COPY.photos}</span>
              {willing.length > 1 ? (
                <button className="btn btn-ghost focus-ring mo-press h-7 rounded px-2 text-[12px] text-secondary hover:bg-button-fill hover:text-primary"
                  onClick={() => setTicked(new Set(isAllTicked ? [] : willing))} type="button">{isAllTicked ? COPY.selectNone : COPY.selectAll}</button>
              ) : null}
            </div>
            <ul className="mt-1 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
              {rows.map(({ photo, refusal: why }) => (
                <PhotoChoice isTicked={ticked.has(photo.id)} key={photo.id} onToggle={() => { if (!run) setTicked((current) => toggled(current, photo.id)); }} photo={photo} projectId={project.id} refusal={why} />
              ))}
            </ul>
          </fieldset>
        </fieldset>
      </form>
    </Dialog>
  );
}

/** Gives one photo's adjustments to other photos of its project, none of which has to be opened. */
export function GiveEditDialog() {
  const request = useGiveEditStore((state) => state.request);
  const [visit, setVisit] = useState<{ key: number; project: LibraryProject | null; request: GiveEditRequest | null }>({ key: 0, project: null, request: null });
  // Kept through the closing animation, and a new body for every visit.
  if (request && visit.request !== request) {
    setVisit({ key: visit.key + 1, project: useLibraryStore.getState().projects.find(({ id }) => id === request.projectId) ?? null, request });
  }
  if (!visit.request || !visit.project) return null;
  return <GiveEditBody key={visit.key} onClose={closeGiveEdit} open={request !== null} project={visit.project} request={visit.request} />;
}
