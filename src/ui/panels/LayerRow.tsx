import { createContext, memo, useContext, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { clsx } from 'clsx';
import { ChevronDown, ChevronRight, CornerDownRight, Eye, EyeOff, Folder, FolderOpen, Image as ImageIcon, Plus, Type } from 'lucide-react';
import { SlidersHorizontal } from '@/ui/icons/startupIcons';
import { Shapes } from '@/ui/icons/toolIcons';
import { LAYER_MASK_TARGET_COPY } from '@/lib/layer/layerMaskActions';
import { layerRowMetaText } from '@/lib/layer/layerMeta';
import { layerRowMetaTooltip, layerTargetActionMeta, layerVisibilityActionMeta } from '@/lib/layer/layerPanelMeta';
import type { Document } from '@/model/Document';
import { type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useLiveLayerOpacity } from '@/state/effectPreviewDocument';
import type { LayerDropPosition } from '@/model/EditorValueTypes';
import { Tooltip } from '@/ui/primitives';
import { LayerName } from '@/ui/primitives/LayerName';
import { dropdownItemDisabledMeta } from '@/ui/primitives/dropdownMeta';
import { MenuKeys, MENU_REASON_LENGTH, MenuReasonTip } from '@/ui/primitives/menuParts';
import { MENU_PLACEMENT, SUBMENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS } from '@/ui/primitives/menuStyles';
import { useSubmenu } from '@/ui/primitives/useSubmenu';
import { type LayerRowCell } from './layerRowKeys';
import { rowLock } from './LayerRowLock';
import { LayerRowActions, LayerRowMask, ROW_ACTION_PX, ROW_TILE_CLASS, ROW_TILE_TARGET_CLASS, type LayerRowHandlers } from './LayerRowParts';
import { LayerContextMenuLabel, layerMenuGlyphsFor, useLayerMenuGlyphs, type LayerMenuGlyph } from './LayerContextMenuLabel';
import { altKeyName } from '@/lib/shell/shortcutLabels';
import { ownsLayerMaskReviewMenuClose } from '@/ui/dialogs/layerMaskReviewStore';
import { LAYER_HIDE_UNDO_PX } from './LayerHideUndoButton';
import { revealLayerStyles } from './layerStyleReveal';
import { LayerRowPicture } from './LayerRowPicture';
import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { LAYER_MASK_MENU_LABEL, REORDER_UNDER_FILTER_REFUSAL, type LayerContextMenuItem, layerColorByValue, layerContextMenuItems } from './layerContextMenuItems';

/** Where a top-level row's thumbnail starts: the row's `px-2`, the 22px eye track and a 6px gutter. */
const ROW_TILE_START_PX = 36;
/** One tree level. The eye stays in its column; the thumbnail and name step in. */
const ROW_INDENT_PX = 12;
const ROW_INDENT_LEVELS = 3;
const rowIndent = (depth: number): number => Math.min(depth, ROW_INDENT_LEVELS) * ROW_INDENT_PX;
/** The plate that says what a drop or press will do, drawn where the pointer is. */
export const DROP_WORDS_CLASS = 'pointer-events-none absolute z-20 w-max truncate rounded bg-action px-1.5 text-[11px] font-medium leading-[18px] text-on-action';
/** Where a group's name and gray line start, past the chevron that hangs in the gutter: level with its children's names. */
const GROUP_META_INSET_PX = 14;

/**
 * Builds the 78-item context menu only once Radix mounts the content.
 *
 * `layerContextMenuItems` used to be called inline as a prop of the entries element,
 * which meant every layer row built (and threw away) the whole menu on every
 * render of the panel — an unopened menu per row, per keystroke in the layer
 * search box. Moving the call into a component that lives *inside*
 * `ContextMenu.Content` makes it lazy: the JSX element is created cheaply, but
 * the function body runs only when the menu actually opens.
 */

export interface LayerRowMenuContextValue {
  document: Document;
  hasSelection: boolean;
  onContextAction: (layer: Layer, action: string) => void;
  selectedLayerCount: number;
  selectedLayerIds: ReadonlySet<string>;
}

export const LayerRowMenuContext = createContext<LayerRowMenuContextValue | null>(null);

/** `maskOnly`: opened on the mask thumbnail, so it lists what the Masks submenu does. */
function LayerContextMenuBody({ layer, maskOnly }: { layer: Layer; maskOnly: boolean }) {
  const maskClipboard = useEditorStore(state => state.maskClipboard);
  const styleClipboard = useEditorStore(state => state.layerStyleClipboard);
  const context = useContext(LayerRowMenuContext);
  if (!context) return null;
  const { document, hasSelection, onContextAction, selectedLayerCount, selectedLayerIds } = context;
  const items = layerContextMenuItems(document, layer, hasSelection, selectedLayerIds.has(layer.id), selectedLayerCount, Boolean(maskClipboard), Boolean(styleClipboard), selectedLayerIds);
  return (
    <LayerContextMenuEntries
      items={maskOnly ? items.find((item) => item.label === LAYER_MASK_MENU_LABEL)?.children ?? items : items}
      layer={layer}
      onContextAction={onContextAction}
    />
  );
}

function LayerContextMenuEntries({
  items,
  layer,
  onContextAction,
}: {
  items: LayerContextMenuItem[];
  layer: Layer;
  onContextAction: (layer: Layer, action: string) => void;
}) {
  const ticks = items.some((item) => item.checked !== undefined);
  useLayerMenuGlyphs();
  const glyphOf = layerMenuGlyphsFor(items);
  return items.map((item, index) => {
    if (item.label === '-') {
      return <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} key={'separator-' + index.toString()} />;
    }

    const key = item.label + '-' + index.toString();
    if (item.children?.length && !item.disabled) {
      return <LayerContextSubmenu glyphOf={glyphOf} item={item} key={key} layer={layer} onContextAction={onContextAction} ticks={ticks} />;
    }

    const disabledMeta = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason);
    const refused = disabledMeta.reasonLabel !== null;
    const checkable = item.checked !== undefined;

    return (
      <MenuReasonTip key={key} reason={(disabledMeta.reasonLabel?.length ?? 0) > MENU_REASON_LENGTH ? disabledMeta.reasonLabel : null}>
        <ContextMenu.Item
          aria-checked={item.checked}
          aria-haspopup={item.children?.length ? 'menu' : undefined}
          aria-label={disabledMeta.ariaLabel}
          className={item.tone === 'danger' ? MENU_ROW_DANGER_CLASS : MENU_ROW_CLASS}
          data-tone={item.tone}
          disabled={item.disabled && !refused}
          onSelect={(event) => {
            if (refused) event.preventDefault();
            else if (item.action && !item.checked) onContextAction(layer, item.action);
          }}
          // Every checkable row here is one choice out of a set: a color label, or an adjustment's scope.
          role={checkable ? 'menuitemradio' : 'menuitem'}
          {...(refused ? REFUSED_ROW_PROPS : {})}
        >
          <LayerContextMenuLabel glyphOf={glyphOf} item={item} reason={disabledMeta.reasonLabel} ticks={ticks} />
          {item.children?.length
            ? <ChevronRight aria-hidden="true" className={clsx('h-3.5 w-3.5 shrink-0 text-muted', refused && 'self-start')} />
            : item.shortcut ? <span className={refused ? 'self-start' : undefined}><MenuKeys keys={item.shortcut} /></span> : null}
        </ContextMenu.Item>
      </MenuReasonTip>
    );
  });
}

