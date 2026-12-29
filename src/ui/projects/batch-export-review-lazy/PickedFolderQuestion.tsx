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
  readonly needed: { readonly count: number; readonly label?: string } | null;
  /** Photos that never went here, which the person may have left out on purpose: they go along only when ticked. */
  readonly missing: number;
  /** The folder is not known, so what the person chose stays the first answer. */
  readonly chosenFirst?: true;
}
interface Answer { readonly take: 'cancel' | 'chosen' | 'needed'; readonly withMissing: boolean }
const CANCEL: Answer = { take: 'cancel', withMissing: false };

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
  useEffect(() => () => waiting.current?.(CANCEL), []);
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
      const picked = project ? await import('../export-record/exportFolderReading')
        .then(({ readPickedFolder }) => readPickedFolder(project, directory, all ?? project.documents, chosen, runs))
        .catch(() => null) : null;
      const names: ExportWrittenNames = picked?.names ?? new Map();
      if (!all) return { documents: chosen, names };
      const stand = picked?.stand;
      if (!stand || stand.lastAt === null) {
        if (chosen.length === all.length) return { documents: chosen, names };
        const answer = await put({
          title: COPY.unknownTitle(directory.name), lines: [COPY.unknownMeaning, COPY.chosen(chosen.length)],
          chosen: chosen.length, needed: { count: all.length, label: COPY.exportAll(all.length) }, missing: 0, chosenFirst: true,
        });
        return answer.take === 'cancel' ? null : { documents: answer.take === 'needed' ? all : chosen, names };
      }
      const needed = all.filter(({ id }) => stand.changed.has(id) || stand.unsure.has(id) || stand.added.has(id));
      const chosenIds = new Set(chosen.map(ref => ref.id));
      const missing = all.filter(({ id }) => stand.missing.has(id) && !chosenIds.has(id));
      if (missing.length === 0 && needed.length === chosen.length && needed.every(ref => chosenIds.has(ref.id))) return { documents: chosen, names };
      const neverThere = chosen.filter(({ id }) => !stand.here.has(id) && !stand.added.has(id)).length;
      const count = (ids: ReadonlySet<string>) => needed.filter(ref => ids.has(ref.id)).length;
      const answer = await put({
        title: needed.length > 0 ? COPY.neededTitle(directory.name, needed.length) : missing.length > 0 ? COPY.partTitle(directory.name) : COPY.currentTitle(directory.name),
        lines: [
          COPY.meaning(formatRecentRelativeTime(stand.lastAt), count(stand.changed), count(stand.added), count(stand.unsure)),
          neverThere > 0 ? `${COPY.chosen(chosen.length)} ${COPY.neverThere(neverThere)}` : COPY.chosen(chosen.length),
        ],
        chosen: chosen.length, needed: needed.length > 0 ? { count: needed.length } : null, missing: missing.length,
      });
      if (answer.take === 'cancel') return null;
      const going = new Set([...answer.take === 'needed' ? needed : chosen, ...answer.withMissing ? missing : []].map(ref => ref.id));
      return { documents: all.filter(ref => going.has(ref.id)), names };
    },
    question: open ? <PickedFolderQuestion question={open.question} onAnswer={open.answer} /> : null,
  };
}

function PickedFolderQuestion({ question, onAnswer }: { readonly question: Question; readonly onAnswer: (answer: Answer) => void }) {
  const firstRef = useRef<HTMLButtonElement>(null);
  const [withMissing, setWithMissing] = useState(false);
  const { title, lines, chosen, needed, missing, chosenFirst } = question;
  const more = withMissing ? missing : 0;
  const buttons = [
    { take: 'chosen' as const, label: COPY.exportChosen(chosen, more) },
    ...(needed ? [{ take: 'needed' as const, label: needed.label ?? COPY.exportNeeded(needed.count + more) }] : []),
  ];
  if (chosenFirst) buttons.reverse();
  const first = needed ? buttons.length - 1 : -1;
  return (
    <Dialog
      footer={<>
        <button className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} onClick={() => onAnswer(CANCEL)} ref={needed ? undefined : firstRef} type="button">{COPY.cancel}</button>
        {buttons.map(({ take, label }, index) => <button className={index === first ? DIALOG_SUBMIT_BUTTON_CLASS : BUTTON_SECONDARY_LARGE}
          key={take} onClick={() => onAnswer({ take, withMissing })} ref={index === first ? firstRef : undefined} type="button">{label}</button>)}
      </>}
      icon={FolderOpen}
      initialFocusRef={firstRef}
      onOpenChange={(open) => { if (!open) onAnswer(CANCEL); }}
      open
      title={title}
      tone="tool"
    >
      <div className="mt-3 grid gap-3 text-[12px] leading-5 text-secondary">
        {lines.map(line => <p key={line}>{line}</p>)}
        {missing > 0 ? <Checkbox checked={withMissing} label={COPY.addMissing(missing)} onChange={event => setWithMissing(event.currentTarget.checked)} /> : null}
      </div>
    </Dialog>
  );
}
