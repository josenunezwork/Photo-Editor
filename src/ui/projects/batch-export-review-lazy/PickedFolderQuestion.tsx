import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FolderOpen } from 'lucide-react';

import type { ExportWrittenNames } from '@/lib/library/exportRecord/exportChanged';
import type { FolderRun } from '@/lib/library/exportRecord/exportFolderStand';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { Checkbox, Dialog } from '@/ui/primitives';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';

const COPY = BATCH_EXPORT_REVIEW_COPY.pickedFolder;

export interface PickedFolderInput {
  readonly projectId: string;
  /** The photos about to be exported. */
  readonly chosen: readonly LibraryDocumentRef[];
  /** Every photo the project could export; null when the photos are not up for discussion, only their names. */
  readonly all: readonly LibraryDocumentRef[] | null;
  readonly runs: readonly FolderRun[];
}
export interface PickedFolderAnswer {
  readonly documents: readonly LibraryDocumentRef[];
  /** File names this project has in the picked folder. */
  readonly names: ExportWrittenNames;
}
interface Question {
  readonly title: string;
  readonly lines: readonly string[];
  readonly chosen: number;
  /** What the folder needs; nothing when it is up to date. */
  readonly needed: { readonly label: string } | null;
  /** Photos that never went here, which the person may have left out on purpose. Ticked, everything the folder lacks goes: `total`. */
  readonly missing: { readonly count: number; readonly total: number } | null;
  /** What the person chose is the first answer: the folder is not known, or needs just that. */
  readonly chosenFirst?: true;
}
type Answer = 'cancel' | 'chosen' | 'needed' | 'complete';

/**
 * "Changed" counts from the last export, whichever folder it went to. Once the folder is picked this compares with what
 * lies there, and asks when that folder needs other photos than the chosen ones. Null when the person cancelled.
 */
export function usePickedFolderQuestion(): {
  readonly ask: (directory: FileSystemDirectoryHandle, input: PickedFolderInput) => Promise<PickedFolderAnswer | null>;
  readonly question: ReactNode;
} {
  const [open, setOpen] = useState<{ readonly question: Question; readonly answer: (answer: Answer) => void } | null>(null);
  const waiting = useRef<((answer: Answer) => void) | null>(null);
  useEffect(() => () => waiting.current?.('cancel'), []);
  const put = async (question: Question): Promise<Answer> => {
    const answer = await new Promise<Answer>(resolve => {
      waiting.current = resolve;
      setOpen({ question, answer: resolve });
    });
    waiting.current = null;
    setOpen(null);
    return answer;
  };
  return {
    async ask(directory, { projectId, chosen, all, runs }) {
      const project = useLibraryStore.getState().projects.find(entry => entry.id === projectId);
      const picked = project ? await import('@/ui/projects/export-record/exportFolderReading')
        .then(({ readPickedFolder }) => readPickedFolder(project, directory, all ?? project.documents, chosen, runs))
        .catch(() => null) : null;
      const names: ExportWrittenNames = picked?.names ?? new Map();
      if (!all) return { documents: chosen, names };
      const stand = picked?.stand;
      if (!stand || stand.lastAt === null) {
        if (chosen.length === all.length) return { documents: chosen, names };
        const answer = await put({
          title: COPY.unknownTitle(directory.name), lines: [COPY.unknownMeaning, COPY.chosen(chosen.length)],
          chosen: chosen.length, needed: { label: COPY.exportAll(all.length) }, missing: null, chosenFirst: true,
        });
        return answer === 'cancel' ? null : { documents: answer === 'needed' ? all : chosen, names };
      }
      const needed = all.filter(({ id }) => stand.changed.has(id) || stand.unsure.has(id) || stand.added.has(id));
      const chosenIds = new Set(chosen.map(ref => ref.id));
      const missing = all.filter(({ id }) => stand.missing.has(id));
      const isMissingMore = missing.some(({ id }) => !chosenIds.has(id));
      const isChosenNeeded = needed.length === chosen.length && needed.every(ref => chosenIds.has(ref.id));
      if (!isMissingMore && isChosenNeeded) return { documents: chosen, names };
      const neverThere = chosen.filter(({ id }) => !stand.here.has(id) && !stand.added.has(id)).length;
      const count = (ids: ReadonlySet<string>) => needed.filter(ref => ids.has(ref.id)).length;
      const answer = await put({
        title: needed.length > 0 && !isChosenNeeded ? COPY.neededTitle(directory.name, needed.length) : missing.length > 0 ? COPY.partTitle(directory.name) : COPY.currentTitle(directory.name),
        lines: [
          COPY.meaning(formatRecentRelativeTime(stand.lastAt), count(stand.changed), count(stand.added), count(stand.unsure)),
          neverThere > 0 ? `${COPY.chosen(chosen.length)} ${COPY.neverThere(neverThere)}` : COPY.chosen(chosen.length),
        ],
        chosen: chosen.length, missing: isMissingMore ? { count: missing.length, total: needed.length + missing.length } : null,
        ...(isChosenNeeded ? { needed: null, chosenFirst: true } : { needed: needed.length > 0 ? { label: COPY.exportNeeded(needed.length) } : null }),
      });
      if (answer === 'cancel') return null;
      const lacks = new Set([...needed, ...missing].map(ref => ref.id));
      return { documents: answer === 'complete' ? all.filter(ref => lacks.has(ref.id)) : answer === 'needed' ? needed : chosen, names };
    },
    question: open ? <PickedFolderQuestion question={open.question} onAnswer={open.answer} /> : null,
  };
}

function PickedFolderQuestion({ question, onAnswer }: { readonly question: Question; readonly onAnswer: (answer: Answer) => void }) {
  const firstRef = useRef<HTMLButtonElement>(null);
  const [isComplete, setIsComplete] = useState(false);
  const { title, lines, chosen, needed, missing, chosenFirst } = question;
  const buttons: { readonly answer: Answer; readonly label: string }[] = missing && isComplete
    ? [{ answer: 'complete', label: COPY.exportNeeded(missing.total) }]
    : [{ answer: 'chosen', label: COPY.exportChosen(chosen) }, ...(needed ? [{ answer: 'needed' as const, label: needed.label }] : [])];
  if (chosenFirst) buttons.reverse();
  const first = needed || chosenFirst || isComplete ? buttons.length - 1 : -1;
  return (
    <Dialog
      footer={<>
        <button className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} onClick={() => onAnswer('cancel')} ref={first >= 0 ? undefined : firstRef} type="button">{COPY.cancel}</button>
        {buttons.map(({ answer, label }, index) => <button className={index === first ? DIALOG_SUBMIT_BUTTON_CLASS : BUTTON_SECONDARY_LARGE}
          key={answer} onClick={() => onAnswer(answer)} ref={index === first ? firstRef : undefined} type="button">{label}</button>)}
      </>}
      icon={FolderOpen}
      initialFocusRef={firstRef}
      onOpenChange={(open) => { if (!open) onAnswer('cancel'); }}
      open
      title={title}
      tone="tool"
    >
      <div className="mt-3 grid gap-3 text-[12px] leading-5 text-secondary">
        {lines.map(line => <p key={line}>{line}</p>)}
        {missing ? <Checkbox checked={isComplete} label={COPY.addMissing(missing.count)} onChange={event => setIsComplete(event.currentTarget.checked)} /> : null}
      </div>
    </Dialog>
  );
}
