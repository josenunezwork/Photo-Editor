import { Fragment, memo, useId, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode, type RefObject } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  BoxSelect, BringToFront, ChevronRight, ClipboardPaste, Copy, CopyPlus, Crop, Eye, EyeOff, Feather, Folder, Group, ImagePlus, Layers, LocateFixed, Lock,
  FlipHorizontal, FlipVertical, Maximize, PersonStanding, Plus, Proportions, RotateCcw, RotateCw, Ruler, Scaling, SeparatorHorizontal, SeparatorVertical, Spline, Type, X, type LucideProps,
} from 'lucide-react';

import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import type { TransformMode } from '@/model/EditorValueTypes';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createIcon, SOLID } from '@/ui/icons/createIcon';
import { Contrast } from '@/ui/icons/moreIcons';
import { SlidersHorizontal, Sparkles, Trash2 } from '@/ui/icons/startupIcons';
import { DistortFrame, PerspectiveFrame, ScaleFrame } from '@/ui/icons/glyphs/extra-slim-options';
import { PutBehind } from '@/ui/icons/glyphs/layer';
import { Bandage, Magnet, Shapes, TransformBox } from '@/ui/icons/toolIcons';
import { LayerName } from '@/ui/primitives/LayerName';
import { MenuCheck, MenuIcon, MenuKeys, MenuPicture, MenuReason, MENU_REASON_LENGTH, MenuReasonTip } from '@/ui/primitives/menuParts';
import {
  MENU_GROUP_LABEL_CLASS, MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS,
  SUBMENU_PLACEMENT,
} from '@/ui/primitives/menuStyles';
import { SUBMENU_AIM_ROW_PROPS, useSubmenu } from '@/ui/primitives/useSubmenu';

import { useCanvasActions } from './CanvasActionsContext';
import { CANVAS_CONTEXT_COPY as COPY, canvasContextGroups, type CanvasContextIcon, type CanvasContextRow, type CanvasThing } from './canvasContextMenu';
import type { LayerPickerState } from './hooks/interactionTypes';
import { requestGuideEdit } from './overlay/guideEditRequest';
import { menuHasBrush, PhotoMenuBrush } from './PhotoMenuBrush';
import { PhotoMenuGradients } from './PhotoMenuGradients';

const ActualSize = createIcon('actual-size', [['path', { d: 'M2.75 5.25L4.75 4V12M11 5.25L13 4V12M8 6.25H8.01M8 9.75H8.01' }]]);
const LayerMask = createIcon('layer-mask', [['rect', { x: 1.75, y: 3, width: 12.5, height: 10, rx: 1.5 }], ['circle', { cx: 8, cy: 8, r: 2.75, ...SOLID }]]);

const ICONS: Record<CanvasContextIcon, ComponentType<LucideProps>> = {
  actual: ActualSize, arrange: BringToFront, ask: Sparkles, behind: PutBehind, canvas: Proportions, center: LocateFixed, copy: Copy, crop: Crop, delete: Trash2, deselect: X,
  duplicate: CopyPlus, fill: Bandage, fit: Maximize, group: Group, hide: EyeOff, invert: Contrast, layers: Layers, lock: Lock, mask: LayerMask,
  'flip-h': FlipHorizontal, 'flip-v': FlipVertical, 'rotate-left': RotateCcw, 'rotate-right': RotateCw,
  modify: SlidersHorizontal, new: Plus, outline: Spline, paste: ClipboardPaste, position: Scaling, refine: Feather, replace: ImagePlus, reselect: RotateCcw,
  rulers: Ruler, 'select-all': BoxSelect, snap: Magnet, subject: PersonStanding, text: Type, transform: TransformBox,
  scale: ScaleFrame, distort: DistortFrame, perspective: PerspectiveFrame,
};

function RowIcon({ icon, label }: { icon: CanvasContextIcon | undefined; label: string }) {
  // The hide rows turn into Show rows, and their icon with them.
  const Icon = icon === 'hide' && label.startsWith('Show') ? Eye : icon ? ICONS[icon] : null;
  return <MenuIcon>{Icon ? <Icon /> : null}</MenuIcon>;
}

function LayerPicture({ layer }: { layer: Layer }) {
  const thumbnail = useEditorStore((state) => state.layerThumbnails[layer.id]?.layer);
  if (thumbnail && layer.type === 'raster' && !layer.text) return <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail} />;
  const Icon = layer.text ? Type : layer.vector ? Shapes : layer.type === 'group' ? Folder : layer.type === 'adjustment' ? SlidersHorizontal : Layers;
  return <Icon className="h-4 w-4 text-secondary" />;
}

