import { opFindsItsArea } from '@/engine/ops/registry';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { REPEAT_LAST_FILTER_COPY, repeatLastFilter, repeatLastFilterLabel, type LastAppliedFilterV1, type useRecentFilters } from '@/lib/shell/repeatLastFilter';
import { isPhotoLayer, SELECT_PHOTO_LAYER_REASON } from '@/lib/shell/smoothSkinRequest';
import type { Layer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { NO_MENU_ICON } from '@/ui/layout/menuBar/useMenuIcons';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

export interface FilterMenuContext {
  actions: CanvasActions | null;
  activeLayer: Layer | null;
  bakedFilterAvailability: { disabled: boolean; disabledReason: string | undefined };
  bakedFilterRefusal: string | undefined;
  canAddEffect: boolean;
  chooseByEyeMenuItem: DropdownItem;
  filterWishGroups: DropdownItem[];
  hasDocument: boolean;
  recentFilters: ReturnType<typeof useRecentFilters>;
  setFilterGalleryOpen: (open: boolean) => void;
}

/**
 * The Filter menu's rows: everything that changes how the photo looks, grouped by wish.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function filterMenu(context: FilterMenuContext): WorkspaceMenu {
  const {
    actions, activeLayer, bakedFilterAvailability, bakedFilterRefusal, canAddEffect, chooseByEyeMenuItem,
    filterWishGroups, hasDocument, recentFilters, setFilterGalleryOpen,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;

  const [lastFilter = null, ...olderFilters] = recentFilters;
  const repeatFilterAvailability = (filter: LastAppliedFilterV1 | null): Partial<DropdownItem> => {
    const needsPhoto = filter?.kind === 'effect' && opFindsItsArea(filter.type) && !isPhotoLayer(activeLayer);
    return {
      disabled: !filter || (filter.kind === 'photo-action' ? bakedFilterAvailability.disabled : !canAddEffect || needsPhoto),
      disabledReason: !hasDocument ? noDocumentReason
        : filter?.kind === 'photo-action' ? bakedFilterRefusal ?? REPEAT_LAST_FILTER_COPY.noPhotoLayer
        : !canAddEffect ? REPEAT_LAST_FILTER_COPY.noLayer
        : needsPhoto ? SELECT_PHOTO_LAYER_REASON : REPEAT_LAST_FILTER_COPY.noFilter,
    };
  };

  return {
    label: 'Filter',
    items: [
      { label: 'All Filters…', commandId: 'editor.filter.all-filters', humanOnly: true, opensDialog: true, sideEffect: 'view', disabled: !canAddEffect, disabledReason: hasDocument ? REPEAT_LAST_FILTER_COPY.noLayer : noDocumentReason, onSelect: () => setFilterGalleryOpen(true) },
      chooseByEyeMenuItem,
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
      ...filterWishGroups,
    ],
  };
}
