import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerContentFrame } from '@/lib/layer/layerContentGeometry';
import { layerRowMetaText, layerTypeLabel } from '@/lib/layer/layerMeta';
import { layerRowMetaTooltip } from '@/lib/layer/layerPanelMeta';
import { quadTransform } from '@/lib/layer/layerQuad';
import type { LayerDocumentBounds } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import { dimensionText } from './copyFormat';
import { rounded, type StatusBarMeta } from './statusBar';

const RAD_TO_DEG = 180 / Math.PI;

export function statusBarLayerMeta(layer: Layer | null, groupChildCount?: number): StatusBarMeta {
  if (!layer) {
    return {
      ariaLabel: 'No active layer selected',
      label: 'No layer',
      tooltip: 'No active layer selected',
    };
  }

  const kind = layerTypeLabel(layer);
  const rowMeta = layerRowMetaText(layer, groupChildCount);
  // What the Pro status bar PRINTS. Its layer segment renders 346px of text into
  // 184px of box, and two of the six tokens are `100%` and `Normal` — roughly
  // 79px spent saying a layer is ordinary. The Layers row has passed
  // `omitDefaults` for rounds; this was the one place the tokens were
  // unconditional. `rowMeta` above stays whole for what is SPOKEN and what the
  // tooltip shows, which are never truncated.
  const visibleMeta = layerRowMetaText(layer, groupChildCount, { omitDefaults: true, omitIconWords: false });
  const groupDetail = layer.type === 'group' ? layerRowMetaTooltip(layer, groupChildCount) : null;
  const visibility = layer.visible ? 'visible' : 'hidden';
  const lockState = layer.locked ? 'locked' : 'unlocked';
  const fullLabel = layer.name + ' · ' + kind + ' · ' + rowMeta;
  const label = layer.name + ' · ' + kind + ' · ' + visibleMeta;
  const detailAriaSuffix = groupDetail ? ', ' + groupDetail : '';
  const detailTooltipSuffix = groupDetail ? ' · ' + groupDetail : '';

  return {
    // From `fullLabel`, not `label`: the announcement has no width to run out of,
    // and building it from the shortened label would silently shorten it too.
    ariaLabel: 'Active layer: ' + fullLabel + ', ' + visibility + ', ' + lockState + detailAriaSuffix,
    label,
    tooltip: 'Active layer ' + layer.name + ' · ' + kind + ' · ' + rowMeta + ' · ' + visibility + ' · ' + lockState + detailTooltipSuffix,
  };
}

/** `groupBounds` is where a group's layers sit; a group's own stored offset never moves, so it is not shown. */
export function statusBarGeometryMeta(layer: Layer | null, groupBounds: LayerDocumentBounds | null = null): StatusBarMeta | null {
  if (!layer) {
    return null;
  }

  if (layer.type === 'group') {
    if (!groupBounds) return null;
    const label = 'x ' + rounded(groupBounds.x) + ', y ' + rounded(groupBounds.y) + ' · ' + dimensionText(rounded(groupBounds.w), rounded(groupBounds.h));
    return { ariaLabel: 'Group contents for ' + layer.name + ': ' + label, label, tooltip: 'Group contents for ' + layer.name + ' · ' + label };
  }

  if (layer.type === 'raster' && quadTransform(layer)) {
    const bounds = layerContentBounds(layer);
    const position = 'x ' + rounded(bounds.x) + ', y ' + rounded(bounds.y);
    const size = dimensionText(rounded(bounds.w), rounded(bounds.h));

    return {
      ariaLabel: 'Perspective bounds for ' + layer.name + ': ' + position + ', ' + size,
      label: 'Perspective bounds · ' + position + ' · ' + size,
      tooltip: 'Perspective bounds for ' + layer.name + ' · ' + position + ' · ' + size,
    };
  }

  const rotationDegrees = layer.rotation * RAD_TO_DEG;
  const frame = layerContentFrame(layer);
  const position = 'x ' + rounded(frame.offset.x) + ', y ' + rounded(frame.offset.y);
  const size = dimensionText(rounded(frame.size.w), rounded(frame.size.h));
  const rotation = Math.abs(rotationDegrees) > 1e-6 ? ' · ' + rounded(rotationDegrees, 1) + '°' : '';
  const label = position + ' · ' + size + rotation;

  return {
    ariaLabel: 'Layer geometry for ' + layer.name + ': ' + label,
    label,
    tooltip: 'Layer geometry for ' + layer.name + ' · ' + label,
  };
}