function layerKindLabel(layer: Layer): string {
  return layer.text ? COPY.kind.text : layer.vector ? COPY.kind.shape : layer.type === 'group' ? COPY.kind.group : layer.type === 'adjustment' ? COPY.kind.adjustment : COPY.kind.layer;
}

/** The menu's first line: a picture and the name of what the rows below act on. */
function ThingLine({ detail, id, name, picture }: { detail: string; id: string; name: ReactNode; picture: ReactNode }) {
  return (
    <DropdownMenu.Label className="flex min-h-8 items-center gap-2 px-2 py-1" id={id}>
      <MenuPicture>{picture}</MenuPicture>
      <span className="min-w-0 flex-1 truncate font-medium text-primary">{name}</span>
      <span className="numeric shrink-0 text-[11px] text-muted">{detail}</span>
    </DropdownMenu.Label>
  );
}

interface PhotoMenuProps {
  /** The open menu — where it hangs from and the layers under that point — or `null` when closed. */
  readonly picker: LayerPickerState | null;
  readonly layers: readonly Layer[];
  /** Focus returns here on every close: the opener is a gesture on the canvas, not a button that could hold focus. */
  readonly openerRef: RefObject<HTMLElement | null>;
  /** The commands the menu bar has registered, and word of a new registration. */
  readonly getCommands: () => readonly EditorCommandSource[];
  readonly subscribeCommands: (listener: () => void) => () => void;
  readonly onClose: () => void;
  readonly onSelectLayer: (layerId: string) => void;
  readonly onRunCommand: (command: EditorCommandSource, picker: LayerPickerState) => void;
}

interface BodyProps extends Omit<PhotoMenuProps, 'onClose' | 'picker'> {
  readonly labelId: string;
  /** Runs once the menu has left the page, for a surface that refuses to open over another. */
  readonly afterClose: (run: () => void) => void;
  /** False while the menu fades out. */
  readonly live: boolean;
  readonly picker: LayerPickerState;
}

function useMenuView({ getCommands, picker, subscribeCommands, thing }: Pick<BodyProps, 'getCommands' | 'picker' | 'subscribeCommands'> & { thing: CanvasThing }) {
  // A right-click that makes a layer current changes which commands can run; the menu bar registers them afterwards.
  const commands = useSyncExternalStore(subscribeCommands, getCommands);
  const document = useEditorStore((state) => state.document);
  const selectedCount = useEditorStore((state) => state.selectedLayerIds.length);
  const frame = useEditorStore((state) => state.activeTool === 'transform' ? state.toolOptions.transformMode ?? 'scale' : null);
  if (!document) return null;
  const { point } = picker;
  const layer = 'layerId' in thing ? findLayerById(document.layers, thing.layerId) : null;
  const guide = thing.kind === 'guide' ? document.guides.find((candidate) => candidate.id === thing.guideId) ?? null : null;
  const facts = {
    hasSelection: document.selection !== null,
    frame,
    inside: point !== undefined && point.x >= 0 && point.y >= 0 && point.x < document.width && point.y < document.height,
    locked: layer?.locked === true,
  };
  const { selection } = document;
  const heading = layer ? { detail: layerKindLabel(layer), name: <LayerName name={layer.name} />, picture: <LayerPicture layer={layer} /> }
    : guide ? { detail: COPY.position(guide.position), name: COPY.guide(guide.orientation), picture: guide.orientation === 'vertical' ? <SeparatorVertical className="h-4 w-4" /> : <SeparatorHorizontal className="h-4 w-4" /> }
      : thing.kind === 'selection' ? { detail: selection?.bounds ? COPY.size(selection.bounds.w, selection.bounds.h) : '', name: COPY.selection, picture: <BoxSelect className="h-4 w-4 text-secondary" /> }
        : thing.kind === 'layers' ? { detail: '', name: COPY.layerCount(selectedCount), picture: <Layers className="h-4 w-4 text-secondary" /> }
          : { detail: COPY.size(document.width, document.height), name: COPY.canvas, picture: <Proportions className="h-4 w-4 text-secondary" /> };
  return {
    editText: layer?.text && !layerHasLockedAncestry(document, layer) ? { documentId: document.id, layerId: layer.id } : null,
    groups: canvasContextGroups(commands, thing, facts), heading,
  };
}

