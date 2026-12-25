import { updateSizes, useSizeNews } from '@/lib/shell/anotherSizeState';
import { shortenName } from '@/lib/shell/copyFormat';
import { UpdateSizes } from '@/ui/icons/glyphs/file';
import { Tooltip } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_FILL } from '@/ui/primitives/buttonStyles';

import { DOCUMENT_TAB_STRIP_COPY as COPY } from './documentTabStripCopy';

/** Stands at the end of the tabs while an open size of the picture lacks what was changed in another one. */
export function UpdateSizesButton({ activeTabId }: Readonly<{ activeTabId: string | null }>) {
  const { behind, from, updating } = useSizeNews();
  if (!from) return null;
  const isOpen = from.tabId === activeTabId, name = shortenName(from.title, COPY.nameMax);
  const sizes = COPY.sizes([...behind.values()].map((title) => shortenName(title, COPY.nameMax)));
  return (
    <Tooltip content={updating ? null : isOpen ? COPY.updatesTo(sizes) : COPY.updatesFrom(name, sizes)} side="bottom">
      <button aria-disabled={updating || undefined} className={`btn focus-ring mo-press mr-0.5 inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded border pl-1.5 pr-2 text-[12px] font-medium transition-colors duration-150 ease-pro ${BUTTON_FILL.secondary}`}
        data-update-sizes="true" onClick={() => { if (!updating) updateSizes(); }} type="button">
        {updating ? <BusyMark /> : <UpdateSizes className="h-3.5 w-3.5" />}
        {updating ? COPY.updating : isOpen ? COPY.updateSizes : COPY.updateFrom(name)}
      </button>
    </Tooltip>
  );
}
