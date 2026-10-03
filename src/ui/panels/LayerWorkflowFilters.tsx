import type { LayerWorkflowFilters as WorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import { Select } from '@/ui/primitives/Select';
import {
  LAYER_WORKFLOW_FILTER_COPY as COPY,
  LAYER_WORKFLOW_TYPE_OPTIONS,
  LAYER_WORKFLOW_VISIBILITY_OPTIONS,
  LAYER_WORKFLOW_LOCK_OPTIONS,
  LAYER_WORKFLOW_MASK_OPTIONS,
} from './layerWorkflowFilterCopy';

export function LayerWorkflowFilters({ value, onChange }: {
  readonly value: WorkflowFilters;
  readonly onChange: (value: WorkflowFilters) => void;
}) {
  return <div className="space-y-2">
    <div className="grid grid-cols-2 gap-2">
      <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.type}</span>
        <Select className="w-full" label={COPY.typeLabel} options={LAYER_WORKFLOW_TYPE_OPTIONS} value={value.layerType}
          onChange={(next) => { const option = LAYER_WORKFLOW_TYPE_OPTIONS.find((entry) => entry.value === next); if (option) onChange({ ...value, layerType: option.value }); }} />
      </div>
      <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.visibility}</span>
        <Select className="w-full" label={COPY.visibilityLabel} options={LAYER_WORKFLOW_VISIBILITY_OPTIONS} value={value.visibility}
          onChange={(next) => { const option = LAYER_WORKFLOW_VISIBILITY_OPTIONS.find((entry) => entry.value === next); if (option) onChange({ ...value, visibility: option.value }); }} />
      </div>
      <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.lock}</span>
        <Select className="w-full" label={COPY.lockLabel} options={LAYER_WORKFLOW_LOCK_OPTIONS} value={value.lock}
          onChange={(next) => { const option = LAYER_WORKFLOW_LOCK_OPTIONS.find((entry) => entry.value === next); if (option) onChange({ ...value, lock: option.value }); }} />
      </div>
      <div className="min-w-0 space-y-1"><span className="text-[11px] text-secondary">{COPY.mask}</span>
        <Select className="w-full" label={COPY.maskLabel} options={LAYER_WORKFLOW_MASK_OPTIONS} value={value.mask}
          onChange={(next) => { const option = LAYER_WORKFLOW_MASK_OPTIONS.find((entry) => entry.value === next); if (option) onChange({ ...value, mask: option.value }); }} />
      </div>
    </div>
    <p className="text-[11px] leading-4 text-secondary">{COPY.meaning}</p>
  </div>;
}
