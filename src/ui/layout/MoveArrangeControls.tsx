import { useMemo, useState } from 'react';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter,
  AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, BoxSelect, Frame, Layers, type LucideIcon,
} from 'lucide-react';

import {
  arrangeHistoryLabel, arrangeLayers, arrangeRefusal, arrangeUnits, type LayerArrangeKind, type LayerArrangeReference,
} from '@/lib/layer/layerArrange';
import type { Document } from '@/model/Document';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { ToggleGroup, TooltipIconButton } from '@/ui/primitives';

import { moveArrangeCopy as COPY } from './moveArrangeCopy';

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

function useSelectedUnits() {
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

/** The Move tool's align buttons, with what they align to. */
export function MoveAlignControls({ onReferenceChange, reference }: {
  onReferenceChange: (reference: LayerArrangeReference) => void;
  reference: LayerArrangeReference;
}) {
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const several = useEditorStore((state) => state.selectedLayerIds.length > 1);
  const reasons: Record<LayerArrangeReference, string | undefined> = {
    canvas: undefined,
    selection: hasSelection ? undefined : COPY.refusals['no-selection'],
    layers: several ? undefined : COPY.refusals['needs-two'],
  };

  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-secondary">{COPY.caption}</span>
      <ToggleGroup
        items={(['canvas', 'selection', 'layers'] as const).map((value) => {
          const Icon = REFERENCE_ICONS[value];
          return {
            value, label: COPY.references[value], icon: <Icon aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true,
            disabled: Boolean(reasons[value]), disabledReason: reasons[value],
          };
        })}
        label={COPY.caption}
        onValueChange={(value) => onReferenceChange(value as LayerArrangeReference)}
        value={reference}
      />
      <div className="flex items-center"><ArrangeButtons kinds={ALIGN_KINDS} reference={reference} /></div>
    </div>
  );
}

export function MoveDistributeControls({ reference }: { reference: LayerArrangeReference }) {
  return <div className="flex items-center"><ArrangeButtons kinds={DISTRIBUTE_KINDS} reference={reference} /></div>;
}
