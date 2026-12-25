import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { ArrowDown, ArrowLeft, ArrowUp, Copy, MoreHorizontal, RotateCcw, type LucideIcon } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';

import { getOpDefinition, opDisplayLabel } from '@/engine/ops/registry';
import { measuredOnPhotoLabel } from '@/lib/effect/measuredOnPhoto';
import { isSeedLocked, subscribeSeedLock } from '@/lib/effect/seedLock';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';
import { effectAtDefaults } from '@/state/effectStateHelpers';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';
import { ADJUSTMENT_LIST_COPY, effectStackPositionText, adjustmentListActionLabel } from './adjustmentListCopy';

interface SelectedEffectToolbarProps {
  readonly management?: ReactNode;
  /** The on/off eye, shown in the header beside Back. */
  readonly stateToggle?: ReactNode;
  readonly node: AdjustmentNode | null;
  readonly index: number;
  readonly total: number;
  readonly filtering: boolean;
  readonly hidden: boolean;
  readonly known: boolean;
  readonly onAction: (action: 'up' | 'down' | 'duplicate' | 'delete' | 'reset' | 'strength') => void;
  readonly onBack: () => void;
  readonly onReveal: () => void;
  /** The last adjustment change, read out only; undo it with Edit › Undo (⌘Z). */
  readonly undoLabel: string | null;
  /** Ignored: the toolbar's Undo text button is gone (Edit › Undo does the same). */
  readonly onUndo?: () => void;
  /** A refusal or an unconfirmed change: the one status that is shown. */
  readonly message: string;
  /** What a drag is doing or did. Read out only: a line that came and went would move the list under the pointer. */
  readonly outcome: string;
}

/** One named row of the actions menu. Refused, it stays reachable and its tooltip says why. */
export function ManagementRow({ icon: Icon, label, onClick, refusal, text }: {
  icon: LucideIcon;
  /** The full accessible name, with the adjustment in it. */
  label: string;
  onClick: () => void;
  refusal: string | null;
  text: string;
}) {
  return (
    <Tooltip content={refusal} open={refusal ? undefined : false} side="left">
      <button
        aria-disabled={refusal ? true : undefined}
        aria-label={label}
        className={clsx(
          'focus-ring flex min-h-7 w-full items-center gap-2 rounded px-2 text-left text-[12px] text-primary transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11',
          refusal ? 'cursor-not-allowed opacity-dim' : 'hover:bg-hover',
        )}
        onClick={refusal ? undefined : onClick}
        type="button"
      >
        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />
        {text}
      </button>
    </Tooltip>
  );
}

