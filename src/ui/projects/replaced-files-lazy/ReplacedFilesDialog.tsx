import { useEffect, useId, useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { RefreshCw } from 'lucide-react';

import { compareThumbnailsLookDifferent } from '@/lib/library/organization-lazy/projectImportUpgradeVisual';
import type { FolderDates } from '@/lib/library/linkedFolderDates';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { operationNotificationPolicy, shownEverywhere } from '@/lib/platform/notifications';
import { dimensionText } from '@/lib/shell/copyFormat';
import { inProjectTurn, recordedWrite } from '@/state/projectUndoStack';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS, DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { PhotoRefused } from '@/ui/projects/give-edit-lazy/giveEdit';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';
import { REPLACED_FILES_COPY as COPY } from './replacedFilesCopy';
import { readFileNow, settleReplacedFiles, type FileNow, type ReplacedFileAnswer } from './settleReplacedFiles';

type Read = { readonly now: FileNow; readonly looks: 'alike' | 'different' | 'uncompared' } | { readonly reason: string };
const GROUPS = ['different', 'uncompared', 'alike'] as const;
/** What one press may say of a whole group. That files which look different are the same product is said photo by photo. */
const GROUP_ANSWERS = { alike: ['same', 'another'], uncompared: ['same', 'another'], different: ['another'] } as const satisfies Record<typeof GROUPS[number], readonly ReplacedFileAnswer[]>;
const READ_AT_ONCE = 3;
const NOTICE_MS = 30_000;

async function readAndCompare(ref: LibraryDocumentRef, folders: Map<string, Promise<FolderDates>>): Promise<Read> {
  try {
    const now = await readFileNow(ref, folders);
    const nowId = `${ref.id}:now`;
    const looks = await compareThumbnailsLookDifferent([{ existingId: ref.id, incomingId: nowId }], [ref, { ...ref, id: nowId, thumbnail: now.thumbnail }]).catch(() => null);
    const isDifferent = looks?.get(ref.id);
    // An edited photo is known by its edit alone: that its file looks different says nothing about the product.
    const isUncompared = isDifferent === undefined || (isDifferent && ref.source.kind === 'snapshot');
    return { now, looks: isUncompared ? 'uncompared' : isDifferent ? 'different' : 'alike' };
  } catch (error) {
    return { reason: error instanceof PhotoRefused ? error.message : COPY.refused.unreadable };
  }
}

function Picture({ label, size, src }: { label: string; size: string; src: string | null }) {
  return (
    <figure className="w-36 shrink-0">
      <div className="relative aspect-[3/2] overflow-hidden rounded bg-inset">
        {src ? <img alt="" className="absolute inset-0 h-full w-full object-contain" draggable={false} src={src} /> : null}
      </div>
      <figcaption className="pt-1 text-[11px] leading-4 text-secondary">{label}<span className="numeric block">{size}</span></figcaption>
    </figure>
  );
}

function PhotoRow({ answer, onAnswer, photo, read }: { answer: ReplacedFileAnswer | undefined; onAnswer: (answer: ReplacedFileAnswer) => void; photo: LibraryDocumentRef; read: Read | undefined }) {
  const { source } = useLibraryThumbnail(photo.thumbnail);
  const now = read && 'now' in read ? read.now : null;
  const name = useId();
  return (
    <li className="flex gap-4 border-t border-hairline py-3" data-replaced-file={photo.id}>
      <Picture label={COPY.before} size={dimensionText(photo.width, photo.height)} src={source} />
      <Picture label={COPY.now} size={now ? dimensionText(now.width, now.height) : ''} src={now?.thumbnail ?? null} />
      <fieldset className="min-w-0 flex-1" disabled={!now}>
        <legend className="max-w-full truncate text-[12px] font-medium" title={photo.title}><span className="sr-only">{COPY.choiceFor(photo.title)}</span><span aria-hidden="true">{photo.title}</span></legend>
        {now ? (['same', 'another'] as const).map((choice) => (
          <label className="flex min-h-7 items-center gap-2 text-[12px]" key={choice}>
            <input checked={answer === choice} className="focus-ring accent-[var(--door)]" name={name} onChange={() => onAnswer(choice)} type="radio" />{COPY[choice]}
          </label>
        )) : <p className="py-1 text-[12px] text-secondary">{read && 'reason' in read ? read.reason : COPY.reading}</p>}
        {now && photo.source.kind === 'snapshot' ? <p className="pt-1 text-[11px] leading-4 text-secondary">{COPY.edited}</p> : null}
      </fieldset>
    </li>
  );
}

/** Asks what the files are that lie under these photos' names now. Nothing is chosen beforehand: only the person can know. */
export function ReplacedFilesDialog({ onClose, photos, project }: { onClose: () => void; photos: readonly LibraryDocumentRef[]; project: Pick<LibraryProject, 'id' | 'createdAt' | 'name'> }) {
  const actions = useCanvasActions();
  const reasonId = useId();
  const [reads, setReads] = useState<ReadonlyMap<string, Read>>(new Map());
  const [answers, setAnswers] = useState<ReadonlyMap<string, ReplacedFileAnswer>>(new Map());
  const [run, setRun] = useState<{ readonly abort: AbortController; readonly all: number; readonly done: number } | null>(null);

  useEffect(() => {
    let isOpen = true, next = 0;
    const folders = new Map<string, Promise<FolderDates>>();
    void Promise.all(Array.from({ length: READ_AT_ONCE }, async () => {
      while (isOpen && next < photos.length) {
        const photo = photos[next++]!;
        const read = await readAndCompare(photo, folders);
        if (isOpen) setReads((before) => new Map(before).set(photo.id, read));
      }
    }));
    return () => { isOpen = false; };
  }, [photos]);

  // In groups only once all are compared: a row must not move away under the pointer.
  const isCompared = reads.size === photos.length;
  const groups = useMemo(() => GROUPS.map((looks) => ({ looks, photos: photos.filter(({ id }) => {
    const read = reads.get(id);
    return looks === (read && 'now' in read ? read.looks : 'uncompared');
  }) })).filter((group) => group.photos.length > 0), [photos, reads]);
  const answer = (ids: readonly string[], choice: ReplacedFileAnswer) => setAnswers((before) => {
    const after = new Map(before);
    for (const id of ids) { const read = reads.get(id); if (read && 'now' in read) after.set(id, choice); }
    return after;
  });
  const refusal = !actions ? COPY.unavailable : answers.size === 0 ? COPY.nothingChosen : null;

  const apply = async () => {
    if (!actions || run) return;
    const abort = new AbortController();
    setRun({ abort, all: answers.size, done: 0 });
    const { showToast } = actions;
    const policy = { ...shownEverywhere(operationNotificationPolicy(null, 'success'), 'replaced-files'), ending: { kind: 'timed', delayMs: NOTICE_MS }, replaceKey: 'replaced-files' } as const;
    try {
      const { accepted, added, change, given, refused } = await settleReplacedFiles({ project, actions, signal: abort.signal,
        answers: [...answers].flatMap(([refId, choice]) => { const read = reads.get(refId); return read && 'now' in read ? [{ refId, answer: choice, now: read.now }] : []; }),
        onDone: (done) => setRun((current) => current && { ...current, done }) });
      const titles = new Map(photos.map(({ id, title }) => [id, title]));
      const details = [...given.map((id) => ({ message: `${titles.get(id) ?? ''}: ${COPY.lookAt}` })), ...refused.map(({ reason, title }) => ({ message: title ? `${title}: ${reason}` : reason }))];
      if (change) {
        await recordedWrite(project.id, () => Promise.resolve(), () => change);
        showToast(COPY.told({ accepted: accepted.length, given: given.length, added: added.length }), 'success', { label: COPY.undo, run: () => {
          void inProjectTurn(project.id, async () => { showToast(await undoProjectGridChange(change), 'info'); }).catch(() => showToast(COPY.undoFailed, 'error'));
        } }, details, policy);
      } else showToast(COPY.none, 'refused', undefined, details, policy);
    } catch {
      showToast(COPY.none, 'error');
    }
    onClose();
  };

  return (
    <Dialog
      description={COPY.description}
      footer={(
        <>
          <span className="numeric mr-auto self-center text-[11px] text-secondary" role="status">
            {run ? COPY.working(run.done, run.all) : isCompared ? '' : COPY.comparing(reads.size, photos.length)}
          </span>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={run ? () => run.abort.abort() : onClose} type="button">{run ? 'Stop' : COPY.later}</button>
          {run ? null : (
            <button aria-describedby={refusal ? reasonId : undefined} aria-disabled={refusal ? 'true' : undefined} className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, refusal && DIALOG_SUBMIT_REASON_CLASS)}
              onClick={refusal ? undefined : () => { void apply(); }} title={refusal ?? undefined} type="button">{COPY.apply(answers.size)}</button>
          )}
          {refusal ? <span className="sr-only" id={reasonId}>{refusal}</span> : null}
        </>
      )}
      icon={RefreshCw}
      onOpenChange={(open) => { if (!open) (run ? () => run.abort.abort() : onClose)(); }}
      open
      scrollHint
      subtitle={project.name}
      surfaceWidthClass={DIALOG_WIDTH_LG}
      title={COPY.title}
    >
      <fieldset className={clsx('space-y-4', run && 'opacity-dim')} disabled={run !== null}>
        {(isCompared ? groups : [{ looks: null, photos }]).map(({ looks, photos: rows }) => (
          <section key={looks ?? 'all'}>
            {looks ? (
              <div className="flex min-h-8 items-center gap-1">
                <h3 className="mr-auto text-[12px] font-medium text-secondary">{COPY[looks](rows.length)}</h3>
                {rows.length > 1 ? GROUP_ANSWERS[looks].map((choice) => (
                  <button className="btn btn-ghost focus-ring mo-press h-7 rounded px-2 text-[12px] text-secondary hover:bg-button-fill hover:text-primary" key={choice}
                    onClick={() => answer(rows.map(({ id }) => id), choice)} type="button">{choice === 'same' ? COPY.allSame : COPY.allAnother}</button>
                )) : null}
              </div>
            ) : null}
            <ul>{rows.map((photo) => <PhotoRow answer={answers.get(photo.id)} key={photo.id} onAnswer={(choice) => answer([photo.id], choice)} photo={photo} read={reads.get(photo.id)} />)}</ul>
          </section>
        ))}
      </fieldset>
    </Dialog>
  );
}
