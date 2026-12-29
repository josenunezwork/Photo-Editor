import { useEffect, useRef, useState, type ReactNode } from 'react';
import { File as FileGlyph, TriangleAlert } from 'lucide-react';

import { BATCH_EXPORT_LIST_FILE_NAME, batchExportConflictPolicy, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { BatchExportPlanEntry } from '@/lib/library/batchExport';
import { Dialog } from '@/ui/primitives';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, type DialogFact } from '@/ui/primitives/dialogParts';

import { BATCH_EXPORT_AUDIT_FILE_NAME } from './batchExportAudit';
import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';
import type { PresetExportRun } from './exportPresetBatch';
import { findUnknownFiles, type UnknownFiles } from './replaceOwnExports';

const COPY = BATCH_EXPORT_REVIEW_COPY.replaceQuestion;

export interface PlannedFolderExport {
  readonly settings: BatchExportSettings;
  readonly names: readonly BatchExportPlanEntry[];
  readonly presetRuns?: readonly PresetExportRun[];
}

/** Every path a "Replace it" export plans to write in the chosen folder; none for the other choices. */
function pathsToReplace({ settings, names, presetRuns }: PlannedFolderExport): string[] {
  const runs = presetRuns ?? [{ folderName: '', settings, names }];
  return runs.flatMap(run => {
    if (batchExportConflictPolicy(run.settings) !== 'replace') return [];
    const prefix = run.folderName ? `${run.folderName}/` : '';
    return [
      ...run.names.map(entry => entry.fileName),
      ...(run.settings.includeExportListCsv ? [BATCH_EXPORT_LIST_FILE_NAME] : []),
      ...(run.settings.includeExportAuditCsv ? [BATCH_EXPORT_AUDIT_FILE_NAME] : []),
    ].map(path => prefix + path);
  });
}

type Answer = 'cancel' | 'keep' | 'replace';

/**
 * Asks before a "Replace it" export when the folder holds files the app cannot prove it wrote. `ask` gives the files
 * the person agreed to replace (none when there was nothing to ask), or null when they cancelled.
 */
export function useReplaceFilesQuestion(): {
  readonly ask: (directory: FileSystemDirectoryHandle, planned: PlannedFolderExport) => Promise<ReadonlyMap<string, string> | null>;
  readonly question: ReactNode;
} {
  const [open, setOpen] = useState<{ readonly files: UnknownFiles; readonly answer: (answer: Answer) => void } | null>(null);
  const waiting = useRef<((answer: Answer) => void) | null>(null);
  useEffect(() => () => waiting.current?.('cancel'), []);
  return {
    async ask(directory, planned) {
      const paths = pathsToReplace(planned);
      const files = paths.length > 0 ? await findUnknownFiles(directory, paths) : null;
      if (!files || files.unknown.size === 0) return new Map();
      const answer = await new Promise<Answer>(resolve => {
        waiting.current = resolve;
        setOpen({ files, answer: resolve });
      });
      waiting.current = null;
      setOpen(null);
      return answer === 'cancel' ? null : answer === 'replace' ? files.unknown : new Map();
    },
    question: open ? <ReplaceFilesQuestion files={open.files} onAnswer={open.answer} /> : null,
  };
}

function ReplaceFilesQuestion({ files, onAnswer }: { readonly files: UnknownFiles; readonly onAnswer: (answer: Answer) => void }) {
  const keepRef = useRef<HTMLButtonElement>(null);
  const names = [...files.unknown.keys()];
  const facts = (paths: readonly string[]) => paths.map((label): DialogFact => ({ label, tone: 'muted', glyph: FileGlyph }));
  return (
    <Dialog
      footer={<>
        <button className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} onClick={() => onAnswer('cancel')} type="button">{COPY.cancel}</button>
        <button className={BUTTON_SECONDARY_LARGE} onClick={() => onAnswer('replace')} type="button">{COPY.replace(names.length)}</button>
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => onAnswer('keep')} ref={keepRef} type="button">{COPY.keep(names.length)}</button>
      </>}
      icon={TriangleAlert}
      initialFocusRef={keepRef}
      onOpenChange={(open) => { if (!open) onAnswer('cancel'); }}
      open
      title={COPY.title(names.length)}
      tone="warn"
    >
      <div className="mt-3 grid gap-3 text-[12px] leading-5 text-secondary">
        <p>{COPY.meaning(names.length)}</p>
        <DialogChecklist facts={facts(names)} label={COPY.list} />
        {files.staying.length > 0 ? <>
          <p>{COPY.staying(files.staying.length)}</p>
          <DialogChecklist facts={facts(files.staying)} label={COPY.stayingList} />
        </> : null}
        <p>{COPY.otherWay}</p>
      </div>
    </Dialog>
  );
}