function LayerContextSubmenu({ glyphOf, item, layer, onContextAction, ticks }: {
  glyphOf: LayerMenuGlyph | null;
  ticks: boolean;
  item: LayerContextMenuItem;
  layer: Layer;
  onContextAction: (layer: Layer, action: string) => void;
}) {
  const submenu = useSubmenu();
  return (
    <ContextMenu.Sub {...submenu.rootProps}>
      <ContextMenu.SubTrigger className={MENU_ROW_CLASS}>
        <LayerContextMenuLabel glyphOf={glyphOf} item={item} ticks={ticks} />
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent
          {...SUBMENU_PLACEMENT}
          {...submenu.contentProps}
          className={'min-w-[220px] ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true"
        >
          <LayerContextMenuEntries items={item.children ?? []} layer={layer} onContextAction={onContextAction} />
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  );
}

/**
 * Plain values only, so `memo` skips every row an action does not touch: a
 * layer click re-renders the row that lost the selection and the one that
 * gained it. Anything derived from the whole document (depth, group child
 * count, blocking group, clipping base) is resolved by the panel per row;
 * passing the document or the tree index would change every row's props on
 * every edit. The context menu reads the document through LayerRowMenuContext
 * when it opens.
 */
interface LayerRowProps {
  active: boolean;
  /** Selection size when this row is selected inside a multi-selection, else 0. */
  batchVisibilityCount: number;
  /** The hidden ancestor group that keeps this visible layer from drawing, else null. */
  blockingGroupName: string | null;
  lockedGroupName: string | null;
  canDrag: boolean;
  clippingBaseName: string | null;
  depth: number;
  dragging: boolean;
  /** Depth the dropped layer will have, for the line's start; 0 while no line is drawn here. */
  dropDepth: number;
  /** First or last in the list, where a plate centered on the line would hang outside it. */
  dropEdge: 'first' | 'last' | null;
  /** The drop would put the layers in this group. */
  dropGroup: boolean;
  dropRefused: boolean;
  /** What the drop or press would do, said on the plate; '' while nothing is over this row. */
  dropWords: string;
  /** The drop makes a copy (Alt), so the plate carries a plus. */
  dropCopies: boolean;
  dropIndicator: LayerDropPosition | null;
  /** Layers this row's Undo would show again, else 0. */
  hideUndoCount: number;
  /** The lock a lock being dragged across this row will give it, else null. */
  lockPreview: boolean | null;
  /** The visibility an eye being dragged across this row will give it, else null. */
  eyePreview: boolean | null;
  focusable: boolean;
  forceExpanded: boolean;
  groupChildCount: number | undefined;
  handlers: LayerRowHandlers;
  /** The row above, or below, is selected with this one. */
  joinsAbove: boolean;
  joinsBelow: boolean;
  /** Just made or dropped here: one light, then nothing. */
  landed: boolean;
  layer: Layer;
  matchedSearch: boolean;
  renaming: boolean;
  selected: boolean;
  /** Every other layer is hidden for this one. */
  soloed: boolean;
  /** A drag is holding this closed group open. */
  springOpen: boolean;
  thumbnailLayer: string | undefined;
  thumbnailMask: string | undefined;
  maskActive: boolean;
  pixelActive: boolean;
}

/**
 * The rename input. It owns the draft so typing re-renders only this field;
 * each keystroke still reports the draft to the panel, which commits it.
 */
function LayerRenameField({ handlers, layer }: { handlers: LayerRowHandlers; layer: Layer }) {
  const [value, setValue] = useState(layer.name);
  return (
    <input
      // The field replaces the row's name cell, so the layer name that
      // would otherwise name it is gone from the DOM while it is open.
      // Same string the rename trigger builds, so the name a user hears
      // before and during the rename is the same.
      aria-label={'Rename ' + layer.name}
      autoFocus
      className="focus-ring h-5 w-full rounded bg-control-fill ring-1 ring-inset ring-accent px-1.5 text-[12px] text-primary"
      dir="auto"
      onBlur={() => handlers.onRenameCommit(layer.id)}
      onChange={(event) => {
        const next = event.currentTarget.value;
        setValue(next);
        handlers.onRenameValueChange(next);
      }}
      onClick={(event) => event.stopPropagation()}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => handlers.onRenameKeyDown(layer, event)}
      onPointerDown={(event) => event.stopPropagation()}
      value={value}
    />
  );
}

