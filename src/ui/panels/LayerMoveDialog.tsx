import { MoveVertical } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';

import type { LayerDropPosition } from '@/model/EditorValueTypes';
import { Dialog, DialogButtons, SearchInput } from '@/ui/primitives';
import { ChoiceControl } from '@/ui/primitives/Checkbox';
import { LAYER_MOVE_COPY, layerMoveSelectionText, layerMoveTitle } from './layerMoveCopy';
import { layerMoveDestinations, type LayerMoveOwner } from './layerMoveWorkflow';

interface LayerMoveDialogProps {
  owner: LayerMoveOwner;
  onClose: () => void;
  onMove: (targetId: string, position: LayerDropPosition) => void;
}

/** A 40 x 28 diagram of where the moved layer (accent bar) lands relative to the destination (grey bar). */
function PositionDiagram({ position }: { position: LayerDropPosition }) {
  const moved = 'var(--accent)';
  const target = 'var(--text-muted)';
  return (
    <svg aria-hidden="true" className="h-7 w-10 shrink-0" viewBox="0 0 40 28">
      {position === 'inside' ? (
        <>
          <rect fill="none" height="24" rx="3" stroke={target} strokeWidth="1.5" width="36" x="2" y="2" />
          <rect fill={moved} height="5" rx="1.5" width="26" x="7" y="9" />
          <rect fill={target} height="5" opacity=".6" rx="1.5" width="26" x="7" y="17" />
        </>
      ) : (
        <>
          <rect fill={position === 'above' ? moved : target} height="6" rx="1.5" width="32" x="4" y={position === 'above' ? 4 : 18} />
          <rect fill={position === 'above' ? target : moved} height="6" rx="1.5" width="32" x="4" y={position === 'above' ? 18 : 4} />
        </>
      )}
    </svg>
  );
}

