import { forwardRef, useCallback, useId, useMemo, useRef, useState } from 'react';

import {
  Folder,
  Image as ImageIcon,
  MoveVertical,
  Shapes,
  SlidersHorizontal,
  TriangleAlert,
  Type,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';

import type { LayerDropPosition } from '@/model/EditorValueTypes';
import type { Layer } from '@/model/Layer';
import { Dialog, SearchInput } from '@/ui/primitives';
import { ChoiceControl } from '@/ui/primitives/Checkbox';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChoiceCards, type DialogChoice } from '@/ui/primitives/dialogParts';
import { LAYER_MOVE_COPY, layerMoveSubtitle, layerMoveTitle } from './layerMoveCopy';
import { layerMoveDestinations, type LayerMoveDestination, type LayerMoveOwner } from './layerMoveWorkflow';

interface LayerMoveDialogProps {
  owner: LayerMoveOwner;
  onClose: () => void;
  onMove: (targetId: string, position: LayerDropPosition) => void;
}

interface OrderedDestinationRow {
  readonly destination: LayerMoveDestination;
  readonly layer: Layer | undefined;
  readonly depth: number;
  readonly parentLabel: string | null;
  readonly duplicateName: boolean;
}

const DEPTH_PADDING_CLASS = ['pl-2.5', 'pl-7', 'pl-11', 'pl-14', 'pl-[72px]'] as const;

const SUBMIT_DISABLED_REASON_CLASS =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';

/** 16x16 stack diagram inside DialogChoiceCards: solid bar is the moved layer, translucent bar is the target. */
const PositionAboveIcon: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(function PositionAboveIcon(props, ref) {
  return (
    <svg aria-hidden="true" fill="none" height="16" ref={ref} viewBox="0 0 16 16" width="16" {...props}>
      <rect fill="currentColor" height="4" rx="1.25" width="12" x="2" y="2.5" />
      <rect fill="currentColor" fillOpacity="0.35" height="4" rx="1.25" width="12" x="2" y="9.5" />
    </svg>
  );
});

const PositionBelowIcon: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(function PositionBelowIcon(props, ref) {
  return (
    <svg aria-hidden="true" fill="none" height="16" ref={ref} viewBox="0 0 16 16" width="16" {...props}>
      <rect fill="currentColor" fillOpacity="0.35" height="4" rx="1.25" width="12" x="2" y="2.5" />
      <rect fill="currentColor" height="4" rx="1.25" width="12" x="2" y="9.5" />
    </svg>
  );
});

const PositionInsideIcon: LucideIcon = forwardRef<SVGSVGElement, LucideProps>(function PositionInsideIcon(props, ref) {
  return (
    <svg aria-hidden="true" fill="none" height="16" ref={ref} viewBox="0 0 16 16" width="16" {...props}>
      <rect fill="none" height="13" rx="2.5" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.4" width="14" x="1" y="1.5" />
      <rect fill="currentColor" height="3.2" rx="1" width="9" x="3.5" y="4.4" />
      <rect fill="currentColor" fillOpacity="0.35" height="3.2" rx="1" width="9" x="3.5" y="9.2" />
    </svg>
  );
});

function destinationLayerIcon(layer: Layer | undefined, isGroup: boolean): LucideIcon {
  if (isGroup || layer?.type === 'group') return Folder;
  if (layer?.type === 'adjustment') return SlidersHorizontal;
  if (layer?.text) return Type;
  if (layer?.vector) return Shapes;
  return ImageIcon;
}

/**
 * Top-down tree order matching the Layers panel while keeping collapsed
 * descendants visible (unlike `flattenLayerTreeTopDown`) and preserving every
 * entry returned by `layerMoveDestinations`.
 */
