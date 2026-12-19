import { useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Image as ImageIcon, Maximize2, TriangleAlert } from 'lucide-react';
import { saveTextFile } from '@/lib/export/encode';
import { readCachedProjectThumbnail } from '@/lib/library/projectThumbnailCache';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog } from '@/ui/primitives/Dialog';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

export interface LargerOriginalFileItem {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly thumbnail?: string | null;
}

export interface FindLargerOriginalsDialogProps {
  readonly open: boolean;
  readonly projectName: string;
  readonly files: readonly LargerOriginalFileItem[];
  readonly targetSize?: { readonly width: number; readonly height: number } | null;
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

function LargerOriginalRow({
  file,
  photo,
}: {
  readonly file: LargerOriginalFileItem;
  readonly photo: LibraryDocumentRef | undefined;
}) {
  const cached = photo ? readCachedProjectThumbnail(photo) : null;
  const { source: stored } = useLibraryThumbnail(cached ? null : (file.thumbnail ?? photo?.thumbnail));
  const thumbSrc = cached ?? stored;

  return (
    <li className="flex min-h-11 items-center gap-3 px-3 py-2">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded bg-inset"
      >
        {thumbSrc ? (
          <img alt="" className="h-full w-full object-cover" src={thumbSrc} />
        ) : (
          <ImageIcon className="h-4 w-4 text-muted" strokeWidth={2} />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-primary" title={file.title}>
        {file.title}
      </span>
      {file.width > 0 && file.height > 0 ? (
        <span className="shrink-0 rounded-full bg-warn-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-primary">
          {dimensionText(file.width, file.height)}
        </span>
      ) : null}
    </li>
  );
}

export function FindLargerOriginalsDialog({
  open,
  projectName,
  files,
  targetSize,
  onClose,
}: FindLargerOriginalsDialogProps) {
  const [status, setStatus] = useState<{ readonly tone: 'ok' | 'warn'; readonly text: string } | null>(null);
  const copyButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const projects = useLibraryStore((state) => state.projects);

  const photoById = useMemo(() => {
    const map = new Map<string, LibraryDocumentRef>();
    const matchingProject = projects.find((project) => project.name === projectName);
    const ordered = matchingProject
      ? [matchingProject, ...projects.filter((project) => project !== matchingProject)]
      : projects;
    for (const project of ordered) {
      for (const doc of project.documents) {
        if (!map.has(doc.id)) map.set(doc.id, doc);
      }
    }
    return map;
  }, [projects, projectName]);

  const handleCopy = async () => {
    const text = files.map(file => file.title).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setStatus({ tone: 'ok', text: COPY.largerOriginalsCopied(files.length) });
    } catch {
      setStatus({ tone: 'warn', text: COPY.largerOriginalsCopyFailed });
    }
  };

  const handleSaveCsv = () => {
    const fileName = largerOriginalsCsvFileName(projectName);
    saveTextFile(fileName, formatLargerOriginalsCsv(files), 'text/csv;charset=utf-8');
    setStatus({ tone: 'ok', text: COPY.largerOriginalsSavedCsv(fileName) });
  };

  const hasTargetSize = Boolean(targetSize && targetSize.width > 0 && targetSize.height > 0);
  const subtitle = [
    projectName,
    countNoun(files.length, 'small photo'),
    hasTargetSize && targetSize ? `needs ≥ ${dimensionText(targetSize.width, targetSize.height)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const copyLabel = files.length > 0 ? `Copy ${countNoun(files.length, 'Filename')}` : COPY.copyList;

  return (
    <Dialog
      icon={Maximize2}
      initialFocusRef={files.length > 0 ? copyButtonRef : closeButtonRef}
      onOpenChange={next => { if (!next) onClose(); }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass="w-[min(540px,calc(100vw-32px))]"
      title={COPY.findLargerOriginalsTitle}
      tone="warn"
      footer={
        <div className="flex w-full items-center justify-between gap-3" data-project-method-larger-originals-footer="true">
          <button
            className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`}
            data-project-method-save-originals-csv="true"
            disabled={files.length === 0}
            onClick={handleSaveCsv}
            type="button"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
            {COPY.saveAsCsv}
          </button>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} whitespace-nowrap`}
              onClick={onClose}
              ref={closeButtonRef}
              type="button"
            >
              {COPY.close}
            </button>
            <button
              className={`${DIALOG_SUBMIT_BUTTON_CLASS} inline-flex items-center gap-1.5 whitespace-nowrap`}
              data-project-method-copy-originals="true"
              disabled={files.length === 0}
              onClick={() => void handleCopy()}
              ref={copyButtonRef}
              type="button"
            >
              <Copy aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
              {copyLabel}
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3" data-project-method-larger-originals-dialog="true">
        {files.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Photos to replace</div>
            <ul
              aria-label={COPY.findLargerOriginalsTitle}
              className="max-h-64 divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill"
            >
              {files.map(file => (
                <LargerOriginalRow file={file} key={file.id} photo={photoById.get(file.id)} />
              ))}
            </ul>
          </div>
        ) : (
          <DialogEmptyState
            icon={ImageIcon}
            message="No small photos need larger originals."
          />
        )}
        <p className="text-[12px] leading-5 text-secondary">{COPY.findLargerOriginalsBody}</p>
        {status ? (
          <p
            className="flex items-center gap-1.5 text-[12px] text-secondary"
            data-project-method-larger-originals-status="true"
            role="status"
          >
            {status.tone === 'ok' ? (
              <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />
            ) : (
              <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
            )}
            <span>{status.text}</span>
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
