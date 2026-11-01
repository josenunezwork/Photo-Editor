import { parseGeneralImageAssets } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageAsset, GeneralImageAssetInfo } from '@/lib/automation/generalImage/types';

/** V4 receives one explicitly supplied reference; admitted metadata cannot select another task's pixels. */
export function bindPreparedReferenceAssets(
  declared:readonly GeneralImageAssetInfo[],source:GeneralImageAsset,protectionMask:GeneralImageAsset|null,
  reference:GeneralImageAsset,invocation:GeneralImageMethodInvocation,
):readonly GeneralImageAsset[]|null {
  const binding=invocation.referenceBindings[0];
  if(source.role!=='source'||reference.role!=='reference'||protectionMask&&protectionMask.role!=='mask'||invocation.referenceBindings.length!==1||binding?.assetId!==reference.id||declared.filter(asset=>asset.role==='reference').length!==1||declared.filter(asset=>asset.role==='source').length!==1)return null;
  const supplied=[source,reference,...(protectionMask?[protectionMask]:[])];
  if(declared.length!==supplied.length||new Set(supplied.map(asset=>asset.id)).size!==supplied.length)return null;
  const ordered:GeneralImageAsset[]=[];
  for(const identity of declared){const asset=supplied.find(asset=>asset.id===identity.id);if(!asset||asset.name!==identity.name||asset.role!==identity.role||asset.width!==identity.width||asset.height!==identity.height)return null;ordered.push(asset);}
  const assets=parseGeneralImageAssets(ordered);
  return assets?Object.freeze(assets.map(asset=>Object.freeze(asset))):null;
}
