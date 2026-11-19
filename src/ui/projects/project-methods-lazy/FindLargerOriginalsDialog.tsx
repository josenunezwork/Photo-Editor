import { useState } from 'react';
import { saveTextFile } from '@/lib/export/encode';
import { dimensionText } from '@/lib/shell/copyFormat';
import { Dialog } from '@/ui/primitives/Dialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';

export interface LargerOriginalFileItem {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
}

export interface FindLargerOriginalsDialogProps {
  readonly open: boolean;
  readonly projectName: string;
  readonly files: readonly LargerOriginalFileItem[];
  readonly onClose: () => void;
}

function escapeCsvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function formatLargerOriginalsCsv(files: readonly LargerOriginalFileItem[]): string {
  const header = 'filename,width,height';
  const rows = files.map(file => `${escapeCsvCell(file.title)},${file.width},${file.height}`);
  return `${[header, ...rows].join('\n')}\n`;
}

export function largerOriginalsCsvFileName(projectName: string): string {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'project';
  return `${slug}-larger-originals.csv`;
}

export function FindLargerOriginalsDialog({ open, projectName, files, onClose }: FindLargerOriginalsDialogProps) {
  const [status, setStatus] = useState<string | null>(null);

  const handleCopy = async () => {
    const text = files.map(file => file.title).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setStatus(COPY.largerOriginalsCopied(files.length));
    } catch {
      setStatus(COPY.largerOriginalsCopyFailed);
    }
  };

  const handleSaveCsv = () => {
    const fileName = largerOriginalsCsvFileName(projectName);
    saveTextFile(fileName, formatLargerOriginalsCsv(files), 'text/csv;charset=utf-8');
    setStatus(COPY.largerOriginalsSavedCsv(fileName));
  };

  return (
    <Dialog
      onOpenChange={next => { if (!next) onClose(); }}
      open={open}
      surfaceWidthClass="w-[min(560px,calc(100vw-32px))]"
      title={COPY.findLargerOriginalsTitle}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={PRIMARY}
              data-project-method-copy-originals="true"
              disabled={files.length === 0}
              onClick={() => void handleCopy()}
              type="button"
            >
              {COPY.copyList}
            </button>
            <button
              className={BUTTON}
              data-project-method-save-originals-csv="true"
              disabled={files.length === 0}
              onClick={handleSaveCsv}
              type="button"
            >
              {COPY.saveAsCsv}
            </button>
          </div>
          <button className={BUTTON} onClick={onClose} type="button">{COPY.close}</button>
        </div>
      }
    >
      <div className="grid gap-3 py-3" data-project-method-larger-originals-dialog="true">
        <p className="text-[12px] text-secondary">{COPY.findLargerOriginalsBody}</p>
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded border border-border bg-input text-[12px] text-primary">
          {files.map(file => (
            <li className="flex items-center justify-between gap-3 px-2.5 py-1.5" key={file.id}>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={file.title}>{file.title}</span>
              {file.width > 0 && file.height > 0 ? (
                <span className="shrink-0 tabular-nums text-[11px] text-secondary">{dimensionText(file.width, file.height)}</span>
              ) : null}
            </li>
          ))}
        </ul>
        {status ? (
          <p className="text-[11px] text-secondary" data-project-method-larger-originals-status="true" role="status">{status}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
