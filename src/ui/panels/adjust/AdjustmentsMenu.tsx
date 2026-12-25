import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal } from 'lucide-react';

import { SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import type { ShowNotification } from '@/lib/platform/notifications';
import { requestPasteAdjustments, useAdjustmentClipboardStore } from '@/state/adjustmentClipboardStore';
import { copyAdjustmentsOnScreen, giveEditOnScreen, useOtherPhotoCount } from '@/ui/layout/adjustmentClipboardActions';
import { ADJUSTMENT_CLIPBOARD_COPY as COPY, pasteToOthersLabel } from '@/ui/layout/adjustmentClipboardCopy';
import { MENU_KEYS_CLASS, MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';

/** The Adjust panel's own menu: take this photo's adjustments to other photos. Absent while there is nothing to copy or paste. */
export function AdjustmentsMenu({ canCopy, showToast }: { readonly canCopy: boolean; readonly showToast: ShowNotification | undefined }) {
  const copied = useAdjustmentClipboardStore((state) => state.copied);
  const others = useOtherPhotoCount(copied);
  if (!canCopy && !copied) return null;
  const row = (label: string, isOff: boolean, run: () => void, shortcut?: string) => (
    <DropdownMenu.Item className={MENU_ROW_CLASS} disabled={isOff} onSelect={run}>
      <span className={MENU_ROW_DIM_CLASS}>{label}</span>
      {shortcut ? <kbd className={MENU_KEYS_CLASS}>{shortcutGlyphLabel(shortcut)}</kbd> : null}
    </DropdownMenu.Item>
  );
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button aria-label="More for these adjustments" title="More"
          className="btn btn-ghost focus-ring mo-press inline-grid h-7 w-7 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          type="button">
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={'min-w-[220px] ' + MENU_SURFACE_CLASS} data-gimpshop-focus-layer="true" sideOffset={4}>
          {row(COPY.copy, !canCopy, () => copyAdjustmentsOnScreen(showToast), SHORTCUTS.copyAdjustments)}
          {row(COPY.paste, !copied, () => requestPasteAdjustments({ into: 'this', layerId: null }), SHORTCUTS.pasteAdjustments)}
          {row(COPY.give, !canCopy, () => giveEditOnScreen(showToast))}
          {row(pasteToOthersLabel(copied ? others : 0), !copied || others === 0, () => requestPasteAdjustments({ into: 'others' }))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