function PhotoMenuBody({ afterClose, getCommands, labelId, layers, live, onRunCommand, onSelectLayer, openerRef, picker, subscribeCommands, thing }: BodyProps & { thing: CanvasThing }) {
  const actions = useCanvasActions();
  const tool = useEditorStore((state) => state.activeTool);
  const current = useMenuView({ getCommands, picker, subscribeCommands, thing });
  // The command a row ran changes the rows; a menu on its way out keeps the ones that were read.
  const lastRef = useRef(current);
  if (live && current) lastRef.current = current;
  const view = lastRef.current;
  if (!view) return null;

  const runAction = (action: 'edit-text' | 'edit-guide' | 'delete-guide' | TransformMode) => {
    openerRef.current?.focus({ preventScroll: true });
    if (action === 'scale' || action === 'distort' || action === 'perspective') { useEditorStore.getState().updateToolOptions({ transformMode: action }); return; }
    if (action === 'edit-text') { if (view.editText) actions?.editActiveTextOnCanvas?.(view.editText.documentId, view.editText.layerId); return; }
    if (thing.kind !== 'guide') return;
    if (action === 'edit-guide') afterClose(() => { requestGuideEdit(thing.guideId); });
    else useEditorStore.getState().deleteGuide(thing.guideId);
  };
  const others = picker.layerIds.some((id) => !('layerId' in thing) || id !== thing.layerId);
  /** `reasonAbove`: a run of rows refused for one reason says it once, on the first. */
  const row = (entry: CanvasContextRow, inSubmenu = false, reasonAbove?: string) => {
    if (entry.kind === 'submenu') {
      return (
        <MenuSubmenu icon={entry.icon} key={entry.label} label={entry.label}>
          {entry.groups.map((group, index) => (
            <Fragment key={group[0]?.command.id}>
              {index > 0 ? <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
              {group.map((child, at) => row(child, true, group[at - 1]?.command.disabledReason))}
            </Fragment>
          ))}
        </MenuSubmenu>
      );
    }
    if (entry.kind === 'command') {
      const { command } = entry;
      return (
        <MenuRow
          danger={entry.danger} icon={inSubmenu ? undefined : <RowIcon icon={entry.icon} label={entry.label} />} key={command.id} label={entry.label}
          onSelect={() => {
            openerRef.current?.focus({ preventScroll: true });
            onRunCommand(command, picker);
          }}
          reason={command.enabled ? null : command.disabledReason ?? ''} reasonShown={reasonAbove === undefined || reasonAbove !== command.disabledReason} shortcut={command.shortcut}
        />
      );
    }
    const { action } = entry;
    if (action === 'pick-layer') {
      return others ? (
        <MenuSubmenu icon={entry.icon} key={action} label={entry.label}>
          <LayerRows currentId={'layerId' in thing ? thing.layerId : null} ids={picker.layerIds} layers={layers} onSelectLayer={onSelectLayer} />
        </MenuSubmenu>
      ) : null;
    }
    if (action === 'edit-text' && !view.editText) return null;
    return <MenuRow danger={entry.danger} icon={<RowIcon icon={entry.icon} label={entry.label} />} key={action} label={entry.label} onSelect={() => runAction(action)} reason={null} />;
  };

  return (
    <>
      {menuHasBrush(tool) ? <><PhotoMenuBrush tool={tool} /><DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /></> : null}
      {tool === 'gradient' ? <><PhotoMenuGradients /><DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /></> : null}
      <ThingLine {...view.heading} id={labelId} />
      {view.groups.map((group) => {
        const rows = group.map((entry) => row(entry)).filter(Boolean);
        return rows.length > 0 ? (
          <Fragment key={group[0]?.label}>
            <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
            {rows}
          </Fragment>
        ) : null;
      })}
    </>
  );
}

function MenuRow({ danger, icon, label, onSelect, reason, reasonShown = true, shortcut }: {
  danger?: boolean; icon?: ReactNode; label: string; onSelect: () => void;
  /** Why the row cannot run; `''` when it cannot and says nothing, `null` when it can. */
  reason: string | null; reasonShown?: boolean; shortcut?: string;
}) {
  const refused = reason !== null;
  return (
    <MenuReasonTip reason={refused && (!reasonShown || reason.length > MENU_REASON_LENGTH) ? reason : null}>
      <DropdownMenu.Item
        {...SUBMENU_AIM_ROW_PROPS}
        {...(refused ? REFUSED_ROW_PROPS : {})}
        aria-label={reason ? `${label}, unavailable: ${reason}` : undefined}
        className={danger ? MENU_ROW_DANGER_CLASS : MENU_ROW_CLASS}
        onSelect={(event) => { if (refused) event.preventDefault(); else onSelect(); }}
        textValue={label}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {icon ? <span className={MENU_ROW_DIM_CLASS + (reason && reasonShown ? ' self-start' : '')}>{icon}</span> : null}
          <span className="min-w-0 flex-1">
            <span className={'block truncate ' + MENU_ROW_DIM_CLASS}>{label}</span>
            {reason && reasonShown ? <MenuReason>{reason}</MenuReason> : null}
          </span>
        </span>
        {shortcut ? <MenuKeys keys={shortcut} /> : null}
      </DropdownMenu.Item>
    </MenuReasonTip>
  );
}

function MenuSubmenu({ children, icon, label }: { children: ReactNode; icon: CanvasContextIcon; label: string }) {
  const submenu = useSubmenu();
  return (
    <DropdownMenu.Sub {...submenu.rootProps}>
      <DropdownMenu.SubTrigger {...SUBMENU_AIM_ROW_PROPS} className={MENU_ROW_CLASS} textValue={label}>
        <span className="flex min-w-0 flex-1 items-center gap-2"><RowIcon icon={icon} label={label} /><span className="min-w-0 truncate">{label}</span></span>
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent {...SUBMENU_PLACEMENT} {...submenu.contentProps} className={'min-w-[200px] ' + MENU_SURFACE_CLASS} data-gimpshop-focus-layer="true" data-layer-picker="true">
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

function LayerRows({ currentId, ids, layers, onSelectLayer }: { currentId: string | null; ids: readonly string[]; layers: readonly Layer[]; onSelectLayer: (layerId: string) => void }) {
  return ids.map((id) => {
    const layer = findLayerById(layers, id);
    return layer ? (
      <DropdownMenu.Item {...SUBMENU_AIM_ROW_PROPS} aria-label={`${layer.name} ${layerKindLabel(layer)}`} className={MENU_ROW_CLASS} key={id} onSelect={() => onSelectLayer(id)} textValue={layer.name}>
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <MenuPicture><LayerPicture layer={layer} /></MenuPicture>
          <LayerName name={layer.name} />
        </span>
        {id === currentId ? <MenuCheck on /> : <span className="shrink-0 text-[11px] text-muted">{layerKindLabel(layer)}</span>}
      </DropdownMenu.Item>
    ) : null;
  });
}

/**
 * The photo's right-click menu: what is under the pointer, by name, and the rows that fit it. Ask's "Pick Layer…"
 * opens the same menu with the layers alone.
 *
 * It hangs from an element of no size parked at the pointer, so Radix's menu supplies the keys, focus and placement.
 * Its real `role="menu"` is also what keeps the canvas key bindings out (`isEditableTarget`, `src/lib/shell/keymap.ts`).
 */
export const PhotoMenu = memo(function PhotoMenu({ onClose, picker, ...rest }: PhotoMenuProps) {
  const labelId = useId();
  // The last menu keeps its rows and place while it fades out.
  const [shown, setShown] = useState(picker);
  if (picker && picker !== shown) setShown(picker);
  const thing = shown?.point?.thing;
  const openRef = useRef(false);
  openRef.current = picker !== null;
  const afterCloseRef = useRef<(() => void) | null>(null);
  if (picker) afterCloseRef.current = null;

  return (
    <DropdownMenu.Root modal={false} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }} open={picker !== null}>
      <DropdownMenu.Trigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-0 w-0"
          data-layer-picker-anchor="true"
          style={{ left: shown?.x ?? 0, top: shown?.y ?? 0 }}
          tabIndex={-1}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          // Radix would name the menu after its trigger, which is the invisible anchor.
          aria-labelledby={labelId}
          {...MENU_PLACEMENT}
          className={'min-w-[232px] ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true"
          data-layer-picker="true"
          // A second right-click elsewhere opens a fresh menu there, not the old one moved with its submenu open.
          key={shown ? `${shown.x},${shown.y}` : 'none'}
          onCloseAutoFocus={(event) => {
            // The anchor cannot hold focus, so it goes back to the canvas, unless the chosen row has already
            // placed it: Ask focuses its composer, Edit Text its field.
            event.preventDefault();
            // A second right-click has already opened the next menu, which would close on losing focus.
            if (openRef.current) return;
            const active = globalThis.document.activeElement;
            if (!active || active === globalThis.document.body || active.closest('[data-layer-picker]')) rest.openerRef.current?.focus({ preventScroll: true });
            const run = afterCloseRef.current;
            afterCloseRef.current = null;
            run?.();
          }}
          // React bubbles these to the canvas, which would close the menu and start a tool.
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
          side="bottom"
          sideOffset={0}
        >
          {shown && thing ? <PhotoMenuBody {...rest} afterClose={(run) => { afterCloseRef.current = run; }} labelId={labelId} live={picker !== null} picker={shown} thing={thing} /> : null}
          {shown && !thing ? (
            <>
              <DropdownMenu.Label className={MENU_GROUP_LABEL_CLASS} id={labelId}>{COPY.layers}</DropdownMenu.Label>
              <LayerRows currentId={null} ids={shown.layerIds} layers={rest.layers} onSelectLayer={rest.onSelectLayer} />
            </>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
});
