import { useMemo, useRef, useState, type ReactElement } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter,
  AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, BoxSelect, ChevronDown, Frame, Layers, type LucideIcon,
} from 'lucide-react';

import { arrangeRefusal, arrangeUnits, sharedSide, type LayerArrangeKind, type LayerArrangeReference } from '@/lib/layer/layerArrange';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useEditorStore } from '@/state/editorStore';
import { arrangeSelectedLayers, sizeEachLayer } from '@/state/layerSetTransform';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { AlignLayers } from '@/ui/icons/glyphs/layer';
import { Separator, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { POPOVER_COLLISION_PADDING } from '@/ui/primitives/menuStyles';

import { moveArrangeCopy as COPY } from './moveArrangeCopy';
import { GHOST_OPTION_BUTTON_CLASS } from './toolOptionsBarCopy';

const ICONS: Record<LayerArrangeKind, LucideIcon> = {
  left: AlignStartVertical,
  'horizontal-center': AlignCenterVertical,
  right: AlignEndVertical,
  top: AlignStartHorizontal,
  'vertical-center': AlignCenterHorizontal,
  bottom: AlignEndHorizontal,
  'distribute-horizontal': AlignHorizontalDistributeCenter,
  'distribute-vertical': AlignVerticalDistributeCenter,
};
const ALIGN_KINDS = ['left', 'horizontal-center', 'right', 'top', 'vertical-center', 'bottom'] as const;
const DISTRIBUTE_KINDS = ['distribute-horizontal', 'distribute-vertical'] as const;
const REFERENCE_ICONS = { canvas: Frame, selection: BoxSelect, layers: Layers } satisfies Record<LayerArrangeReference, LucideIcon>;

export function useSelectedUnits() {
  const document = useDocumentExceptEffectPreview();
  const selectedIds = useEditorStore((state) => state.selectedLayerIds);
  const units = useMemo(() => (document ? arrangeUnits(document, selectedIds) : []), [document, selectedIds]);
  return { document, selectedIds, units };
}

/**
 * What the buttons line layers up with: each other when several are selected,
 * else the canvas. A person's own choice holds until that changes or it stops being possible.
 */
export function useAlignReference(): [LayerArrangeReference, (reference: LayerArrangeReference) => void] {
  const several = useEditorStore((state) => state.selectedLayerIds.length > 1);
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const [choice, setChoice] = useState<{ reference: LayerArrangeReference; several: boolean } | null>(null);
  const held = choice?.several === several && (choice.reference !== 'selection' || hasSelection) ? choice.reference : null;
  return [held ?? (several ? 'layers' : 'canvas'), (reference) => setChoice({ reference, several })];
}

function ArrangeButtons({ kinds, reference }: { kinds: readonly LayerArrangeKind[]; reference: LayerArrangeReference }) {
  const actions = useCanvasActions();
  const { document, selectedIds, units } = useSelectedUnits();
  const run = (kind: LayerArrangeKind) => inlineTextDraftAdmission(actions).runEdit(() => { arrangeSelectedLayers(kind, reference); });

  return kinds.map((kind) => {
    const refusal = document ? arrangeRefusal(document, selectedIds, units, kind, reference) : 'no-layer';
    const Icon = ICONS[kind];
    return (
      <TooltipIconButton
        disabled={refusal !== null}
        key={kind}
        label={COPY.names[kind]}
        onClick={() => run(kind)}
        side="bottom"
        size="sm"
        tooltip={refusal ? COPY.refusals[refusal] : COPY.tooltip(kind, reference)}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
      </TooltipIconButton>
    );
  });
}

interface AlignReferenceProps {
  onReferenceChange: (reference: LayerArrangeReference) => void;
  reference: LayerArrangeReference;
}

function AlignReferenceToggle({ named = false, onReferenceChange, reference }: AlignReferenceProps & { named?: boolean }) {
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const several = useEditorStore((state) => state.selectedLayerIds.length > 1);
  const reasons: Record<LayerArrangeReference, string | undefined> = {
    canvas: undefined,
    selection: hasSelection ? undefined : COPY.refusals['no-selection'],
    layers: several ? undefined : COPY.refusals['needs-two'],
  };

  return (
    <ToggleGroup
      items={(['canvas', 'selection', 'layers'] as const).map((value) => {
        const Icon = REFERENCE_ICONS[value];
        return {
          value, label: COPY.references[value], icon: named ? undefined : <Icon aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: !named,
          disabled: Boolean(reasons[value]), disabledReason: reasons[value],
        };
      })}
      label={COPY.caption}
      onValueChange={(value) => onReferenceChange(value as LayerArrangeReference)}
      value={reference}
    />
  );
}

/** The Move tool's align buttons, with what they align to: in the row while several layers are selected. */
export function MoveAlignControls(props: AlignReferenceProps) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-secondary">{COPY.caption}</span>
      <AlignReferenceToggle {...props} />
      <div className="flex items-center"><ArrangeButtons kinds={ALIGN_KINDS} reference={props.reference} /></div>
    </div>
  );
}

