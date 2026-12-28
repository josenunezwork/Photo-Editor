import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { clsx } from 'clsx';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { hasCell, outlineOfMask, THING_PLANE, thingCell } from '@/lib/segmentation/photoThings';
import { openProjectHub } from '@/lib/shell/projectHub';
import { closeAllPhotos, useGiveEditStore, type AllPhotosRequest } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Everywhere } from '@/ui/icons/glyphs/option';
import { ColorSwatch, Dialog, ToggleGroup } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { editPhotos, photoRefusal } from '@/ui/projects/give-edit-lazy/giveEdit';
import { GIVE_EDIT_COPY } from '@/ui/projects/give-edit-lazy/giveEditCopy';
import { PhotoChoice } from '@/ui/projects/give-edit-lazy/PhotoChoice';
import { tellPhotosEdited } from '@/ui/projects/give-edit-lazy/tellPhotosEdited';
import { isProjectShopReadyRunning, SHOP_READY_RUNNING_REFUSAL, subscribeProjectShopReady } from '@/ui/projects/shop-ready-lazy/shopReadyRunState';
import { ALL_PHOTOS_COPY as COPY, type AllPhotosWork } from './allPhotosCopy';
import { allPhotosEdit } from './allPhotosEdit';
import { searchAllPhotos, watchForRest, type AllPhotosSearch, type PhotoAnswer } from './allPhotosSearch';

const WORKS = (['recolor', 'blur', 'cut-out'] as const).map((value) => ({ value, label: COPY.work[value] }));
const FIRST_COLOR = '#2f6db5';

type FoundThing = Extract<PhotoAnswer, { size: unknown }>;
type Row = Readonly<{ photo: LibraryDocumentRef; refusal: string | null }>;

/** The found thing's outline over a small picture. A dashed one with a question mark is for the person to judge. */
function ThingOutline({ isAsked, outlinePath, size: { height, width }, thing: { bits } }: FoundThing & Pick<AllPhotosRequest['ask'], 'outlinePath'> & { isAsked: boolean }) {
  const path = useMemo(() => outlinePath(Float32Array.from({ length: THING_PLANE * THING_PLANE }, (_, cell) => (hasCell(bits, cell) ? 1 : 0)), THING_PLANE, width, height), [bits, height, outlinePath, width]);
  return (
    <>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" data-all-photos-outline={isAsked ? 'asked' : 'sure'} fill="none" strokeLinejoin="round" viewBox={`0 0 ${String(width)} ${String(height)}`}>
        <path d={path} stroke="rgb(18 18 24 / 0.85)" strokeWidth={3.5} vectorEffect="non-scaling-stroke" />
        <path d={path} stroke="#fff" strokeDasharray={isAsked ? '4 3' : undefined} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      {isAsked ? <span className="pointer-events-none absolute left-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full border border-border bg-panel-raised text-[12px] font-semibold text-primary">?</span> : null}
    </>
  );
}

/** Where in the photo a press on its small picture fell, in shares of the photo; null beside it. */
function placeOn({ clientX, clientY, currentTarget }: MouseEvent<HTMLElement>, { height, width }: { height: number; width: number }): { x: number; y: number } | null {
  const box = currentTarget.getBoundingClientRect(), scale = Math.min(box.width / width, box.height / height);
  const x = (clientX - box.left - (box.width - width * scale) / 2) / (width * scale), y = (clientY - box.top - (box.height - height * scale) / 2) / (height * scale);
  return x >= 0 && x < 1 && y >= 0 && y < 1 ? { x, y } : null;
}

const withEntry = <T,>(map: ReadonlyMap<string, T>, id: string, value: T | null): ReadonlyMap<string, T> => {
  const next = new Map(map);
  if (value === null) next.delete(id); else next.set(id, value);
  return next;
};

