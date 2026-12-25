import { useRef, type RefObject } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';

import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { toggleTransparencyLock, transparencyLockRefusal } from '@/state/transparencyLock';
import { AlignLayers, TransparencyLocked } from '@/ui/icons/glyphs/layer';
import { AlignPopover, useAlignReference } from '@/ui/layout/MoveArrangeControls';
import { moveArrangeCopy } from '@/ui/layout/moveArrangeCopy';
import { IconButton, Tooltip } from '@/ui/primitives';
import { dropdownItemDisabledMeta } from '@/ui/primitives/dropdownMeta';
import { MenuReasonTip } from '@/ui/primitives/menuParts';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_CLASS, MENU_ROW_ICON_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS } from '@/ui/primitives/menuStyles';

/** `aria-disabled`, not `disabled`: a tool that cannot run keeps its tooltip and its place in the Tab order. */
export const LAYER_TOOL_REFUSABLE_CLASS = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-dim aria-disabled:hover:bg-transparent aria-disabled:hover:text-secondary';
const MORE_LABEL = 'More layer tools';

interface LayerToolButtonProps {
  /** Declared only by a toggle; see IconButton. */
  active?: boolean;
  pressed?: boolean | 'mixed';
  /** What it does, or why it cannot: the line under the name. */
  detail?: string;
  disabled: boolean;
  icon: LucideIcon;
  /** The accessible name, when it says more than the tooltip's `name`. */
  label?: string;
  launcherRef?: RefObject<HTMLButtonElement>;
  name: string;
  onPress: () => void;
  shortcut?: string;
}

/** One drawn tool in the Layer tools row. */
export function LayerToolButton({ active, detail, disabled, icon: Icon, label, launcherRef, name, onPress, pressed, shortcut }: LayerToolButtonProps) {
  return (
    <Tooltip content={name} detail={detail} shortcut={shortcut} side="bottom">
      <IconButton
        active={active}
        aria-disabled={disabled || undefined}
        aria-pressed={pressed ?? active}
        className={LAYER_TOOL_REFUSABLE_CLASS}
        label={label ?? name}
        onClick={() => { if (!disabled) onPress(); }}
        ref={launcherRef}
        size="sm"
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
      </IconButton>
    </Tooltip>
  );
}

/** Lock Transparent Pixels, beside the layer's lock. */
export function TransparencyLockButton() {
  const layer = useEditorStore((state) => activeLayerOf(state.document));
  const refusal = transparencyLockRefusal(layer);
  const on = layer?.transparencyLocked === true;
  return (
    <LayerToolButton active={on} detail={refusal ?? 'Paint changes color and leaves clear areas clear'} disabled={refusal !== undefined}
      icon={TransparencyLocked} name={on ? 'Unlock transparent pixels' : 'Lock transparent pixels'} onPress={toggleTransparencyLock} shortcut="/" />
  );
}

/** Align, space and size the chosen layers: the Move tool's own controls, here with any tool. */
export function AlignLayersButton() {
  const [reference, onReferenceChange] = useAlignReference();
  const refusal = useEditorStore((state) => (state.selectedLayerIds.length === 0 ? moveArrangeCopy.refusals['no-layer'] : undefined));
  return (
    <AlignPopover onReferenceChange={onReferenceChange} reference={reference} refusal={refusal}
      button={() => (
        <IconButton aria-disabled={refusal ? true : undefined} className={LAYER_TOOL_REFUSABLE_CLASS} label={moveArrangeCopy.menuLabel} size="sm">
          <AlignLayers aria-hidden="true" className="h-4 w-4" />
        </IconButton>
      )} />
  );
}

export function LayerToolDivider() {
  return <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />;
}

export interface LayerToolsMenuItem {
  disabled: boolean;
  disabledReason?: string;
  icon: LucideIcon;
  label: string;
  /** The review this row opens gives focus back to its launcher, which is the menu's button. */
  launcherRef?: RefObject<HTMLButtonElement>;
  onSelect: () => void;
}

/** The tools reached for least, by name. */
export function LayerToolsMenu({ items }: { items: readonly LayerToolsMenuItem[] }) {
  // A review refuses to open while a menu is up, so the chosen row runs once this one has closed.
  const chosenRef = useRef<(() => void) | null>(null);
  return (
    <DropdownMenu.Root onOpenChange={(open) => { if (open) chosenRef.current = null; }}>
      <Tooltip content={MORE_LABEL} side="bottom">
        <DropdownMenu.Trigger asChild>
          <IconButton className="ml-auto" label={MORE_LABEL} size="sm"
            ref={(node) => {
              for (const { launcherRef } of items) if (launcherRef) (launcherRef as { current: HTMLButtonElement | null }).current = node;
            }}>
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </DropdownMenu.Trigger>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={'min-w-[200px] ' + MENU_SURFACE_CLASS} data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            const run = chosenRef.current;
            chosenRef.current = null;
            if (!run) return;
            event.preventDefault();
            run();
          }} sideOffset={4}>
          {items.map(({ disabled, disabledReason, icon: Icon, label, launcherRef, onSelect }) => {
            const meta = dropdownItemDisabledMeta(label, disabled, disabledReason);
            return (
              <MenuReasonTip key={label} reason={meta.reasonLabel} side="left">
                <DropdownMenu.Item aria-label={meta.ariaLabel} className={MENU_ROW_CLASS + ' ' + MENU_ROW_ICON_CLASS}
                  onSelect={(event) => {
                    if (disabled) event.preventDefault();
                    else if (launcherRef) chosenRef.current = onSelect;
                    else onSelect();
                  }}
                  {...(disabled ? REFUSED_ROW_PROPS : {})}>
                  <Icon aria-hidden="true" className={'h-4 w-4 shrink-0 ' + MENU_ROW_DIM_CLASS} />
                  <span className={MENU_ROW_DIM_CLASS}>{label}</span>
                </DropdownMenu.Item>
              </MenuReasonTip>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
