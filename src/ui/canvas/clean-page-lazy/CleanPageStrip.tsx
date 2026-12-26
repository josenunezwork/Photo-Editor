import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';

import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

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
  readonly onReorder: (fromIndex: number, toIndex: number) => void;
  readonly onRemove: (pageId: string) => void;
}

/**
 * Horizontal page strip shown once a second page is added, supporting drag-and-drop and arrow-key reordering
 * for multi-page PDF export.
 */
export function CleanPageStrip({
  activePageId,
  disabled,
  onRemove,
  onReorder,
  onSelect,
  pages,
}: CleanPageStripProps) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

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

  const handleCardKeyDown = (page: CleanPageStripItem, index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      onReorder(index, index - 1);
      requestAnimationFrame(() => {
        stripRef.current?.querySelector<HTMLButtonElement>(`[data-clean-page-select="${page.id}"]`)?.focus();
      });
    } else if (event.key === 'ArrowRight' && index + 1 < pages.length) {
      event.preventDefault();
      onReorder(index, index + 1);
      requestAnimationFrame(() => {
        stripRef.current?.querySelector<HTMLButtonElement>(`[data-clean-page-select="${page.id}"]`)?.focus();
      });
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && !page.isOpenPhoto) {
      event.preventDefault();
      onRemove(page.id);
    }
  };

  return (
    <div className="flex flex-col gap-2 border-t border-hairline pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className={DIALOG_SECTION_LABEL_CLASS}>
          {COPY.pagesLabel} · {pages.length.toString()}
        </span>
        <span className="text-[11px] text-secondary">{COPY.reorderHint}</span>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-0.5" data-clean-page-strip="" ref={stripRef}>
        {pages.map((page, index) => {
          const active = page.id === activePageId;
          const isDropTarget = overIndex === index && dragIndex !== null && dragIndex !== index;
          return (
            <div
              className={`group/page relative flex shrink-0 items-center rounded-floating ${
                isDropTarget ? 'ring-2 ring-ask' : ''
              } ${dragIndex === index ? 'opacity-50' : ''}`}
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
                className={`flex items-center gap-2.5 rounded-floating py-1.5 pl-2 text-left ${
                  page.isOpenPhoto ? 'pr-3' : 'pr-7'
                } ${choiceCard(active)}`}
                data-clean-page-select={page.id}
                disabled={disabled}
                onClick={() => onSelect(page.id)}
                onKeyDown={handleCardKeyDown(page, index)}
                type="button"
              >
                <span className="grid h-10 w-8 shrink-0 place-items-center overflow-hidden rounded-[2px] bg-canvas shadow-[0_0_0_1px_var(--tile-edge)]">
                  {page.thumbUrl ? (
                    <img alt="" className="max-h-full max-w-full object-contain" draggable={false} src={page.thumbUrl} />
                  ) : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="max-w-[112px] truncate text-[12px] font-medium leading-4 text-primary">
                    {COPY.pageNumber(index)}
                  </span>
                  <span className="max-w-[112px] truncate text-[11px] leading-4 text-secondary">
                    {page.isOpenPhoto ? COPY.openPageBadge : page.label}
                  </span>
                </span>
              </button>

              {!page.isOpenPhoto ? (
                <button
                  aria-label={COPY.removePage(index)}
                  className="focus-ring absolute right-1.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full text-secondary opacity-70 transition-opacity duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover hover:text-primary hover:opacity-100 focus-visible:opacity-100 group-hover/page:opacity-100 disabled:opacity-35"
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
      </div>
    </div>
  );
}
