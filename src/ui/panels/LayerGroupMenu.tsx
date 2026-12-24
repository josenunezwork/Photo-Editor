import { useId } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';

import { GroupLayers, NewGroup } from '@/ui/icons/glyphs/layer';
import { IconButton, Tooltip } from '@/ui/primitives';
import { MenuIcon } from '@/ui/primitives/menuParts';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_CLASS, MENU_ROW_ICON_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS } from '@/ui/primitives/menuStyles';
import { LAYER_GROUPING_WORKFLOW_COPY } from './layerGroupingWorkflowCopy';
import type { useLayerGroupingWorkflow } from './useLayerGroupingWorkflow';

/** The footer's group button: an empty group, or one round the selected layers. */
export function LayerGroupMenu({ available, filterActive, onAddGroup, selectionRefusal, unavailable, workflow }: {
  /** A document is open. */
  available: boolean;
  filterActive: boolean;
  onAddGroup: () => void;
  /** Why the selection cannot be grouped, if it cannot. */
  selectionRefusal: string | null | undefined;
  /** What the button says with no document. */
  unavailable: { ariaLabel: string; tooltip: string };
  workflow: ReturnType<typeof useLayerGroupingWorkflow>;
}) {
  const reasonId = useId();
  return (
    <DropdownMenu.Root onOpenChange={workflow.onMenuOpenChange} open={workflow.menuOpen}>
      {available ? <Tooltip content={LAYER_GROUPING_WORKFLOW_COPY.tooltip} side="bottom">
        <DropdownMenu.Trigger asChild>
          <IconButton aria-disabled={Boolean(workflow.presentation)} label={LAYER_GROUPING_WORKFLOW_COPY.launcher}
            ref={workflow.launcherRef} size="sm">
            <NewGroup aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </DropdownMenu.Trigger>
      </Tooltip> : <Tooltip content={unavailable.tooltip} side="bottom">
        <span aria-disabled="true" aria-label={unavailable.ariaLabel}
          className="focus-ring inline-flex rounded" role="button" tabIndex={0}>
          <DropdownMenu.Trigger asChild disabled>
            <IconButton aria-hidden="true" className="pointer-events-none" disabled label={LAYER_GROUPING_WORKFLOW_COPY.launcher}
              ref={workflow.launcherRef} size="sm" tabIndex={-1}>
              <NewGroup aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </DropdownMenu.Trigger>
        </span>
      </Tooltip>}
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" {...MENU_PLACEMENT} className={'min-w-[230px] ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true" onCloseAutoFocus={workflow.onMenuCloseAutoFocus}
          onKeyDownCapture={(event) => {
            if ((event.key === 'Enter' || event.key === 'Escape') && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
              event.preventDefault(); event.stopPropagation();
            }
          }} side="top" sideOffset={4}>
          <DropdownMenu.Item className={MENU_ROW_CLASS + ' ' + MENU_ROW_ICON_CLASS}
            onSelect={onAddGroup}><MenuIcon><NewGroup /></MenuIcon>{LAYER_GROUPING_WORKFLOW_COPY.empty}</DropdownMenu.Item>
          <DropdownMenu.Item aria-label={filterActive ? LAYER_GROUPING_WORKFLOW_COPY.selection + ' — ' + LAYER_GROUPING_WORKFLOW_COPY.filters : LAYER_GROUPING_WORKFLOW_COPY.selection}
            aria-describedby={selectionRefusal ? reasonId : undefined}
            className={MENU_ROW_CLASS + ' ' + MENU_ROW_ICON_CLASS}
            onSelect={(event) => { if (selectionRefusal) event.preventDefault(); else workflow.requestFromMenu(); }}
            {...(selectionRefusal ? REFUSED_ROW_PROPS : {})}>
            <span className={'self-start pt-0.5 ' + MENU_ROW_DIM_CLASS}><MenuIcon><GroupLayers /></MenuIcon></span>
            <span className="flex min-w-0 flex-col items-start">
              <span className={MENU_ROW_DIM_CLASS}>{LAYER_GROUPING_WORKFLOW_COPY.selection}</span>
              {selectionRefusal ? <span className="text-[11px] text-secondary" id={reasonId}>{selectionRefusal}</span> : null}
            </span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
