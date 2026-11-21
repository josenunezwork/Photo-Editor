import { createAdjustmentNode } from '@/engine/ops/registry';
import { updateLayer, withLutAsset, type Document } from '@/model/Document';
import { lutAssetForDigest, type LutAsset } from '@/model/LutAsset';

export function buildLutEffect(document: Document, layerId: string, asset: LutAsset, opacity = 1) {
  const existing = lutAssetForDigest(document.lutAssets, asset.digest);
  const canonical = existing ?? asset;
  const node = createAdjustmentNode('3d-lut');
  node.params.assetId = canonical.id;
  node.params.digest = canonical.digest;
  node.opacity = opacity;
  const withAsset = withLutAsset(document, asset);
  const after = updateLayer(withAsset, layerId, layer => ({ ...layer, effects: [...layer.effects, node] }));
  return { after, node, addedAsset: !existing };
}
