import { useMemo, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter,
  AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, BoxSelect, ChevronDown, Frame, Layers, type LucideIcon,
} from 'lucide-react';

import {
  arrangeHistoryLabel, arrangeLayers, arrangeRefusal, arrangeUnits, type LayerArrangeKind, type LayerArrangeReference,
} from '@/lib/layer/layerArrange';
import type { Document } from '@/model/Document';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { AlignLayers } from '@/ui/icons/glyphs/layer';
import { Separator, ToggleGroup, Tooltip, TooltipIconButton } from '@/ui/primitives';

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
  const run = (kind: LayerArrangeKind) => inlineTextDraftAdmission(actions).runEdit(() => {
    const state = useEditorStore.getState();
    const before: Document | null = state.document;
    if (!before) return;
    state.commitDocumentChange(
      arrangeHistoryLabel(kind, state.selectedLayerIds.length), before, arrangeLayers(before, state.selectedLayerIds, kind, reference),
    );
  });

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

/** The same controls behind one button, for a single layer. It stays open, so left and then top is two clicks. */
export function MoveAlignMenu(props: AlignReferenceProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Tooltip content={COPY.menuLabel} open={open ? false : undefined} side="bottom">
        <Popover.Trigger asChild>
          <button
            aria-label={COPY.menu}
            className={GHOST_OPTION_BUTTON_CLASS + ' flex items-center gap-1' + (open ? ' bg-active text-primary' : '')}
            type="button"
          >
            <AlignLayers aria-hidden="true" size={16} />
            <ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />
          </button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label={COPY.menuLabel}
          className="z-dialog flex flex-col gap-2 rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
          collisionPadding={8}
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
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function MoveDistributeControls({ reference }: { reference: LayerArrangeReference }) {
  return <div className="flex items-center"><ArrangeButtons kinds={DISTRIBUTE_KINDS} reference={reference} /></div>;
}
