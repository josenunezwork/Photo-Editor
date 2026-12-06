import type { ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Trash2, Undo2 } from 'lucide-react';

import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';
import { EFFECT_WORKSPACE_COPY, effectStackPositionText, effectWorkspaceActionLabel, effectWorkspaceUndoLabel } from './effectWorkspaceCopy';

interface SelectedEffectToolbarProps {
  readonly management?: ReactNode;
  readonly node: AdjustmentNode | null;
  readonly index: number;
  readonly total: number;
  readonly filtering: boolean;
  readonly hidden: boolean;
  readonly known: boolean;
  readonly onAction: (action: 'up' | 'down' | 'duplicate' | 'delete' | 'reset' | 'strength') => void;
  readonly onBack: () => void;
  readonly onReveal: () => void;
  readonly undoLabel: string | null;
  readonly onUndo: () => void;
  readonly message: string;
}

export function SelectedEffectToolbar({ management, node, index, total, filtering, hidden, known, onAction, onBack, onReveal, undoLabel, onUndo, message }: SelectedEffectToolbarProps) {
  if (!node && !message && !undoLabel) return null;
  const definition = known && node ? getOpDefinition(node.type) : null;
  const label = definition?.label ?? node?.type ?? '';
  return (
    <div className="relative space-y-1.5 border-b border-border px-3 py-2" data-selected-effect-toolbar={node?.id ?? undefined}>
      {node ? <>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="break-words text-[12px] font-semibold text-primary">{label}</div>
          <div className="text-[11px] text-secondary">{effectStackPositionText(index + 1, total)}{definition ? ' · ' + definition.category : ''}</div>
        </div>
        <details className="shrink-0" data-effect-management="true" key={node.id}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing
              || !event.currentTarget.contains(event.target as Node)) return;
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }}>
          <summary className="focus-ring flex h-7 cursor-pointer list-none items-center rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [&::-webkit-details-marker]:hidden">{EFFECT_WORKSPACE_COPY.actions}</summary>
          <div className="absolute right-2 z-20 mt-1 max-h-[min(440px,60vh)] w-[250px] space-y-2 overflow-y-auto rounded border border-border bg-panel-raised p-2 shadow-xl shadow-black/30">
            <div className="flex flex-wrap items-center gap-1">
              <TooltipIconButton tooltip={filtering ? EFFECT_WORKSPACE_COPY.reorderHelp : index <= 0 ? EFFECT_WORKSPACE_COPY.atTop : effectWorkspaceActionLabel('up', label)} side="bottom" className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={filtering || index <= 0} label={effectWorkspaceActionLabel('up', label)} onClick={() => onAction('up')} size="sm">
                <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />
              </TooltipIconButton>
              <TooltipIconButton tooltip={filtering ? EFFECT_WORKSPACE_COPY.reorderHelp : index >= total - 1 ? EFFECT_WORKSPACE_COPY.atBottom : effectWorkspaceActionLabel('down', label)} side="bottom" className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={filtering || index >= total - 1} label={effectWorkspaceActionLabel('down', label)} onClick={() => onAction('down')} size="sm">
                <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
              </TooltipIconButton>
              <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" disabled={!known} label={effectWorkspaceActionLabel('duplicate', label)} onClick={() => onAction('duplicate')} side="bottom" size="sm" tooltip={known ? effectWorkspaceActionLabel('duplicate', label) : EFFECT_WORKSPACE_COPY.unavailableHelp}>
                <Copy aria-hidden="true" className="h-3.5 w-3.5" />
              </TooltipIconButton>
              <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={effectWorkspaceActionLabel('delete', label)} onClick={() => onAction('delete')} side="bottom" size="sm" tooltip={effectWorkspaceActionLabel('delete', label)}>
                <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
              </TooltipIconButton>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Tooltip content={(node.opacity ?? 1) === 1 ? EFFECT_WORKSPACE_COPY.fullStrength : EFFECT_WORKSPACE_COPY.strengthHelp} side="bottom">
                <button aria-label={effectWorkspaceActionLabel('strength', label)} className="focus-ring min-h-7 rounded border border-border px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11" aria-disabled={(node.opacity ?? 1) === 1} onClick={() => { if ((node.opacity ?? 1) !== 1) onAction('strength'); }} type="button">{EFFECT_WORKSPACE_COPY.resetStrength}</button>
              </Tooltip>
              <Tooltip content={known ? EFFECT_WORKSPACE_COPY.fullResetHelp : EFFECT_WORKSPACE_COPY.unavailableHelp} side="bottom">
                <button aria-label={effectWorkspaceActionLabel('reset', label)} className="focus-ring min-h-7 rounded border border-border px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11" aria-disabled={!known} onClick={() => { if (known) onAction('reset'); }} type="button">{EFFECT_WORKSPACE_COPY.fullReset}</button>
              </Tooltip>
            </div>
            {node.type === '3d-lut' ? <p className="text-[11px] leading-4 text-secondary">{EFFECT_WORKSPACE_COPY.fullResetHelp}</p> : null}
            {filtering ? <p className="text-[11px] leading-4 text-secondary">{EFFECT_WORKSPACE_COPY.reorderHelp}</p> : null}
            {hidden ? <button aria-disabled={!hidden} className="focus-ring min-h-7 rounded border border-border px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11" onClick={() => { if (hidden) onReveal(); }} type="button">{EFFECT_WORKSPACE_COPY.revealSelected}</button> : null}
            {management}
          </div>
        </details>
        <TooltipIconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={EFFECT_WORKSPACE_COPY.backToStack} onClick={onBack} side="left" size="sm" tooltip={EFFECT_WORKSPACE_COPY.backToStack}>
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>
      {!known ? <p className="text-[11px] leading-4 text-secondary">{EFFECT_WORKSPACE_COPY.unavailableHelp}</p>
        : !node.enabled && node.disabledReason !== 'missing-lut-asset' ? <p className="text-[11px] leading-4 text-secondary">{EFFECT_WORKSPACE_COPY.disabledHelp}</p> : null}
      </> : null}
      {message || undoLabel ? <div className="flex min-h-7 items-start gap-2 [@media(pointer:coarse)]:min-h-11">
        <p aria-live="polite" className="min-w-0 flex-1 truncate py-1 text-[11px] leading-4 text-secondary" role="status" title={message || undoLabel || undefined}>{message || undoLabel}</p>
        {undoLabel ? <button aria-disabled={!undoLabel} aria-label={undoLabel ? effectWorkspaceUndoLabel(undoLabel) : EFFECT_WORKSPACE_COPY.undo} className="focus-ring inline-flex min-h-7 shrink-0 items-center gap-1 rounded border border-border px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11" onClick={() => { if (undoLabel) onUndo(); }} type="button"><Undo2 aria-hidden="true" className="h-3.5 w-3.5" />{EFFECT_WORKSPACE_COPY.undo}</button> : null}
      </div> : null}
    </div>
  );
}
