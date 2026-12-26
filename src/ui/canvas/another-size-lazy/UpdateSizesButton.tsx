import { updateSizes, useSizeNews } from '@/lib/shell/anotherSizeState';
import { UpdateSizes } from '@/ui/icons/glyphs/file';
import { Tooltip } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_FILL } from '@/ui/primitives/buttonStyles';

import { SIZE_NEWS_COPY as COPY } from './copy';

/** Stands at the end of the tabs while an open size of the picture lacks what was changed in another one. */
export function UpdateSizesButton({ activeTabId }: Readonly<{ activeTabId: string | null }>) {
  const { behind, from, updating } = useSizeNews();
  if (!from) return null;
  const isOpen = from.tabId === activeTabId, sizes = [...behind.values()];
  return (
    <Tooltip content={updating ? null : isOpen ? COPY.bringsTo(sizes) : COPY.bringsFrom(from.title, sizes)} side="bottom">
      <button aria-disabled={updating || undefined} className={`btn focus-ring mo-press mr-0.5 inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded border pl-1.5 pr-2 text-[12px] font-medium transition-colors duration-150 ease-pro ${BUTTON_FILL.secondary}`}
        data-update-sizes="true" onClick={() => { if (!updating) updateSizes(); }} type="button">
        {updating ? <BusyMark /> : <UpdateSizes className="h-3.5 w-3.5" />}
        {updating ? COPY.updating : isOpen ? COPY.title : COPY.step(from.title)}
      </button>
    </Tooltip>
  );
}
