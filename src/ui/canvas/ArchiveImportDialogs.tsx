import { Suspense, type ComponentProps } from 'react';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { DialogWait } from '@/ui/primitives/Waiting';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

/** For the state in `CanvasView`, which may not import from the projects screens itself. */
export type { ProjectRestoreProgress } from '@/ui/projects/ProjectRestoreDialog';

const ProjectRestoreResultDialogLazy = retryableSurface(async () => ({ default: (await import('@/ui/projects/ProjectRestoreDialog')).ProjectRestoreResultDialog }), 'Project Archive', 'inline');
const ProjectRestoreProgressDialogLazy = retryableSurface(async () => ({ default: (await import('@/ui/projects/ProjectRestoreDialog')).ProjectRestoreProgressDialog }), 'Restore Progress', 'inline');

type ShownResult = ComponentProps<typeof ProjectRestoreResultDialogLazy>['result'];
type ArchiveImportResult = Omit<ShownResult, 'stopped'> & { readonly projectName: string; readonly sourceFile?: File; readonly stopped?: boolean };

interface ArchiveImportDialogsProps {
  readonly archiveImportProgress: ComponentProps<typeof ProjectRestoreProgressDialogLazy>['progress'] | null;
  readonly archiveImportResult: ArchiveImportResult | null;
  readonly confirmDeleteEmptyImport: boolean;
  readonly deleteEmptyImportedProject: () => Promise<void>;
  readonly retryEmptyArchiveImport: () => Promise<void>;
  readonly setArchiveImportProgress: (progress: null) => void;
  readonly setArchiveImportResult: (result: null) => void;
  readonly setConfirmDeleteEmptyImport: (open: boolean) => void;
}

/** A project archive being imported: its progress, what it added, and what to do when it added nothing. */
export function ArchiveImportDialogs({
  archiveImportProgress, archiveImportResult, confirmDeleteEmptyImport, deleteEmptyImportedProject, retryEmptyArchiveImport,
  setArchiveImportProgress, setArchiveImportResult, setConfirmDeleteEmptyImport,
}: ArchiveImportDialogsProps) {
  return <>
      {archiveImportProgress ? <Suspense fallback={null}><ProjectRestoreProgressDialogLazy progress={archiveImportProgress} onHide={() => setArchiveImportProgress(null)} /></Suspense> : null}
      {archiveImportResult && archiveImportResult.added > 0 ? (
        <Suspense fallback={<DialogWait name="the import result" shape={{ widthClass: 'w-[min(32rem,calc(100vw-2rem))]', title: null }} onClose={() => setArchiveImportResult(null)} />}><ProjectRestoreResultDialogLazy
          onClose={() => setArchiveImportResult(null)}
          result={{ ...archiveImportResult, stopped: archiveImportResult.stopped === true }}
        /></Suspense>
      ) : null}
      {archiveImportResult && archiveImportResult.added === 0 ? (
        <Dialog
          description="No documents could be added. The empty Local project was preserved so you can inspect its metadata or recover the source files."
          descriptionClassName="rounded bg-control-fill px-3 py-2 text-[12px] leading-5 text-secondary"
          onOpenChange={(open) => {
            if (!open) {
              setArchiveImportResult(null);
            }
          }}
          open
          role="alertdialog"
          title="Import Added No Documents"
        >
          <ul className="mt-3 max-h-48 space-y-1.5 overflow-y-auto rounded bg-control-fill p-2" aria-label="Skipped documents">
            {archiveImportResult.skipped.map((item, index) => (
              <li className="rounded bg-panel px-2.5 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
                <p className="truncate font-medium text-primary">{item.title}</p>
                <p className="mt-0.5 text-secondary">{item.reason}</p>
              </li>
            ))}
          </ul>
          <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setArchiveImportResult(null)} type="button">
              Open Empty Project
            </button>
            <button className={`focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover`} onClick={() => setConfirmDeleteEmptyImport(true)} type="button">
              Delete Empty Project
            </button>
            {archiveImportResult.sourceFile ? (
              <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => void retryEmptyArchiveImport()} type="button">
                Retry Import
              </button>
            ) : null}
          </div>
        </Dialog>
      ) : null}
      {archiveImportResult ? (
        <ConfirmDialog
          body={`Delete empty project “${archiveImportResult.projectName}”? This cannot be undone.`}
          confirmLabel="Delete Empty Project"
          onConfirm={() => void deleteEmptyImportedProject()}
          onOpenChange={setConfirmDeleteEmptyImport}
          open={confirmDeleteEmptyImport}
          title="Delete Empty Project"
        />
      ) : null}
  </>;
}