export function SelectedEffectToolbar({ management, stateToggle, node, index, total, filtering, hidden, known, onAction, onBack, onReveal, undoLabel, message, outcome }: SelectedEffectToolbarProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const nodeId = node?.id ?? null;
  const width = useEditorStore((state) => state.document?.width ?? 0);
  const height = useEditorStore((state) => state.document?.height ?? 0);
  // Unlocking a seed can give Reset something to do without the node changing.
  useSyncExternalStore(subscribeSeedLock, () => nodeId !== null && isSeedLocked(nodeId));

  useEffect(() => {
    setMenuOpen(false);
  }, [nodeId]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const details = detailsRef.current;
      if (!details || !details.open) return;
      const target = event.target;
      if (!(target instanceof Node) || details.contains(target)) return;
      if (target instanceof Element && target.closest('[data-gimpshop-focus-layer]')) return;
      details.open = false;
      setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  const closeMenu = () => {
    const details = detailsRef.current;
    if (details) details.open = false;
    setMenuOpen(false);
  };

  const definition = known && node ? getOpDefinition(node.type) : null;
  const label = (definition && opDisplayLabel(definition.type)) ?? node?.type ?? '';
  // An undo offer that only repeats the selected adjustment's name says nothing the title does not.
  const spoken = outcome || (undoLabel && !(node && undoLabel === label) ? undoLabel : '');
  const switchedOff = Boolean(node && known && !node.enabled && !node.disabledReason);
  const subline = [node && measuredOnPhotoLabel(node), node?.area ? ADJUSTMENT_LIST_COPY.selectedArea : '', switchedOff ? ADJUSTMENT_LIST_COPY.hiddenNow : ''].filter(Boolean).join(' · ');
  if (!node && !message) return spoken ? <p aria-live="polite" className="sr-only" role="status">{spoken}</p> : null;
  // A 3D LUT's full reset also clears its file reference, so it stays behind the menu with its warning.
  const lut = node?.type === '3d-lut';
  const resetRefusal = !node || lut ? null : !known ? ADJUSTMENT_LIST_COPY.unavailableHelp
    : effectAtDefaults(node, { height, width }) ? ADJUSTMENT_LIST_COPY.atDefaults : null;
  return (
    <div className="relative space-y-1.5 border-b border-border px-3 py-2" data-selected-effect-toolbar={node?.id ?? undefined}>
      {node ? <>
      <div className="flex min-w-0 items-start justify-between gap-1">
        <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={ADJUSTMENT_LIST_COPY.backToStack} onClick={onBack} side="right" size="sm" tooltip={ADJUSTMENT_LIST_COPY.backToStack}>
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <div className="min-w-0 flex-1 self-center px-1">
          {/* The list below shows the place in the stack; screen readers hear it here. */}
          {/* With its second line the title is as tall as the buttons beside it, so hiding an adjustment moves nothing. */}
          <div className={clsx('min-w-0 break-words text-[12px] font-semibold text-primary', subline ? 'leading-[14px]' : 'leading-4')} data-effect-title="">
            <span className="mr-1.5 min-w-0 break-words" title={label}>{label}<span className="sr-only">, </span></span>
            <span className="sr-only">{effectStackPositionText(index + 1, total)}</span>
          </div>
          {subline ? <div className="text-[11px] leading-[14px] text-secondary" title={switchedOff ? ADJUSTMENT_LIST_COPY.disabledHelp : undefined}>{subline}</div> : null}
        </div>
        {stateToggle}
        {!lut ? <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={resetRefusal !== null} label={adjustmentListActionLabel('reset', label)} onClick={() => onAction('reset')} side="bottom" size="sm" tooltip={resetRefusal ?? ADJUSTMENT_LIST_COPY.resetDefaults}>
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton> : null}
        <details className="shrink-0" data-effect-management="true" key={node.id} ref={detailsRef}
          onToggle={(event) => {
            setMenuOpen(event.currentTarget.open);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing
              || !event.currentTarget.contains(event.target as Node)) return;
            event.stopPropagation();
            event.currentTarget.open = false;
            setMenuOpen(false);
            event.currentTarget.querySelector('summary')?.focus();
          }}>
          <Tooltip content={ADJUSTMENT_LIST_COPY.actions} side="left">
            <summary
              aria-label={ADJUSTMENT_LIST_COPY.actions}
              className="focus-ring flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              onClick={(event) => {
                // `<details>` dispatches `toggle` asynchronously after click, so sync immediately
                // to catch an outside click in the same turn while keeping `onToggle` authoritative.
                const details = detailsRef.current;
                if (!event.defaultPrevented && details) setMenuOpen(!details.open);
              }}
            >
              <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
            </summary>
          </Tooltip>
          <div className="absolute right-2 z-20 mt-1 max-h-[min(440px,60vh)] w-[250px] space-y-2 overflow-y-auto rounded-floating border border-hairline bg-elevated p-2 shadow-floating">
            <div>
              <ManagementRow icon={ArrowUp} label={adjustmentListActionLabel('up', label)} text={ADJUSTMENT_LIST_COPY.moveUp} onClick={() => onAction('up')}
                refusal={filtering ? ADJUSTMENT_LIST_COPY.reorderHelp : index <= 0 ? ADJUSTMENT_LIST_COPY.atTop : null} />
              <ManagementRow icon={ArrowDown} label={adjustmentListActionLabel('down', label)} text={ADJUSTMENT_LIST_COPY.moveDown} onClick={() => onAction('down')}
                refusal={filtering ? ADJUSTMENT_LIST_COPY.reorderHelp : index >= total - 1 ? ADJUSTMENT_LIST_COPY.atBottom : null} />
              <ManagementRow icon={Copy} label={adjustmentListActionLabel('duplicate', label)} text={ADJUSTMENT_LIST_COPY.duplicate} onClick={() => { onAction('duplicate'); closeMenu(); }}
                refusal={known ? null : ADJUSTMENT_LIST_COPY.unavailableHelp} />
              <ManagementRow icon={Trash2} label={adjustmentListActionLabel('delete', label)} text={ADJUSTMENT_LIST_COPY.delete} onClick={() => { onAction('delete'); closeMenu(); }} refusal={null} />
            </div>
            {lut ? <div className="flex flex-wrap gap-1.5">
              <Tooltip content={known ? ADJUSTMENT_LIST_COPY.fullResetHelp : ADJUSTMENT_LIST_COPY.unavailableHelp} side="bottom">
                <button aria-label={adjustmentListActionLabel('reset', label)} className="btn btn-quiet focus-ring mo-press min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" aria-disabled={!known} onClick={() => { if (known) { onAction('reset'); closeMenu(); } }} type="button">{ADJUSTMENT_LIST_COPY.fullReset}</button>
              </Tooltip>
            </div> : null}
            {lut ? <p className="text-[11px] leading-4 text-secondary">{ADJUSTMENT_LIST_COPY.fullResetHelp}</p> : null}
            {filtering ? <p className="text-[11px] leading-4 text-secondary">{ADJUSTMENT_LIST_COPY.reorderHelp}</p> : null}
            {hidden ? <button aria-disabled={!hidden} className="btn btn-quiet focus-ring mo-press min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={() => { if (hidden) onReveal(); }} type="button">{ADJUSTMENT_LIST_COPY.revealSelected}</button> : null}
            {management}
          </div>
        </details>
      </div>
      {!known ? <p className="text-[11px] leading-4 text-secondary">{ADJUSTMENT_LIST_COPY.unavailableHelp}</p>
        : switchedOff ? <p className="sr-only">{ADJUSTMENT_LIST_COPY.disabledHelp}</p> : null}
      </> : null}
      {spoken ? <p aria-live="polite" className="sr-only" role="status">{spoken}</p> : null}
      {message ? <div className="flex min-h-7 items-start gap-2 [@media(pointer:coarse)]:min-h-11">
        <p aria-live="polite" className="min-w-0 flex-1 line-clamp-2 break-words py-1 text-[11px] leading-4 text-secondary" role="status">{message}</p>
      </div> : null}
    </div>
  );
}
