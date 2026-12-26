import type { OpCategory } from '@/engine/ops/registry';
import { requestBackgroundBlur } from '@/lib/shell/backgroundBlurRequest';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { REPEAT_LAST_FILTER_COPY, repeatLastFilter, repeatLastFilterLabel, type LastAppliedFilterV1, type useRecentFilters } from '@/lib/shell/repeatLastFilter';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { NO_MENU_ICON } from '@/ui/layout/menuBar/useMenuIcons';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

export interface FilterMenuContext {
  actions: CanvasActions | null;
  bakedFilterAvailability: { disabled: boolean; disabledReason: string | undefined };
  bakedFilterRefusal: string | undefined;
  canAddEffect: boolean;
  hasDocument: boolean;
  opItemsForCategories: (categories: OpCategory[]) => DropdownItem[];
  recentFilters: ReturnType<typeof useRecentFilters>;
  setFilterGalleryOpen: (open: boolean) => void;
}

/**
 * The Filter menu's rows, the repeat rows at its top included.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function filterMenu(context: FilterMenuContext): WorkspaceMenu {
  const {
    actions, bakedFilterAvailability, bakedFilterRefusal, canAddEffect, hasDocument, opItemsForCategories, recentFilters, setFilterGalleryOpen,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;

  const [lastFilter = null, ...olderFilters] = recentFilters;
  const repeatFilterAvailability = (filter: LastAppliedFilterV1 | null): Partial<DropdownItem> => ({
    disabled: !filter || (filter.kind === 'photo-action' ? bakedFilterAvailability.disabled : !canAddEffect),
    disabledReason: !hasDocument ? noDocumentReason
      : filter?.kind === 'photo-action' ? bakedFilterRefusal ?? REPEAT_LAST_FILTER_COPY.noPhotoLayer
      : !canAddEffect ? REPEAT_LAST_FILTER_COPY.noLayer : REPEAT_LAST_FILTER_COPY.noFilter,
  });

  return {
    label: 'Filter',
    // Denoise lives once, in Image ▸ Repair & Detail beside the other noise removers; the
    // palette and search still find it from anywhere.
    items: [
      { label: 'All Filters…', commandId: 'editor.filter.all-filters', humanOnly: true, opensDialog: true, sideEffect: 'view', disabled: !hasDocument, onSelect: () => setFilterGalleryOpen(true) },
      {
        label: repeatLastFilterLabel(lastFilter),
        commandId: 'editor.filter.repeat-last-filter',
        shortcut: SHORTCUTS.repeatLastFilter,
        ...repeatFilterAvailability(lastFilter),
        onSelect: () => { repeatLastFilter(actions); },
      },
      ...(olderFilters.length ? [{ label: '-', groupLabel: REPEAT_LAST_FILTER_COPY.recent }] : []),
      // Shortcuts to one command with other settings, so none registers: each reports itself as Repeat.
      ...olderFilters.map((filter): DropdownItem => ({
        commandId: 'editor.filter.repeat-last-filter',
        menuOnly: true,
        icon: NO_MENU_ICON,
        label: filter.label,
        ...repeatFilterAvailability(filter),
        onSelect: () => { repeatLastFilter(actions, filter); },
      })),
      { label: '-' },
      ...opItemsForCategories(['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort']).map((item): DropdownItem => {
        if (item.label !== 'Blur' || !item.children) return item;
        const backgroundBlurItem: DropdownItem = {
          label: 'Background Blur…',
          commandId: 'editor.filter.background-blur',
          humanOnly: true,
          sideEffect: 'reversible-edit',
          disabled: !hasDocument || bakedFilterAvailability.disabled,
          disabledReason: !hasDocument ? noDocumentReason : bakedFilterRefusal ?? REPEAT_LAST_FILTER_COPY.noPhotoLayer,
          onSelect: requestBackgroundBlur,
        };
        return { ...item, children: [backgroundBlurItem, ...item.children] };
      }),
    ],
  };
}
