import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { Tooltip } from '@/ui/primitives';
import { EFFECT_WORKSPACE_COPY, selectedEffectToggleLabel } from './effectWorkspaceCopy';

interface SelectedEffectStateControlsProps {
  readonly node: AdjustmentNode;
  readonly label: string;
  readonly eligible: boolean;
  readonly known: boolean;
  readonly soloing: boolean;
  readonly onToggle: () => void;
}

/** Present stored enablement separately from the compositor-only Solo preview. */
export function SelectedEffectStateControls({ node, label, eligible, known, soloing, onToggle }: SelectedEffectStateControlsProps) {
  const refusal = !eligible ? EFFECT_WORKSPACE_COPY.selectedTargetUnavailable
    : !node.enabled && node.disabledReason === 'missing-lut-asset' ? EFFECT_WORKSPACE_COPY.missingLutHelp
      : !node.enabled && !known ? EFFECT_WORKSPACE_COPY.selectedOperationUnavailable : null;
  return (
    <div aria-label={EFFECT_WORKSPACE_COPY.selectedState} className="space-y-1.5 border-b border-border bg-panel px-3 py-2" role="group">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-[11px] text-secondary" role="status">
          {node.enabled ? EFFECT_WORKSPACE_COPY.enabledInStack : EFFECT_WORKSPACE_COPY.disabledInStack}
        </p>
        <Tooltip content={refusal ?? selectedEffectToggleLabel(label, node.enabled)} side="bottom">
          <button
            aria-disabled={refusal !== null}
            aria-label={selectedEffectToggleLabel(label, node.enabled)}
            className="focus-ring min-h-7 rounded border border-border px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
            onClick={() => { if (refusal === null) onToggle(); }}
            type="button"
          >
            {node.enabled ? EFFECT_WORKSPACE_COPY.disableEffect : EFFECT_WORKSPACE_COPY.enableEffect}
          </button>
        </Tooltip>
      </div>
      {soloing ? <p className="text-[11px] leading-4 text-secondary">{EFFECT_WORKSPACE_COPY.selectedSoloHelp}</p> : null}
      {refusal && refusal !== EFFECT_WORKSPACE_COPY.missingLutHelp ? <p className="text-[11px] leading-4 text-secondary">{refusal}</p> : null}
    </div>
  );
}
