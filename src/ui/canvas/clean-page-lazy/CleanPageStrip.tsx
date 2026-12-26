import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';

import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';

export interface CleanPageStripItem {
  readonly id: string;
  readonly label: string;
  readonly isOpenPhoto: boolean;
  readonly thumbUrl: string;
}

interface CleanPageStripProps {
  readonly pages: readonly CleanPageStripItem[];
  readonly activePageId: string;
  readonly disabled: boolean;
  readonly onSelect: (pageId: string) => void;
  readonly onAddFiles: (files: readonly File[]) => void;
  readonly onReorder: (fromIndex: number, toIndex: number) => void;
  readonly onRemove: (pageId: string) => void;
}

/**
 * Bottom thumbnail strip collecting one or more pages, with drag-and-drop reordering, keyboard reorder controls,
 * and Add a Page… file picker for multi-page PDF assembly.
 */
export function CleanPageStrip({
  activePageId,
  disabled,
  onAddFiles,
  onRemove,
  onReorder,
  onSelect,
  pages,
}: CleanPageStripProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (picked.length > 0) onAddFiles(picked);
  };

  const handleDragStart = (index: number) => (event: DragEvent<HTMLDivElement>) => {
    if (disabled || pages.length < 2) return;
    setDragIndex(index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', index.toString());
  };

  const handleDragOver = (index: number) => (event: DragEvent<HTMLDivElement>) => {
    if (dragIndex === null || disabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (overIndex !== index) setOverIndex(index);
  };

  const handleDrop = (index: number) => (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const from = dragIndex ?? Number.parseInt(event.dataTransfer.getData('text/plain'), 10);
    setDragIndex(null);
    setOverIndex(null);
    if (Number.isInteger(from) && from >= 0 && from < pages.length && from !== index) {
      onReorder(from, index);
    }
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setOverIndex(null);
  };

  return (
    <div className="flex flex-col gap-1.5 border-t border-hairline pt-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.04em] text-secondary">
          {COPY.pagesLabel} ({pages.length.toString()})
        </span>
        {pages.length > 1 ? (
          <span className="text-[11px] text-secondary">{COPY.reorderHint}</span>
        ) : null}
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-0.5" data-clean-page-strip="">
        {pages.map((page, index) => {
          const active = page.id === activePageId;
          const isDropTarget = overIndex === index && dragIndex !== null && dragIndex !== index;
          return (
            <div
              className={`group relative flex shrink-0 items-center gap-2 rounded-floating border px-2 py-1.5 transition-colors duration-[var(--motion-fast)] ${
                active
                  ? 'border-accent bg-accent-surface'
                  : 'border-hairline bg-control-fill hover:bg-control-fill-hover'
              } ${isDropTarget ? 'ring-2 ring-ask' : ''} ${dragIndex === index ? 'opacity-50' : ''}`}
              data-clean-page-item={page.id}
              draggable={!disabled && pages.length > 1}
              key={page.id}
              onDragEnd={handleDragEnd}
              onDragOver={handleDragOver(index)}
              onDragStart={handleDragStart(index)}
              onDrop={handleDrop(index)}
            >
              <button
                aria-current={active ? 'page' : undefined}
                className="focus-ring flex items-center gap-2 rounded-inner text-left"
                disabled={disabled}
                onClick={() => onSelect(page.id)}
                type="button"
              >
                <span className="grid h-11 w-9 shrink-0 place-items-center overflow-hidden rounded-[3px] bg-canvas shadow-[0_0_0_1px_var(--tile-edge)]">
                  {page.thumbUrl ? (
                    <img alt="" className="max-h-full max-w-full object-contain" draggable={false} src={page.thumbUrl} />
                  ) : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="max-w-[104px] truncate text-[12px] font-medium leading-4 text-primary">
                    {COPY.pageNumber(index)}
                  </span>
                  <span className="max-w-[104px] truncate text-[11px] leading-4 text-secondary">
                    {page.isOpenPhoto ? COPY.openPageBadge : page.label}
                  </span>
                </span>
              </button>

              {pages.length > 1 ? (
                <div className="flex flex-col gap-0.5">
                  <button
                    aria-label={COPY.moveEarlier(index)}
                    className="focus-ring grid h-4 w-4 place-items-center rounded text-secondary hover:bg-button-fill-hover hover:text-primary disabled:opacity-30"
                    disabled={disabled || index === 0}
                    onClick={() => onReorder(index, index - 1)}
                    type="button"
                  >
                    <ChevronLeft aria-hidden size={11} />
                  </button>
                  <button
                    aria-label={COPY.moveLater(index)}
                    className="focus-ring grid h-4 w-4 place-items-center rounded text-secondary hover:bg-button-fill-hover hover:text-primary disabled:opacity-30"
                    disabled={disabled || index === pages.length - 1}
                    onClick={() => onReorder(index, index + 1)}
                    type="button"
                  >
                    <ChevronRight aria-hidden size={11} />
                  </button>
                </div>
              ) : null}

              {!page.isOpenPhoto ? (
                <button
                  aria-label={COPY.removePage(index)}
                  className="focus-ring grid h-5 w-5 place-items-center rounded-full text-secondary hover:bg-button-fill-hover hover:text-primary disabled:opacity-40"
                  disabled={disabled}
                  onClick={() => onRemove(page.id)}
                  type="button"
                >
                  <X aria-hidden size={12} />
                </button>
              ) : null}
            </div>
          );
        })}

        <input
          accept="image/*"
          className="hidden"
          multiple
          onChange={handleFiles}
          ref={inputRef}
          type="file"
        />
        <button
          className="focus-ring inline-flex h-[58px] shrink-0 items-center gap-1.5 rounded-floating border border-dashed border-[var(--control-edge)] px-3 text-[12px] font-medium text-secondary transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover hover:text-primary disabled:opacity-50"
          data-clean-page-add=""
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          type="button"
        >
          <Plus aria-hidden size={14} />
          <span>{COPY.addPage}</span>
        </button>
      </div>
    </div>
  );
}