/**
 * One width or height for each of the selected layers, so three logos get one height in one step. A figure shows when they
 * share it; the one typed goes to all of them, each in its own shape.
 */
export function EachLayerSize() {
  const actions = useCanvasActions();
  const { document, selectedIds, units } = useSelectedUnits();
  const typedIn = useRef(document);
  const refusal = document ? arrangeRefusal(document, selectedIds, units, 'left', 'canvas') : 'no-layer';
  const size = (side: 'w' | 'h', value: number) => inlineTextDraftAdmission(actions).runEdit(() => {
    const state = useEditorStore.getState();
    // The field commits as it loses focus, and by then the click that took the focus may have chosen other layers.
    if (state.document === typedIn.current && state.selectedLayerIds === selectedIds) sizeEachLayer(side, value);
  });

  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-secondary">{COPY.each}</span>
      {(['w', 'h'] as const).map((side) => {
        const shared = sharedSide(units, side);
        return (
          <div className="w-[88px] max-[1180px]:w-[80px] [&>label]:gap-1 [&>label>span]:min-w-0" key={side}>
            <DraftNumberInput
              aria-label={COPY.eachSides[side].name}
              className="!pl-1"
              disabled={refusal !== null}
              disabledTooltip={refusal ? COPY.refusals[refusal] : undefined}
              label={side.toUpperCase()}
              mixed={shared === null}
              onCommit={(value) => size(side, value)}
              onFocus={() => { typedIn.current = useEditorStore.getState().document; }}
              tooltip={COPY.eachSides[side].tooltip}
              unit="px"
              value={Math.round((shared ?? units[0]?.box[side] ?? 0) * 10) / 10}
            />
          </div>
        );
      })}
    </div>
  );
}

/** The same controls behind one button: the Move row's with a single layer, and the Layers panel's. It stays open, so left and then top is two clicks. */
export function AlignPopover({ button, refusal, ...props }: AlignReferenceProps & { button: (open: boolean) => ReactElement; refusal?: string }) {
  const [open, setOpen] = useState(false);
  const several = useEditorStore((state) => state.selectedLayerIds.length > 1);
  return (
    <Popover.Root onOpenChange={(next) => setOpen(next && !refusal)} open={open}>
      <Tooltip content={COPY.menuLabel} detail={refusal} open={open ? false : undefined} side="bottom">
        <Popover.Trigger asChild>{button(open)}</Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label={COPY.menuLabel}
          className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-16px)] flex-col gap-2 overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={POPOVER_COLLISION_PADDING}
          // Focus the panel, not its first control, whose tooltip would open with it and take the first Escape.
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus(); }}
          sideOffset={6}
          tabIndex={-1}
        >
          <AlignReferenceToggle {...props} named />
          <div className="flex items-center justify-between">
            <ArrangeButtons kinds={ALIGN_KINDS} reference={props.reference} />
            <span className="mx-1 h-5"><Separator orientation="vertical" /></span>
            <ArrangeButtons kinds={DISTRIBUTE_KINDS} reference={props.reference} />
          </div>
          {several ? <EachLayerSize /> : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function MoveAlignMenu(props: AlignReferenceProps) {
  return (
    <AlignPopover
      {...props}
      button={(open) => (
        <button aria-label={COPY.menu} className={GHOST_OPTION_BUTTON_CLASS + ' flex items-center gap-1' + (open ? ' bg-active text-primary' : '')} type="button">
          <AlignLayers aria-hidden="true" size={16} />
          <ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />
        </button>
      )}
    />
  );
}

export function MoveDistributeControls({ reference }: { reference: LayerArrangeReference }) {
  return <div className="flex items-center"><ArrangeButtons kinds={DISTRIBUTE_KINDS} reference={reference} /></div>;
}