function orderLayerMoveDestinations(
  owner: LayerMoveOwner,
  raw: readonly LayerMoveDestination[],
): OrderedDestinationRow[] {
  const layers = owner.document.layers;
  const byLayerId = new Map(layers.map((layer) => [layer.id, layer]));
  const byDestId = new Map(raw.map((destination) => [destination.id, destination]));
  const childrenByParent = new Map<string | null, Layer[]>();

  for (const layer of layers) {
    const parentId = layer.parentId && byLayerId.has(layer.parentId) ? layer.parentId : null;
    const siblings = childrenByParent.get(parentId) ?? [];
    siblings.push(layer);
    childrenByParent.set(parentId, siblings);
  }

  const duplicateNames = new Set<string>();
  for (const siblings of childrenByParent.values()) {
    const counts = new Map<string, number>();
    for (const layer of siblings) {
      counts.set(layer.name, (counts.get(layer.name) ?? 0) + 1);
    }
    for (const layer of siblings) {
      if ((counts.get(layer.name) ?? 0) > 1) duplicateNames.add(layer.id);
    }
  }

  const rows: OrderedDestinationRow[] = [];
  const visited = new Set<string>();

  const visit = (parentId: string | null, depth: number, ancestorNames: readonly string[]) => {
    const siblings = childrenByParent.get(parentId) ?? [];
    for (let index = siblings.length - 1; index >= 0; index -= 1) {
      const layer = siblings[index];
      if (!layer || visited.has(layer.id)) continue;
      visited.add(layer.id);
      const destination = byDestId.get(layer.id);
      if (destination) {
        rows.push({
          destination,
          layer,
          depth,
          parentLabel: ancestorNames.length > 0 ? ancestorNames.join(' › ') : null,
          duplicateName: duplicateNames.has(layer.id),
        });
      }
      if (layer.type === 'group') {
        visit(layer.id, depth + 1, [...ancestorNames, layer.name]);
      }
    }
  };

  visit(null, 0, []);

  // Append any cyclic or orphaned entries so no destination is ever dropped.
  for (const destination of raw) {
    if (visited.has(destination.id)) continue;
    visited.add(destination.id);
    rows.push({
      destination,
      layer: byLayerId.get(destination.id),
      depth: 0,
      parentLabel: null,
      duplicateName: false,
    });
  }

  return rows;
}

