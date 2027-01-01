import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { clsx } from 'clsx';

import { fittedLeftOutText } from '@/lib/effect/fittedSteps';
import { ADJUSTMENT_PARTS, adjustmentPartOf, type AdjustmentPart } from '@/lib/effect/copiedAdjustments';
import type { LibraryProject } from '@/lib/library/types';
import { shortenName } from '@/lib/shell/copyFormat';
import { openProjectHub } from '@/lib/shell/projectHub';
import type { CopiedAdjustment, PutOnPhoto } from '@/state/adjustmentClipboardStore';
import { closeGiveEdit, useGiveEditStore, type GiveEditRequest } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ADJUSTMENT_PART_LABEL, boundReasonText } from '@/ui/dialogs/pasteAdjustmentsCopy';
import { Adjustment } from '@/ui/icons/glyphs/correct';
import { Checkbox, Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS, DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { isProjectShopReadyRunning, SHOP_READY_RUNNING_REFUSAL, subscribeProjectShopReady } from '@/ui/projects/shop-ready-lazy/shopReadyRunState';
import { NAMES_SHOWN, photosByReason } from '@/ui/projects/photosByReason';
import { giveEditToPhotos, photoRefusal, effectsOfPutOn } from './giveEdit';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';
import { forgetGivenEdit, rememberGivenEdit } from './givenEdits';
import { PhotoChoice } from './PhotoChoice';
import { tellPhotosEdited } from './tellPhotosEdited';

const NOT_LOOKED_AT = ['unread', 'linked-price', 'linked'] as const;
const PUT_ON_KINDS = ['goes', 'covered', 'partly'] as const;
const WARNINGS_SHOWN = 2;

function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

function GiveEditBody({ onClose, open, project, request }: { onClose: () => void; open: boolean; project: LibraryProject; request: GiveEditRequest }) {
  const { copied, fromPhotoId, photoIds } = request;
  const formId = useId();
  const reasonId = useId();
  const submitRef = useRef<HTMLButtonElement>(null);
  const actions = useCanvasActions();
  // The list is the one the dialog opened with: nothing behind it can add or edit a photo.
  const [rows] = useState(() => project.documents.filter(({ id }) => id !== fromPhotoId).map((photo) => ({ photo, refusal: photoRefusal(project, photo) })));
  const willing = rows.filter(({ refusal }) => !refusal).map(({ photo }) => photo.id);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(rows.filter(({ photo, refusal }) => !refusal
    && (photoIds ? photoIds.includes(photo.id) : photo.flag !== 'reject')).map(({ photo }) => photo.id)));
  const [left, setLeft] = useState<ReadonlySet<AdjustmentPart>>(new Set());
  const [added, setAdded] = useState<ReadonlySet<CopiedAdjustment>>(new Set());
  const [leftOn, setLeftOn] = useState<ReadonlySet<PutOnPhoto>>(new Set());
  const [run, setRun] = useState<{ readonly abort: AbortController; readonly all: number; readonly done: number; readonly isStopping: boolean; readonly refused: number } | null>(null);

  const parts = ADJUSTMENT_PARTS.flatMap((part) => {
    const labels = copied.items.filter(({ bound, node }) => bound === null && adjustmentPartOf(node.type) === part).map(({ label }) => label);
    return labels.length > 0 ? [{ labels: [...new Set(labels)].join(', '), part }] : [];
  });
  const items = copied.items.filter((item) => (item.bound === null ? !left.has(adjustmentPartOf(item.node.type)) : added.has(item)));
  const putOn = (copied.putOn ?? []).filter((thing) => !leftOn.has(thing));
  /** By photo, what goes or gets covered if the edit is given; null until the photos were looked at. */
  const [effects, setEffects] = useState<Awaited<ReturnType<typeof effectsOfPutOn>> | null>(copied.putOn?.length ? null : new Map());
  useEffect(() => {
    let isLatest = true;
    const wanted = (copied.putOn ?? []).filter((thing) => !leftOn.has(thing));
    void effectsOfPutOn(rows.filter(({ refusal }) => !refusal).map(({ photo }) => photo), wanted).then((found) => { if (isLatest) setEffects(found); });
    return () => { isLatest = false; };
  }, [copied.putOn, leftOn, rows]);
  const [isAllShown, setAllShown] = useState(false);
  const chosen = rows.filter(({ photo }) => ticked.has(photo.id)).map(({ photo }) => photo);
  // What nobody could look at comes first: the other lines must not read as if they were all.
  const warned = [...NOT_LOOKED_AT.flatMap((why) => chosen.filter(({ id }) => effects?.get(id) === why).map(({ title }) => ({ title, reason: COPY.notLookedAt[why] }))),
    ...PUT_ON_KINDS.flatMap((kind) => chosen.flatMap(({ id, title }) => {
      const effect = effects?.get(id);
      return effect && typeof effect === 'object' ? effect[kind].map((name) => ({ title, reason: COPY.putOnWill[kind](name) })) : [];
    }))];
  const reasons = [...new Set(warned.map(({ reason }) => reason))];
  const isMoreToShow = reasons.length > WARNINGS_SHOWN || reasons.some((reason) => warned.filter((one) => one.reason === reason).length > NAMES_SHOWN);
  const warnings = isAllShown && isMoreToShow ? reasons.map((reason) => `${warned.filter((one) => one.reason === reason).map(({ title }) => title).join(', ')}: ${reason}`)
    : photosByReason(warned).slice(0, WARNINGS_SHOWN);
  const shopReadyRunning = useSyncExternalStore(
    subscribeProjectShopReady,
    useCallback(() => isProjectShopReadyRunning(project.id), [project.id]),
  );
  const isAllTicked = willing.length > 0 && willing.every((id) => ticked.has(id));
  const refusal = shopReadyRunning ? SHOP_READY_RUNNING_REFUSAL : !actions ? COPY.unavailable : items.length + putOn.length === 0 ? COPY.nothingChosen : ticked.size === 0 ? COPY.noPhotos : effects === null ? COPY.looking : null;

  const stop = () => {
    run?.abort.abort();
    setRun((current) => current && { ...current, isStopping: true });
  };
  const give = async () => {
    if (refusal || !actions || run || isProjectShopReadyRunning(project.id)) return;
    const abort = new AbortController();
    const at = Date.now();
    setRun({ abort, all: chosen.length, done: 0, isStopping: false, refused: 0 });
    // On the project page the cards change one by one, and the photos passing through the editor stay out of sight.
    const target = { section: 'projects', projectId: project.id } as const;
    await (actions.leaveEditorForProjectHub?.(target) ?? openProjectHub(target));
    try {
      const result = await giveEditToPhotos({ project, photoIds: chosen.map(({ id }) => id), items, putOn, actions, signal: abort.signal,
        onDone: (done, refused) => setRun((current) => current && { ...current, done, refused }) });
      if (result.given.length > 0) rememberGivenEdit({ projectId: project.id, createdAt: project.createdAt, at, fromPhotoId, photoName: copied.photoName, items, putOn, toldUpTo: at });
      // Taken back, the edit is not the project's any more, and a later photo is not offered it.
      tellPhotosEdited(project, result, { step: COPY.step, done: COPY.given, none: COPY.givenNone }, actions, () => forgetGivenEdit(project.id));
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
            {copied.putOn?.map((thing) => (
              <Checkbox checked={!leftOn.has(thing)} description={COPY.putOn[thing.kind]} key={thing.layers[0]!.id} label={shortenName(thing.label, 32)}
                onChange={() => setLeftOn((current) => toggled(current, thing))} />
            ))}
            {copied.putOn?.length ? <p className="col-span-2 pt-1 text-[11px] leading-4 text-secondary">{COPY.putOnPlace}</p> : null}
            <div aria-live="polite" className="col-span-2 text-[11px] leading-4 text-primary">{warnings.map((line) => <p className="pt-1 [overflow-wrap:anywhere]" key={line}>{line}.</p>)}</div>
            {isMoreToShow ? (
              <button aria-expanded={isAllShown} className="btn btn-ghost focus-ring mo-press col-span-2 -ml-2 h-7 justify-self-start rounded px-2 text-[12px] text-secondary hover:bg-button-fill hover:text-primary"
                onClick={() => setAllShown(!isAllShown)} type="button">{isAllShown ? COPY.showFewer : COPY.showAll(warned.length)}</button>
            ) : null}
            {copied.staysOnPhoto?.length ? <p className="col-span-2 pt-1 text-[11px] leading-4 text-secondary">{COPY.staysHere(copied.staysOnPhoto)}.</p> : null}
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
                <PhotoChoice description={photo.flag === 'reject' ? COPY.rejected : undefined} isTicked={ticked.has(photo.id)} key={photo.id} onToggle={() => { if (!run) setTicked((current) => toggled(current, photo.id)); }} photo={photo} projectId={project.id} refusal={why} />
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
