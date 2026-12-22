import { Archive } from 'lucide-react';
import { useRef } from 'react';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { DialogDetails } from '@/ui/primitives/dialogParts';
import { BackupList, BackupProgress } from '@/ui/projects/ProjectBackupParts';
import { PROJECT_BACKUP_COPY as COPY, backupProgressText } from '@/ui/projects/projectBackupCopy';

export interface ProjectBackupStartDialogProps {
  subtitle: string;
  progress: { readonly done: number; readonly total: number } | null;
  onStart: () => void;
  /** Closes the dialog; while a backup is being made, stops it and saves nothing. */
  onClose: () => void;
}

/** Says what the file will hold before it is made, then shows the work until the file is ready. */
export function ProjectBackupStartDialog({ subtitle, progress, onStart, onClose }: ProjectBackupStartDialogProps) {
  const primary = useRef<HTMLButtonElement>(null);
  const working = progress !== null;
  return <Dialog dismissable={!working} icon={Archive} initialFocusRef={primary} open showCloseButton={!working}
    onOpenChange={open => { if (!open) onClose(); }} subtitle={subtitle} surfaceWidthClass={DIALOG_WIDTH_MD} title={COPY.title}
    footer={<>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{working ? COPY.stop : COPY.cancel}</button>
      <button aria-disabled={working || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => { if (!working) onStart(); }}
        ref={primary} type="button">{COPY.start}</button>
    </>}>
    <div className="space-y-4">
      {progress ? <BackupProgress done={progress.done} label={COPY.progressLabel} total={progress.total}
        text={progress.total === 0 ? COPY.looksReading : backupProgressText(progress.done, progress.total)} />
        : <p className="text-[12px] leading-5 text-secondary">{COPY.intro}</p>}
      <BackupList lines={COPY.inside} title={COPY.insideTitle} tone="in" />
      {working ? null : <>
        <BackupList lines={COPY.outside} title={COPY.outsideTitle} tone="out" />
        <p className="text-[12px] leading-5 text-secondary">{COPY.reader}</p>
        <DialogDetails summary={COPY.move}>
          <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-5 text-primary">
            {COPY.moveSteps.map(step => <li key={step}>{step}</li>)}
          </ol>
          <p className="mt-2 leading-5">{COPY.moveStays}</p>
        </DialogDetails>
      </>}
    </div>
  </Dialog>;
}
