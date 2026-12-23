import { Eye, EyeOff } from 'lucide-react';

import { adjustmentUnavailable, type AdjustmentNode } from '@/model/AdjustmentNode';
import { TooltipIconButton } from '@/ui/primitives';
import { EFFECT_WORKSPACE_COPY, selectedEffectCompareTooltip, selectedEffectToggleLabel, unavailableAdjustmentHelp } from './effectWorkspaceCopy';

interface SelectedEffectStateControlsProps {
  readonly node: AdjustmentNode;
  readonly label: string;
  readonly eligible: boolean;
  readonly known: boolean;
  readonly onToggle: () => void;
}

/**
 * The selected adjustment's on/off eye in the toolbar header: the one-click before/after check,
 * so its tooltip says "Hide Levels to compare" / "Show Levels".
 * It changes stored enablement; Solo stays a separate, compositor-only preview.
 */
export function SelectedEffectStateControls({ node, label, eligible, known, onToggle }: SelectedEffectStateControlsProps) {
  const refusal = !eligible ? EFFECT_WORKSPACE_COPY.selectedTargetUnavailable
    : adjustmentUnavailable(node) ? unavailableAdjustmentHelp(node)
      : !node.enabled && !known ? EFFECT_WORKSPACE_COPY.selectedOperationUnavailable : null;
  const name = selectedEffectToggleLabel(label, node.enabled);
  const Icon = node.enabled ? Eye : EyeOff;
  return (
    <TooltipIconButton
      className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
      data-selected-effect-state={node.enabled ? 'enabled' : 'disabled'}
      disabled={refusal !== null}
      label={name}
      onClick={onToggle}
      side="bottom"
      size="sm"
      tooltip={refusal ?? selectedEffectCompareTooltip(label, node.enabled)}
    >
      <Icon aria-hidden="true" className="h-3.5 w-3.5" />
    </TooltipIconButton>
  );
}