/** Browsing changes only dialog state; the panel consumes admission before native dispatch. */
export function LayerMoveDialog({ owner, onClose, onMove }: LayerMoveDialogProps) {
  const destinations = useMemo(() => layerMoveDestinations(owner), [owner]);
  const [query, setQuery] = useState('');
  const [targetId, setTargetId] = useState(() => destinations.find((target) => !target.moving)?.id ?? '');
  const [position, setPosition] = useState<LayerDropPosition>('above');
  const searchRef = useRef<HTMLInputElement>(null);
  const radioName = useId();
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visible = destinations.filter((target) => target.path.toLocaleLowerCase().includes(normalizedQuery));
  const selected = destinations.find((target) => target.id === targetId);
  const selectedVisible = visible.some((target) => target.id === targetId);
  const hasGroup = destinations.some((target) => target.group && !target.moving);
  const noGroupId = radioName + '-no-group';
  const refusal = !selected ? LAYER_MOVE_COPY.chooseDestination
    : !selectedVisible ? LAYER_MOVE_COPY.hiddenBySearch
    : selected.moving ? LAYER_MOVE_COPY.movingDestination
      : position === 'inside' && !selected.group ? LAYER_MOVE_COPY.groupRequired : null;

  /** Inside Group needs a group target: pick the first one (visible first) or refuse when the stack has none. */
  function choosePosition(value: LayerDropPosition) {
    if (value !== 'inside') { setPosition(value); return; }
    if (!hasGroup) return;
    setPosition(value);
    if (selected?.group && !selected.moving) return;
    const group = visible.find((target) => target.group && !target.moving)
      ?? destinations.find((target) => target.group && !target.moving);
    if (group) setTargetId(group.id);
  }

  return (
    <Dialog
      description={LAYER_MOVE_COPY.description}
      initialFocusRef={searchRef}
      onOpenChange={(open) => { if (!open) onClose(); }}
      open={true}
      icon={MoveVertical}
      title={layerMoveTitle(owner.selectedLayerIds.length)}
    >
      <form className="mt-3 space-y-3" onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && !(event.target instanceof HTMLButtonElement)) event.preventDefault();
      }} onSubmit={(event) => {
        event.preventDefault();
        if (!refusal) onMove(targetId, position);
      }}>
        <p className="text-[12px] text-secondary">{layerMoveSelectionText(owner.selectedLayerIds.length)}</p>
        <SearchInput
          clearLabel={LAYER_MOVE_COPY.clear}
          inputRef={searchRef}
          label={LAYER_MOVE_COPY.search}
          onChange={setQuery}
          onClear={() => { searchRef.current?.focus({ preventScroll: true }); setQuery(''); }}
          placeholder={LAYER_MOVE_COPY.placeholder}
          value={query}
        />
        <fieldset className="space-y-1">
          <legend className="mb-1 text-[12px] text-secondary">{LAYER_MOVE_COPY.position}</legend>
          <div className="grid grid-cols-3 gap-2">
            {(['above', 'below', 'inside'] as const).map((value) => (
              <ChoiceControl
                aria-describedby={value === 'inside' && !hasGroup ? noGroupId : undefined}
                checked={position === value}
                className={'relative focus-ring-within [&_input:checked]:sr-only !flex rounded-floating px-2 py-1.5 transition-colors duration-150 ease-pro ' + (position === value
                  ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--accent)]' : 'bg-control-fill shadow-[inset_0_0_0_1px_var(--hairline)] hover:bg-control-fill-hover')}
                key={value}
                label={<span className="flex min-w-0 flex-col items-start gap-1">
                  <PositionDiagram position={value} />
                  <span>{value === 'above' ? LAYER_MOVE_COPY.above : value === 'below' ? LAYER_MOVE_COPY.below : LAYER_MOVE_COPY.inside}</span>
                </span>}
                name={radioName + '-position'}
                onChange={() => choosePosition(value)}
                rowClassName="min-h-8 w-full items-start [@media(pointer:coarse)]:min-h-11"
                type="radio"
                value={value}
              />
            ))}
          </div>
          {hasGroup ? null : <p className="mt-1 text-[11px] text-secondary" id={noGroupId}>{LAYER_MOVE_COPY.noGroup}</p>}
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="mb-1 text-[12px] text-secondary">{LAYER_MOVE_COPY.destinations}</legend>
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-floating bg-control-fill p-1">
            {visible.map((target) => {
              const disabledReason = target.moving ? LAYER_MOVE_COPY.movingDestination
                : position === 'inside' && !target.group ? LAYER_MOVE_COPY.groupRequired : null;
              return (
                <ChoiceControl
                  aria-label={target.path}
                  checked={targetId === target.id}
                  className={'focus-ring-within flex rounded border px-2 ' + (targetId === target.id ? 'border-accent bg-accent-surface' : 'border-transparent') + (disabledReason ? ' text-muted' : ' text-primary hover:bg-hover')}
                  disabled={Boolean(disabledReason)}
                  key={target.id}
                  label={<span className="block min-w-0 break-words">{target.path}{disabledReason ? <span className="mt-1 block text-[11px] text-secondary">{disabledReason}</span> : null}</span>}
                  name={radioName + '-destination'}
                  onChange={() => setTargetId(target.id)}
                  rowClassName="min-h-8 w-full py-1 [@media(pointer:coarse)]:min-h-11"
                  title={disabledReason ?? target.path}
                  type="radio"
                  value={target.id}
                />
              );
            })}
            {visible.length === 0 ? <p className="p-2 text-[12px] text-secondary" role="status">{LAYER_MOVE_COPY.noResults}</p> : null}
          </div>
        </fieldset>
        <p className="min-h-5 break-words text-[12px] text-secondary" role="status">{refusal ?? selected?.path}</p>
        <DialogButtons actionLabel={LAYER_MOVE_COPY.submit} disabled={Boolean(refusal)} disabledReason={refusal ?? undefined} onCancel={onClose} />
      </form>
    </Dialog>
  );
}
