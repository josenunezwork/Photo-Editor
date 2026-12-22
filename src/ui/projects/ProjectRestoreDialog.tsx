import { ArchiveRestore, CircleCheck, TriangleAlert } from 'lucide-react';
import { useRef } from 'react';
import type { ImportProjectArchiveResult } from '@/lib/project/projectArchive';
import { countNoun } from '@/lib/shell/copyFormat';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { BackupList, BackupProgress } from './ProjectBackupParts';
import { PROJECT_BACKUP_COPY as COPY, notRestoredLines, restoreProgressText, restoredLines } from './projectBackupCopy';

const WIDTH = 'w-[min(32rem,calc(100vw-2rem))]';

export interface ProjectRestoreProgress {
  readonly name: string;
  readonly contents: readonly string[];
  readonly done: number;
  readonly total: number;
}

/** Shown from the moment a backup is opened. Hiding it leaves the restore running; the result still opens at the end. */
export function ProjectRestoreProgressDialog({ progress, onHide }: { progress: ProjectRestoreProgress; onHide: () => void }) {
  const hide = useRef<HTMLButtonElement>(null);
  return <Dialog icon={ArchiveRestore} initialFocusRef={hide} onOpenChange={open => { if (!open) onHide(); }} open showCloseButton={false}
    subtitle={progress.name} surfaceWidthClass={WIDTH} title={COPY.restoring}>
    <div className="space-y-4">
      <BackupProgress done={progress.done} label={COPY.restoreProgressLabel} total={progress.total}
        text={progress.total === 0 ? COPY.restoringOpen : restoreProgressText(progress.done, progress.total)} />
      <BackupList lines={progress.contents} title={COPY.contents} tone="in" />
      <p className="text-[12px] leading-5 text-secondary">{COPY.restoreNew}</p>
    </div>
    <div className={`${DIALOG_FOOTER_CLASS} mt-4`}>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onHide} ref={hide} type="button">{COPY.hide}</button>
    </div>
  </Dialog>;
}

export type ProjectRestoreResult = Pick<ImportProjectArchiveResult, 'added' | 'skipped' | 'details'> & {
  readonly projectName: string;
  readonly stopped: boolean;
};

export function ProjectRestoreResultDialog({ result, onClose }: { result: ProjectRestoreResult; onClose: () => void }) {
  const open = useRef<HTMLButtonElement>(null);
  const { added, skipped, details, stopped } = result;
  const lost = notRestoredLines(details);
  const attention = stopped || skipped.length > 0 || lost.length > 0;
  return <Dialog icon={attention ? TriangleAlert : CircleCheck} initialFocusRef={open} onOpenChange={shown => { if (!shown) onClose(); }} open
    role="alertdialog" showCloseButton={false} subtitle={result.projectName} surfaceWidthClass={WIDTH} tone={attention ? 'warn' : 'success'}
    title={stopped ? 'Import Stopped' : skipped.length > 0 ? 'Import Completed With Skips' : 'Import Complete'}>
    <div className="space-y-4">
      <p className="text-[12px] leading-5 text-primary">{skipped.length > 0
        ? `Restored ${countNoun(added, 'photo')}. ${countNoun(skipped.length, 'photo')} could not be restored.`
        : added === 1 ? 'Restored 1 photo.' : `Restored all ${countNoun(added, 'photo')}.`}</p>
      <BackupList lines={restoredLines(details)} title={COPY.restored} tone="in" />
      {details.brief ? <p className="text-[12px] leading-5 text-secondary">{COPY.readInstructions}</p> : null}
      <BackupList lines={lost} title={COPY.notRestored} tone="out" />
      {skipped.length > 0 ? <section aria-label="Skipped photos">
        <h3 className={`${DIALOG_SECTION_LABEL_CLASS} mb-1.5`}>Skipped photos</h3>
        <ul className="max-h-32 divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill">
          {skipped.map((item, index) => <li className="px-3 py-2 text-[12px] leading-4" key={`${item.title}-${index.toString()}`}>
            <p className="truncate font-medium text-primary">{item.title}</p>
            <p className="mt-0.5 text-secondary">{item.reason}</p>
          </li>)}
        </ul>
      </section> : null}
      <DialogDetails summary={COPY.outsideSummary}>
        <BackupList lines={COPY.outside} title={COPY.outsideTitle} tone="out" />
      </DialogDetails>
    </div>
    <div className={`${DIALOG_FOOTER_CLASS} mt-4`}>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} ref={open} type="button">Open Local Project</button>
    </div>
  </Dialog>;
}
