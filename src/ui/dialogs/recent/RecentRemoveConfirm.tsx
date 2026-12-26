import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';

import type { LibraryProject, RecentAsset } from '@/lib/library/types';
import { BUTTON_DANGER, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import type { RecentWork } from './recentWork';
import { describeRecentWorkRemoval, REMOVE_RECENT_COPY } from './removeRecentWorkCopy';

/**
 * Shared in-place confirmation for removing one Recents card or row.
 * Focuses Cancel by default; Escape cancels without closing an enclosing hub or dialog.
 */
export function RecentRemoveConfirm({
  work,
  recentAssets,
  projects,
  removing,
  failed,
  layout,
  onCancel,
  onConfirm,
}: {
  work: RecentWork;
  recentAssets: Record<string, RecentAsset>;
  projects: readonly LibraryProject[];
  removing: boolean;
  failed: boolean;
  layout: 'card' | 'row';
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const prompt = describeRecentWorkRemoval(work, recentAssets, projects);

  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
  }, [work.id]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!removing) onCancel();
    }
  };

  const isCard = layout === 'card';

  return (
    <div
      aria-label={REMOVE_RECENT_COPY.confirmLabel(work.name)}
      className={
        isCard
          ? 'flex aspect-[4/3] w-full flex-col justify-between gap-2 overflow-hidden rounded-floating border border-hairline bg-panel-raised p-3 text-left shadow-floating'
          : 'mx-3 mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-floating border border-hairline bg-elevated px-3 py-2 text-[12px] leading-4 text-primary'
      }
      data-recent-remove-confirm={work.id}
      onKeyDown={handleKeyDown}
      role="region"
    >
      <div className={isCard ? 'min-h-0 flex-1 space-y-1.5 overflow-y-auto' : 'min-w-0 flex-1 space-y-1'}>
        <p
          className={isCard ? 'break-words text-[12px] leading-[1.45] text-primary' : 'break-words'}
          data-recent-remove-sentence=""
        >
          {prompt.sentence}
        </p>
        {failed ? (
          <p
            className={isCard ? 'text-[11px] leading-4 text-ai-error-raised' : 'text-[11px] text-ai-error-raised'}
            role="alert"
          >
            {REMOVE_RECENT_COPY.failed}
          </p>
        ) : null}
      </div>
      <div className={isCard ? 'flex shrink-0 items-center justify-end gap-2' : 'flex shrink-0 items-center gap-2'}>
        <button
          aria-disabled={removing}
          className={BUTTON_SECONDARY}
          data-recent-remove-cancel=""
          onClick={() => { if (!removing) onCancel(); }}
          ref={cancelRef}
          type="button"
        >
          {REMOVE_RECENT_COPY.cancel}
        </button>
        <button
          aria-disabled={removing}
          className={prompt.losesUnsavedWork ? BUTTON_DANGER : BUTTON_PRIMARY}
          data-recent-remove-confirm-action=""
          onClick={() => { if (!removing) onConfirm(); }}
          type="button"
        >
          {REMOVE_RECENT_COPY.remove}
        </button>
      </div>
    </div>
  );
}
