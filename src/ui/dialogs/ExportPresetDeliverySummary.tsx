import { exportPresetDelivery } from '@/lib/export/exportDeliveryPreset';
import { exportScaleLabel, type ExportWorkspacePreset } from '@/lib/export/workspace';
import {
  EXPORT_WORKSPACE_COPY as COPY, exportPresetDeliveryCountSummary, exportPresetDeliveryFormatSummary,
  exportPresetDeliveryLimitSummary, exportSuffixSummary,
} from './exportWorkspaceCopy';

export function ExportPresetDeliverySummary({ preset }: { preset: ExportWorkspacePreset }) {
  const delivery = exportPresetDelivery(preset);
  return <div className="space-y-1 text-[10px] leading-4 text-secondary">
    <p>{exportPresetDeliveryFormatSummary(preset)}</p>
    <p>{exportPresetDeliveryCountSummary(preset)}</p>
    <p>{exportPresetDeliveryLimitSummary(preset)}</p>
    <ul>{preset.sizes.map((size, index) => <li className="break-all" key={index}>
      {delivery.included[index] ? COPY.deliveryIncluded : COPY.deliveryExcluded}
      {' · '}{exportSuffixSummary(exportScaleLabel(size.scale), size.suffix)}
    </li>)}</ul>
  </div>;
}