function AllPhotosBody({ onClose, open, project, request }: { onClose: () => void; open: boolean; project: LibraryProject; request: AllPhotosRequest }) {
  const { ask, frame, mark, photoId } = request;
  const formId = useId(), reasonId = useId();
  const actions = useCanvasActions();
  // The marked photo first. The list is the one the dialog opened with: nothing behind it can add or edit a photo.
  const [rows] = useState<readonly Row[]>(() => [...project.documents].sort((a, b) => Number(b.id === photoId) - Number(a.id === photoId)).map((photo) => ({ photo, refusal: photoRefusal(project, photo) })));
  const [answers, setAnswers] = useState<ReadonlyMap<string, PhotoAnswer>>(() => new Map([[photoId, { size: mark, thing: { bits: outlineOfMask(mark.mask, mark.width, mark.height), isSure: true }, was: '' }]]));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(rows.filter(({ photo, refusal }) => photo.id === photoId && !refusal).map(({ photo }) => photo.id)));
  /** What a click on a photo's picture came to, until the next one. */
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(new Map());
  const [work, setWork] = useState<AllPhotosWork>('recolor');
  const [color, setColor] = useState(FIRST_COLOR);
  const [isLooking, setIsLooking] = useState(true);
  const [run, setRun] = useState<{ readonly abort: AbortController; readonly all: number; readonly done: number; readonly isStopping: boolean; readonly refused: number } | null>(null);
  const search = useRef<AllPhotosSearch | null>(null), looking = useRef<AbortController | null>(null);

  const tick = (id: string, on: boolean) => setTicked((current) => {
    const next = new Set(current);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  const wanted = useMemo(() => rows.filter(({ photo, refusal }) => photo.id !== photoId && !refusal), [photoId, rows]);
  // Only while the window is open. Closed, it stays mounted, and must open no more photos and ask for no more files.
  useEffect(() => {
    if (!open) return undefined;
    const own = searchAllPhotos({ frame, mark }), hands = watchForRest(), stop = new AbortController();
    let isGone = false;
    search.current = own;
    looking.current = stop;
    void (async () => {
      for (const { photo } of wanted) {
        await hands.rest(stop.signal);
        if (stop.signal.aborted) break;
        const answer = await own.look(photo).catch((error: unknown): PhotoAnswer => ({ thing: null, note: error instanceof Error && error.message === COPY.noFinder ? COPY.noFinder : COPY.unopened }));
        if (isGone) return;
        // Somebody may have pointed it out while this was looked for.
        setAnswers((current) => (current.get(photo.id)?.thing ? current : withEntry(current, photo.id, answer)));
        if (answer.thing?.isSure && photo.flag !== 'reject') tick(photo.id, true);
      }
      if (!isGone) setIsLooking(false);
    })();
    return () => {
      isGone = true;
      stop.abort();
      hands.stop();
      own.dispose();
    };
  }, [frame, mark, open, wanted]);

  const found = rows.filter(({ photo }) => answers.get(photo.id)?.thing), rest = rows.filter(({ photo }) => !answers.get(photo.id)?.thing);
  const willing = found.filter(({ refusal }) => !refusal), chosen = willing.filter(({ photo }) => ticked.has(photo.id));
  const lookedAt = wanted.filter(({ photo }) => answers.has(photo.id)).length;
  const refusal = useSyncExternalStore(subscribeProjectShopReady, () => isProjectShopReadyRunning(project.id)) ? SHOP_READY_RUNNING_REFUSAL : !actions ? GIVE_EDIT_COPY.unavailable : chosen.length === 0 ? GIVE_EDIT_COPY.noPhotos : null;

  const press = (photo: LibraryDocumentRef) => (event: MouseEvent<HTMLElement>) => {
    const answer = answers.get(photo.id), at = placeOn(event, answer?.thing ? answer.size : photo);
    if (run || !at || notes.get(photo.id) === COPY.looking) return;
    if (answer?.thing && (photo.id === photoId || hasCell(answer.thing.bits, thingCell(at.x, at.y)))) { tick(photo.id, !ticked.has(photo.id)); return; }
    setNotes((current) => withEntry(current, photo.id, COPY.looking));
    void search.current?.look(photo, at).catch((): PhotoAnswer => ({ thing: null, note: COPY.unopened })).then((pointed) => {
      setNotes((current) => withEntry(current, photo.id, pointed.thing ? null : pointed.note ?? COPY.nothingThere));
      if (!pointed.thing) return;
      setAnswers((current) => withEntry(current, photo.id, pointed));
      tick(photo.id, true);
    });
  };

  const stop = () => {
    run?.abort.abort();
    setRun((current) => current && { ...current, isStopping: true });
  };
  const start = async () => {
    if (refusal || !actions || run || isProjectShopReadyRunning(project.id)) return;
    const abort = new AbortController();
    const things = new Map(chosen.map(({ photo: { id } }) => {
      const { thing, was } = answers.get(id) as FoundThing;
      return [id, id === photoId ? mark.mask : { bits: thing.bits, was }] as const;
    }));
    looking.current?.abort();
    search.current?.dispose();
    setRun({ abort, all: chosen.length, done: 0, isStopping: false, refused: 0 });
    // As with Give This Edit: on the project page the cards change one by one, and a photo open in a tab stays out of sight.
    const target = { section: 'projects', projectId: project.id } as const;
    await (actions.leaveEditorForProjectHub?.(target) ?? openProjectHub(target));
    try {
      // One after another: the outline is read up close for each, on the same graphics card the page draws with.
      const result = await editPhotos({ project, photoIds: [...things.keys()], edit: allPhotosEdit(work, { ask, color }, things, abort.signal), actions, signal: abort.signal, atOnce: 1,
        onDone: (done, refused) => setRun((current) => current && { ...current, done, refused }) });
      tellPhotosEdited(project, result, { step: COPY.work[work], done: COPY.done[work], none: COPY.none }, actions);
    } catch {
      actions.showToast(COPY.failed, 'error');
    } finally {
      onClose();
    }
  };

  /** Until the person has said that it is the same. */
  const isAsked = (id: string): boolean => !ticked.has(id) && answers.get(id)?.thing?.isSure === false;
  const describe = ({ flag, id }: LibraryDocumentRef): string | undefined => {
    const note = notes.get(id), answer = answers.get(id);
    if (note) return note;
    if (id === photoId) return COPY.marked;
    if (!answer) return undefined;
    return answer.thing ? (isAsked(id) ? COPY.isThisIt : flag === 'reject' ? GIVE_EDIT_COPY.rejected : undefined) : answer.note;
  };
  const list = (label: string, some: readonly Row[]) => (
    <ul aria-label={label} className="mt-1 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
      {some.map(({ photo, refusal: why }) => {
        const answer = answers.get(photo.id), refused = why ?? (answer?.thing ? null : describe(photo) ?? (answer ? COPY.notHere : COPY.notYet));
        return (
          <PhotoChoice description={describe(photo)} isDim={false} isRefusalTold={!isLooking && refused === COPY.notHere} isTicked={ticked.has(photo.id)} key={photo.id} onPicture={why ? undefined : press(photo)}
            onToggle={() => { if (!run) tick(photo.id, !ticked.has(photo.id)); }} photo={photo} projectId={project.id} refusal={refused}>
            {answer?.thing ? <ThingOutline {...answer} isAsked={isAsked(photo.id)} outlinePath={ask.outlinePath} /> : null}
          </PhotoChoice>
        );
      })}
    </ul>
  );
  const isAllTicked = chosen.length === willing.length;
  return (
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={(
        <>
          <span aria-live="polite" className="mr-auto flex min-w-0 flex-1 items-center gap-3 self-center text-[12px] text-secondary">
            {run ? <PhotoArches className="max-w-60" done={run.done} failed={run.refused} total={run.all} /> : isLooking ? <PhotoArches className="max-w-60" done={lookedAt} total={wanted.length} /> : null}
            {run ? GIVE_EDIT_COPY.running(run.done, run.all) : isLooking ? COPY.lookedAt(lookedAt, wanted.length) : GIVE_EDIT_COPY.keeps}
            {run || !isLooking ? null : <button className="btn btn-ghost focus-ring mo-press h-7 rounded px-2 hover:bg-button-fill hover:text-primary" onClick={() => { looking.current?.abort(); setIsLooking(false); }} type="button">{GIVE_EDIT_COPY.stop}</button>}
          </span>
          {run ? <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={run.isStopping} onClick={stop} type="button">{run.isStopping ? GIVE_EDIT_COPY.stopping : GIVE_EDIT_COPY.stop}</button> : (
            <>
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">Cancel</button>
              <button aria-describedby={refusal ? reasonId : undefined} aria-disabled={refusal ? 'true' : undefined} className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, refusal && DIALOG_SUBMIT_REASON_CLASS)} form={formId}
                onClick={refusal ? (event) => event.preventDefault() : undefined} title={refusal ?? undefined} type="submit">{COPY.start(work, chosen.length)}</button>
              {refusal ? <span className="sr-only" id={reasonId}>{refusal}</span> : null}
            </>
          )}
        </>
      )}
      icon={Everywhere}
      onOpenChange={(next) => { if (!next) (run ? stop : onClose)(); }}
      open={open}
      scrollHint
      subtitle={COPY.from(rows[0]!.photo.title, project.name)}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={COPY.title}
    >
      <form id={formId} onSubmit={(event) => { event.preventDefault(); void start(); }}>
        <fieldset className="space-y-4" disabled={run !== null}>
          <div className="flex min-h-8 items-center gap-4">
            <ToggleGroup items={WORKS} label={COPY.what} onValueChange={(value) => setWork(value as AllPhotosWork)} value={work} />
            {work === 'recolor' ? <ColorSwatch label={COPY.color} onChange={setColor} value={color} /> : null}
          </div>
          <section>
            <div className="flex min-h-8 items-center gap-3 border-t border-hairline pt-2 text-[12px] text-secondary">
              <span>{COPY.same}</span>
              <span className="mr-auto text-[11px]">{found.length > 1 ? COPY.correct : null}</span>
              {willing.length > 1 ? (
                <button className="btn btn-ghost focus-ring mo-press h-7 rounded px-2 hover:bg-button-fill hover:text-primary" onClick={() => setTicked(new Set(isAllTicked ? [] : willing.map(({ photo }) => photo.id)))} type="button">
                  {isAllTicked ? GIVE_EDIT_COPY.selectNone : GIVE_EDIT_COPY.selectAll}
                </button>
              ) : null}
            </div>
            {list(COPY.same, found)}
          </section>
          {rest.length > 0 ? (
            <section>
              <div className="flex min-h-8 items-center gap-3 border-t border-hairline pt-2 text-[12px] text-secondary">
                <span>{isLooking ? COPY.others : COPY.notFound}</span>
                <span className="text-[11px]">{isLooking ? null : COPY.pointItOut}</span>
              </div>
              {list(COPY.notFound, rest)}
            </section>
          ) : null}
        </fieldset>
      </form>
    </Dialog>
  );
}

/** Finds what is marked in one photo in the other photos of its project, and does one thing to it in all that are ticked. */
export function AllPhotosDialog() {
  const request = useGiveEditStore((state) => state.allPhotos);
  const [visit, setVisit] = useState<{ key: number; project: LibraryProject | null; request: AllPhotosRequest | null }>({ key: 0, project: null, request: null });
  // Kept through the closing animation, and a new body for every visit.
  if (request && visit.request !== request) {
    setVisit({ key: visit.key + 1, project: useLibraryStore.getState().projects.find(({ id }) => id === request.projectId) ?? null, request });
  }
  if (!visit.request || !visit.project) return null;
  return <AllPhotosBody key={visit.key} onClose={closeAllPhotos} open={request !== null} project={visit.project} request={visit.request} />;
}