/** Browsing changes only dialog state; the panel consumes admission before native dispatch. */
export function LayerMoveDialog({ owner, onClose, onMove }: LayerMoveDialogProps) {
  const orderedDestinations = useMemo(
    () => orderLayerMoveDestinations(owner, layerMoveDestinations(owner)),
    [owner],
  );
  const [query, setQuery] = useState('');
  const [targetId, setTargetId] = useState(
    () => orderedDestinations.find((row) => !row.destination.moving)?.destination.id ?? '',
  );
  const [position, setPosition] = useState<LayerDropPosition>('above');
  const searchRef = useRef<HTMLInputElement>(null);
  const radioName = useId();
  const formId = radioName + '-form';
  const destinationsLabelId = radioName + '-destinations-label';
  const noGroupId = radioName + '-no-group';
  const submitReasonId = radioName + '-submit-reason';

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visible = orderedDestinations.filter((row) =>
    row.destination.path.toLocaleLowerCase().includes(normalizedQuery),
  );
  const selectedRow = orderedDestinations.find((row) => row.destination.id === targetId);
  const selected = selectedRow?.destination;
  const selectedVisible = visible.some((row) => row.destination.id === targetId);
  const hasGroup = orderedDestinations.some((row) => row.destination.group && !row.destination.moving);
  const refusal = !selected ? LAYER_MOVE_COPY.chooseDestination
    : !selectedVisible ? LAYER_MOVE_COPY.hiddenBySearch
    : selected.moving ? LAYER_MOVE_COPY.movingDestination
      : position === 'inside' && !selected.group ? LAYER_MOVE_COPY.groupRequired : null;

  const movingLayerName = useMemo(() => {
    const id = owner.selectedLayerIds[0] ?? owner.activeLayerId;
    return owner.document.layers.find((layer) => layer.id === id)?.name ?? null;
  }, [owner]);
  const subtitle = layerMoveSubtitle(owner.selectedLayerIds.length, movingLayerName, owner.document.name);

  const positionChoices = useMemo<readonly DialogChoice<LayerDropPosition>[]>(() => [
    { value: 'above', label: LAYER_MOVE_COPY.above, icon: PositionAboveIcon },
    { value: 'below', label: LAYER_MOVE_COPY.below, icon: PositionBelowIcon },
    { value: 'inside', label: LAYER_MOVE_COPY.inside, icon: PositionInsideIcon, disabled: !hasGroup },
  ], [hasGroup]);

  // DialogChoiceCards does not expose per-card aria-describedby; use a callback
  // ref so the attribute binds immediately when Radix Portal mounts the cards.
  const attachPositionGroup = useCallback((node: HTMLDivElement | null) => {
    const insideCard = node?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[2];
    if (!insideCard) return;
    if (!hasGroup) insideCard.setAttribute('aria-describedby', noGroupId);
    else insideCard.removeAttribute('aria-describedby');
  }, [hasGroup, noGroupId]);

  /** Inside Group needs a group target: pick the first one (visible first) or refuse when the stack has none. */
  function choosePosition(value: LayerDropPosition) {
    if (value !== 'inside') { setPosition(value); return; }
    if (!hasGroup) return;
    setPosition(value);
    if (selected?.group && !selected.moving) return;
    const group = visible.find((row) => row.destination.group && !row.destination.moving)
      ?? orderedDestinations.find((row) => row.destination.group && !row.destination.moving);
    if (group) setTargetId(group.destination.id);
  }

  const footer = (
    <>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={onClose}
        type="button"
      >
        {LAYER_MOVE_COPY.cancel}
      </button>
      <button
        aria-describedby={refusal ? submitReasonId : undefined}
        aria-disabled={refusal ? 'true' : undefined}
        className={refusal ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${SUBMIT_DISABLED_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
        data-dialog-form-submit=""
        form={formId}
        onClick={refusal ? (event) => event.preventDefault() : undefined}
        title={refusal ?? undefined}
        type="submit"
      >
        {LAYER_MOVE_COPY.submit}
      </button>
      {refusal ? <span className="sr-only" id={submitReasonId}>{refusal}</span> : null}
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={MoveVertical}
      initialFocusRef={searchRef}
      onOpenChange={(open) => { if (!open) onClose(); }}
      open={true}
      subtitle={subtitle}
      title={layerMoveTitle(owner.selectedLayerIds.length)}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && !(event.target instanceof HTMLButtonElement)) {
            event.preventDefault();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!refusal) onMove(targetId, position);
        }}
      >
        <SearchInput
          clearLabel={LAYER_MOVE_COPY.clear}
          inputRef={searchRef}
          label={LAYER_MOVE_COPY.search}
          onChange={setQuery}
          onClear={() => { searchRef.current?.focus({ preventScroll: true }); setQuery(''); }}
          placeholder={LAYER_MOVE_COPY.placeholder}
          value={query}
        />

        <div className="space-y-1.5" ref={attachPositionGroup}>
          <DialogChoiceCards
            choices={positionChoices}
            label={LAYER_MOVE_COPY.position}
            onChange={choosePosition}
            value={position}
          />
          {hasGroup ? null : (
            <p className="text-[11px] leading-4 text-secondary" id={noGroupId}>
              {LAYER_MOVE_COPY.noGroup}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <div className={DIALOG_SECTION_LABEL_CLASS} id={destinationsLabelId}>
            {LAYER_MOVE_COPY.destinations}
          </div>
          <div
            aria-labelledby={destinationsLabelId}
            className="flex max-h-60 flex-col gap-0.5 overflow-y-auto rounded-floating bg-control-fill p-1 shadow-[inset_0_0_0_1px_var(--hairline)]"
            data-layer-move-destinations="true"
            role="radiogroup"
          >
            {visible.map((row) => {
              const target = row.destination;
              const disabledReason = target.moving ? LAYER_MOVE_COPY.movingDestination
                : position === 'inside' && !target.group ? LAYER_MOVE_COPY.groupRequired : null;
              const isSelected = targetId === target.id;
              const indentIndex = normalizedQuery ? 0 : Math.min(row.depth, DEPTH_PADDING_CLASS.length - 1);
              const RowIcon = destinationLayerIcon(row.layer, target.group);
              const displayName = !row.duplicateName && row.layer ? row.layer.name : target.path;
              const rowDescription = disabledReason ?? (normalizedQuery && row.parentLabel ? row.parentLabel : undefined);
              return (
                <ChoiceControl
                  aria-label={target.path}
                  checked={isSelected}
                  className={
                    'focus-ring-within !flex w-full rounded pr-2.5 transition-colors duration-150 ease-pro ' +
                    DEPTH_PADDING_CLASS[indentIndex] + ' ' +
                    (isSelected
                      ? 'bg-accent-surface shadow-[inset_0_0_0_1px_var(--accent)]'
                      : disabledReason
                        ? ''
                        : 'hover:bg-control-fill-hover')
                  }
                  description={rowDescription}
                  disabled={Boolean(disabledReason)}
                  key={target.id}
                  label={
                    <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-primary">
                      <RowIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" strokeWidth={2} />
                      <span className="min-w-0 truncate">{displayName}</span>
                    </span>
                  }
                  name={radioName + '-destination'}
                  onChange={() => setTargetId(target.id)}
                  rowClassName="min-h-8 w-full py-1.5 [@media(pointer:coarse)]:min-h-11"
                  title={disabledReason ?? target.path}
                  type="radio"
                  value={target.id}
                />
              );
            })}
            {visible.length === 0 ? (
              <p className="px-3 py-4 text-center text-[12px] text-secondary" role="status">
                {LAYER_MOVE_COPY.noResults}
              </p>
            ) : null}
          </div>
        </div>

        {refusal ? (
          <div className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary">
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
            <span className="min-w-0 break-words" role="status">{refusal}</span>
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