/** A name that shows whole needs no bubble, which would lie over the row's eye and thumbnail. */
function nameIsCut(name: HTMLElement | null): boolean {
  return [...name?.querySelectorAll<HTMLElement>('.truncate') ?? []].some((part) => part.scrollWidth > part.clientWidth);
}

export const LayerRow = memo(function LayerRow({
  active,
  batchVisibilityCount,
  blockingGroupName,
  canDrag,
  clippingBaseName,
  depth,
  dragging,
  dropCopies,
  dropDepth,
  dropEdge,
  dropGroup,
  dropIndicator,
  dropRefused,
  dropWords,
  eyePreview,
  focusable,
  forceExpanded,
  groupChildCount,
  handlers,
  hideUndoCount,
  joinsAbove,
  joinsBelow,
  landed,
  layer: settledLayer,
  lockedGroupName,
  lockPreview,
  matchedSearch,
  renaming,
  selected,
  soloed,
  springOpen,
  thumbnailLayer,
  thumbnailMask,
  maskActive,
  pixelActive,
}: LayerRowProps) {
  const liveOpacity = useLiveLayerOpacity(settledLayer.id);
  const layer = liveOpacity === null ? settledLayer : { ...settledLayer, opacity: liveOpacity };
  const shownVisible = eyePreview ?? layer.visible;
  const VisibilityIcon = shownVisible ? Eye : EyeOff;
  // The width the name gives up for a lock or solo that is on; the rest of the actions only show on hover.
  const lock = rowLock(lockPreview === null ? layer : { ...layer, locked: lockPreview }, lockedGroupName);
  const hoverableActionsPx = soloed ? 2 * ROW_ACTION_PX : lock ? ROW_ACTION_PX : 0;
  // In rem, as the buttons are: they grow with the browser's text size.
  const pinnedActionsRem = (hoverableActionsPx + (layer.styles.length > 0 ? ROW_ACTION_PX : 0)) / 16;
  const pinnedActionsWidth = hideUndoCount > 0 ? `calc(${String(pinnedActionsRem)}rem + ${String(LAYER_HIDE_UNDO_PX)}px)` : `${String(pinnedActionsRem)}rem`;
  const deleteLabel = batchVisibilityCount > 1 ? 'Delete ' + batchVisibilityCount.toString() + ' selected layers' : 'Delete ' + layer.name;
  const groupHasChildren = (groupChildCount ?? 0) > 0;
  const groupVisuallyExpanded = groupHasChildren && (forceExpanded || springOpen || !layer.collapsed);
  const FolderIcon = groupVisuallyExpanded ? FolderOpen : Folder;
  const LayerKindGlyph = layer.type === 'adjustment' ? SlidersHorizontal : layer.vector ? Shapes : ImageIcon;
  const Chevron = groupVisuallyExpanded ? ChevronDown : ChevronRight;
  const colorLabel = layerColorByValue.get(layer.colorLabel);
  // The compositor skips a hidden or zero-opacity group entry whole, so an open
  // eye on one of its descendants promises pixels that are never drawn. The
  // closed-eye case already reads correctly, so only an open eye is annotated.
  const blockedByGroup = layer.visible && blockingGroupName !== null;
  const rowMeta = layerRowMetaText(layer, groupChildCount, { allowEmpty: true, blockedByGroup, omitDefaults: true, omitLabeledColor: true, sayUnlessNamed: layer.name });
  // The name stays the row's name; what the eye, padlock and gray line show is its description.
  const rowDescription = [
    layer.visible ? '' : 'Hidden',
    lock === 'layer' ? 'Locked' : lock === 'group' ? 'Locked with ' + (lockedGroupName ?? '') : lock ? 'Transparent pixels locked' : '',
    layer.hasMask && !layer.maskLinked ? 'Mask unlinked' : '',
    layerRowMetaText(layer, groupChildCount, { allowEmpty: true, blockedByGroup, omitDefaults: true, omitIconWords: false }),
  ].filter(Boolean).join(' · ');
  const rowMetaTooltip = layerRowMetaTooltip(layer, groupChildCount, { blockedByGroup });
  const visibilityMeta = layerVisibilityActionMeta(layer, { blockedByGroupName: blockedByGroup ? blockingGroupName : null });
  const batchVisibilityMeta = batchVisibilityCount > 1
    ? {
        ariaLabel: (layer.visible ? 'Hide ' : 'Show ') + batchVisibilityCount.toString() + ' selected layers',
        tooltip: (layer.visible ? 'Hide ' : 'Show ') + batchVisibilityCount.toString() + ' selected layers',
      }
    : visibilityMeta;
  const targetMeta = layerTargetActionMeta(layer, pixelActive);
  const [maskMenu, setMaskMenu] = useState(false);
  const nameRef = useRef<HTMLButtonElement>(null);
  const [nameTooltip, setNameTooltip] = useState(false);
  const editTargetLabel = maskActive ? LAYER_MASK_TARGET_COPY.editingMask
    // Only a masked layer has two things to paint on; elsewhere the word would repeat the selection.
    : pixelActive && layer.hasMask && layer.type === 'raster' ? LAYER_MASK_TARGET_COPY.editingPixels : null;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          aria-label={layer.name}
          aria-description={rowDescription || undefined}
          aria-expanded={layer.type === 'group' && groupHasChildren ? groupVisuallyExpanded : undefined}
          aria-level={depth + 1}
          aria-selected={selected}
          className={clsx(
            // The mask and lock tracks are `auto`, not fixed. Both cells are always rendered, because the row
            // is a treegrid row and its cell count must stay constant — but MOST layers have neither a mask
            // nor a lock, and fixed 34px/18px tracks reserved 52px of a 288px panel for two indicators that
            // are usually absent. That is a quarter of the dock spent on nothing, while every layer name in
            // the shipped screenshots truncates to about ten characters. `auto` collapses an empty cell to
            // zero width and hands it to the name, which is the row's actual content.
            //
            // `group` is load-bearing for the rename button below — do not remove it.
            'group focus-ring relative isolate grid min-h-10 grid-cols-[1.375rem_auto_auto_minmax(0,1fr)_auto] items-center px-2 py-0.5 text-left ',
            'transition-[color,background-color] duration-150 ease-pro hover:bg-hover',
            // Inset washes preserve the name track's width while separating selected rows.
            // One selection wash (`bg-accent-surface`) on the active row; the other selected rows sit one step quieter.
            // `before:absolute` is load-bearing: any `before:` utility gives the row a real `::before` box
            // (`content: var(--tw-content)`), and only the dark themes position it (index.css). In Light it
            // was an in-flow grid item that took the eye track and pushed the thumbnail over the name.
            active && 'layer-row-active bg-accent-surface text-primary before:pointer-events-none before:absolute before:!bg-accent-surface',
            selected && !active && 'layer-row-selected bg-active text-primary before:pointer-events-none before:absolute before:!bg-hover',
            // Neighbours in one selection share one wash, with no gap or corner between them.
            joinsAbove && 'before:!top-0 before:!rounded-t-none',
            joinsBelow && 'before:!bottom-0 before:!rounded-b-none',
            dragging && 'opacity-45',
            // The plate hangs over the next row, which is painted later.
            dropWords && 'z-20',
            landed && 'mo-glow',
          )}
          style={{ scrollSnapAlign: 'start' }}
          data-layer-id={layer.id}
          data-layer-name={layer.name}
          draggable={canDrag}
          onClick={(event) => handlers.onSelect(layer, event)}
          onContextMenu={(event) => {
            setMaskMenu(event.target instanceof Element && event.target.closest('[data-layer-cell="mask"]') !== null);
            handlers.onContextOpen(layer);
          }}
          onDragEnd={handlers.onDragEnd}
          onDragOver={(event) => handlers.onDragOver(layer, event)}
          onDragStart={(event) => handlers.onDragStart(layer, event)}
          onDrop={(event) => handlers.onDrop(layer, event)}
          onKeyDown={(event) => handlers.onKeyDown(layer, event)}
          role="row"
          // The list is one Tab stop: this row. Its controls are reached with Right Arrow (layerRowKeys).
          tabIndex={focusable ? 0 : -1}
          title={canDrag ? undefined : REORDER_UNDER_FILTER_REFUSAL}
        >
          {colorLabel?.color ? (
            <span
              aria-label={'Color label ' + colorLabel.label}
              // `left-1`, not `left-0`: the active row's accent marker is painted
              // by the row's own `inset_3px` box-shadow at the same left edge, so
              // a flush 4px stripe covered it completely and a Gray-labelled
              // active row read `#8b8b96` where it should read accent — two
              // meanings over four pixels, and the newer one lost. Offset by 4px
              // the active row reads accent-then-colour and a resting row reads
              // colour with a gutter; the row's `px-2` reserves 8px, so the
              // stripe still clears the eye column. `rounded`, because it is no
              // longer flush with the row's edge.
              className="pointer-events-none absolute bottom-1.5 left-1 top-1.5 w-1 rounded"
              role="img"
              style={{ backgroundColor: colorLabel.color }}
            />
          ) : null}
          {Array.from({ length: Math.min(depth, ROW_INDENT_LEVELS) }, (_, level) => (
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-[var(--text-muted)] opacity-40" data-layer-indent-guide="" key={level}
              style={{ left: ROW_TILE_START_PX + rowIndent(level) + ROW_INDENT_PX / 2 }} />
          ))}
          {dropGroup ? (
            <span className={clsx('pointer-events-none absolute inset-x-1 inset-y-0.5 rounded bg-accent-veil', dropIndicator === 'inside' && 'ring-2 ring-inset ring-accent')}
              data-layer-drop-group="" />
          ) : null}
          {dropIndicator ? (
            <span
              data-layer-drop-indicator={dropIndicator}
              className={clsx(
                'pointer-events-none absolute',
                dropIndicator !== 'inside' && 'left-1 right-1 z-20 h-[2px] rounded-full bg-accent',
                dropIndicator === 'above' && 'top-0',
                dropIndicator === 'below' && 'bottom-0',
              )}
              // Beside a nested row the layer lands in that row's group, so the line starts at the nested thumbnail.
              style={dropIndicator !== 'inside' && dropDepth > 0 ? { left: ROW_TILE_START_PX + rowIndent(dropDepth) } : undefined}
            />
          ) : null}
          {dropWords ? (
            <span
              aria-hidden="true"
              className={clsx(
                DROP_WORDS_CLASS, 'right-1 flex items-center gap-1', dropRefused ? 'max-w-[90%]' : 'max-w-[60%]',
                dropRefused && '!bg-warn-surface !text-primary ring-1 ring-inset ring-warn',
                // On the line; inside the row at the list's ends, where hanging out would make a list that fits scroll.
                dropRefused || dropIndicator === 'inside' ? 'top-1/2 -translate-y-1/2'
                  : dropIndicator === 'above' ? (dropEdge === 'first' ? 'top-0' : 'top-px -translate-y-1/2')
                  : dropEdge === 'last' ? 'bottom-0' : 'bottom-px translate-y-1/2',
              )}
              data-layer-drop-words=""
            >
              {dropCopies ? <Plus aria-hidden="true" className="h-3 w-3 shrink-0" data-layer-drop-copy="" strokeWidth={2.5} /> : null}
              <span className="truncate">{dropWords}</span>
            </span>
          ) : null}
          <span className="grid place-items-center" role="gridcell">
            <Tooltip content={batchVisibilityMeta.tooltip} side="left">
              <button
                className={clsx(
                  'btn btn-ghost focus-ring mo-press grid h-6 w-6 place-items-center rounded transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary',
                  // State on the glyph, never on label text: `--text-muted` clears
                  // the 3:1 WCAG asks of an icon and stays below the 4.5:1 it asks
                  // of a sentence.
                  blockedByGroup ? 'text-muted' : 'text-secondary',
                )}
                aria-label={batchVisibilityMeta.ariaLabel}
                data-layer-cell={'visibility' satisfies LayerRowCell}
                onClick={(event: MouseEvent<HTMLButtonElement>) => {
                  event.stopPropagation();
                  handlers.onToggleVisibility(layer, event.altKey, event.currentTarget);
                }}
                onPointerDown={(event) => handlers.onEyePointerDown(layer, event)}
                tabIndex={-1}
                type="button"
              >
                <VisibilityIcon aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </span>
          <span className="grid place-items-center" role="gridcell" style={{ paddingLeft: ROW_TILE_START_PX - 30 + rowIndent(depth) }}>
            <Tooltip content={targetMeta.tooltip} side="left">
              <button
                aria-label={targetMeta.ariaLabel}
                data-layer-cell={'pixels' satisfies LayerRowCell}
                className={clsx(
                  ROW_TILE_CLASS,
                  thumbnailLayer && layer.type !== 'group' && !layer.text ? 'after:hidden' : 'bg-control-fill',
                  pixelActive && layer.hasMask && ROW_TILE_TARGET_CLASS,
                  // Hidden layers read as off: the eye alone was too quiet a signal.
                  !shownVisible && 'opacity-dim',
                )}
                onClick={(event) => {
                  event.stopPropagation();
                  handlers.onSelectPixels(layer, event);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  handlers.onThumbnailDoubleClick(layer, event);
                }}
                onPointerDown={(event) => handlers.onThumbnailPointerDown(layer, event)}
                tabIndex={-1}
                type="button"
              >
                {layer.type === 'group' ? (
                  <FolderIcon aria-hidden="true" className="h-4 w-4 text-accent-hover" />
                ) : layer.text ? (
                  // A caption shrunk to 32px is an invisible speck, so live text says what it is.
                  <Type aria-hidden="true" className="h-4 w-4 text-primary" />
                ) : thumbnailLayer ? (
                  <>
                    <LayerRowPicture layer={settledLayer} src={thumbnailLayer} />
                    {layer.vector ? (
                      <span aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 z-10 grid h-3.5 w-3.5 place-items-center rounded-tl bg-elevated text-primary">
                        <Shapes className="h-2.5 w-2.5" />
                      </span>
                    ) : null}
                  </>
                ) : (
                  // A neutral kind glyph, not ImagePlus: an "add image" glyph on a row read as an action.
                  <LayerKindGlyph aria-hidden="true" className="h-4 w-4 text-secondary" />
                )}
              </button>
            </Tooltip>
          </span>
          <LayerRowMask handlers={handlers} layer={layer} maskActive={maskActive} thumbnail={thumbnailMask} />
          <div
            className={clsx('min-w-0 pl-1.5', !shownVisible && 'opacity-dim',
              // The actions lie over the name's end; the name fades out under them instead of moving.
              !renaming && !dragging && hideUndoCount === 0 && '[@media(pointer:fine)]:group-hover:[mask-image:linear-gradient(to_left,transparent_var(--row-fade),black_calc(var(--row-fade)+16px))]')}
            role="gridcell"
            style={{ '--row-fade': `${String(hideUndoCount > 0 ? 0 : (ROW_ACTION_PX * 2 - hoverableActionsPx) / 16)}rem` } as CSSProperties}
          >
            {renaming ? (
              <LayerRenameField handlers={handlers} layer={layer} />
            ) : (
              <div className="relative flex min-w-0 items-center gap-1">
                {layer.clipToBelow ? (
                  <Tooltip content={'Clipped to ' + (clippingBaseName ?? 'the sibling below')} side="left">
                    <span
                      aria-label={'Clipped to ' + (clippingBaseName ?? 'the sibling below')}
                      className="grid h-5 w-3.5 shrink-0 place-items-center text-accent-hover"
                      role="img"
                    >
                      <CornerDownRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </span>
                  </Tooltip>
                ) : null}
                {/*
                  UX9 G4 class 2: the collapse chevron shipped 20x20, under the 24px target floor,
                  and the census counted it `unspaced` on every desktop context. 24 is the floor it
                  takes; 44 is not available here, because the chevron sits inside the name cell of
                  a 288px dock and a 44px square would spend a quarter of the row's name width on a
                  coarse pointer. The whole 48px row is already the touch target that selects the
                  layer, and the chevron only toggles the group's disclosure.
                */}
                {layer.type === 'group' && groupHasChildren && !forceExpanded ? (
                  // Hangs in the gutter: in the flow it pushed a group's name further right than its children's names,
                  // and its 24px made group rows taller than the rest. Beside a mask's active ring it yields 4 px.
                  <span className={clsx('relative z-10 -my-0.5 shrink-0', layer.hasMask ? '-ml-1 -mr-1.5' : '-ml-2 -mr-2.5')}>
                  <Tooltip content={(groupVisuallyExpanded ? 'Collapse group' : 'Expand group') + ' (' + altKeyName() + '-click: all groups)'} side="left">
                    <button
                      aria-label={groupVisuallyExpanded ? 'Collapse group' : 'Expand group'}
                      // UX9 G4 class 2: 20x20 -> 24. See the note above this Tooltip.
                      className={BUTTON_ICON_SMALL}
                      onClick={(event) => {
                        event.stopPropagation();
                        handlers.onToggleCollapse(layer, event.altKey);
                      }}
                      tabIndex={-1}
                      type="button"
                    >
                      <Chevron aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                  </span>
                ) : null}
                <Tooltip content={layer.name} onOpenChange={(open) => setNameTooltip(open && nameIsCut(nameRef.current))} open={nameTooltip} side="left">
                  <button
                    ref={nameRef}
                    aria-label={layer.name}
                    aria-current={active ? 'true' : undefined}
                    data-layer-name-button=""
                    className={clsx(
                      'focus-ring min-h-5 min-w-0 flex-1 rounded px-1 text-left text-[12px] font-medium leading-5 [@media(pointer:coarse)]:min-h-6 [@media(pointer:coarse)]:leading-6',
                      matchedSearch ? 'text-accent-hover' : 'text-primary',
                    )}
                    onClick={(event) => {
                      event.stopPropagation();
                      handlers.onSelect(layer, event);
                    }}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      handlers.onRenameStart(layer);
                    }}
                    onPointerDown={(event) => handlers.onNamePointerDown(layer, event)}
                    onKeyDown={(event) => {
                      if (event.key === 'F2') {
                        event.preventDefault();
                        event.stopPropagation();
                        handlers.onRenameStart(layer);
                      } else if (
                        (event.key === 'Delete' || event.key === 'Backspace')
                        && !event.metaKey
                        && !event.ctrlKey
                        && !event.altKey
                        && !event.shiftKey
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat) handlers.onDeleteRequest(layer);
                      }
                    }}
                    tabIndex={-1}
                    type="button"
                  >
                    <LayerName name={layer.name} />
                  </button>
                </Tooltip>
              </div>
            )}
            {editTargetLabel || rowMeta ? <Tooltip content={rowMetaTooltip} side="left">
              {/*
                `text-muted` composites to 2.69:1 on an active row's
                `bg-accent-muted` and 3.09:1 on a multi-selected row's
                `bg-active`, at 10px. Active and selected rows inherit the row's
                own `text-primary` (7.21 on `bg-accent-muted`, 8.28 on
                `bg-active`); a resting row takes `text-secondary` (6.24 on
                panel, 5.11 on hover).
              */}
              <div style={layer.type === 'group' && groupHasChildren && !forceExpanded ? { paddingLeft: GROUP_META_INSET_PX + (layer.hasMask ? 4 : 0) } : undefined}
                className={clsx('truncate pl-1 text-[11px] leading-[14px]', !active && !selected && 'text-secondary')}>
                {editTargetLabel ? (
                  <><span className="font-medium">{editTargetLabel}</span>{rowMeta ? <span aria-hidden="true">{' · '}</span> : null}</>
                ) : null}
                {rowMeta}
              </div>
            </Tooltip> : null}
          </div>
          <span className="block" role="gridcell" style={{ width: pinnedActionsWidth }}>
            {/* Laid over the row's end, never in it: a lock or solo that is on stays in the place it is pressed. */}
            {renaming ? null : (
              <LayerRowActions
                deleteLabel={deleteLabel}
                dragging={dragging}
                handlers={handlers}
                hideUndoCount={hideUndoCount}
                layer={layer}
                lockedGroupName={lockedGroupName}
                lockPreview={lockPreview}
                onEditStyles={() => {
                  const state = useEditorStore.getState();
                  if (state.activeLayerId !== layer.id) state.setActiveLayer(layer.id);
                  revealLayerStyles(layer.id);
                }}
                showsLock={lock !== null}
                soloed={soloed}
              />
            )}
          </span>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          {...MENU_PLACEMENT}
          className={'min-w-[220px] ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            if (ownsLayerMaskReviewMenuClose(event.target) || handlers.onContextMenuCloseAutoFocus()) event.preventDefault();
          }}
        >
          <LayerContextMenuBody layer={layer} maskOnly={maskMenu && layer.hasMask} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
});
