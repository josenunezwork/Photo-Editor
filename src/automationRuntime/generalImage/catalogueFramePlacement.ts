import { generalImageFramePreviewSize, planGeneralImageExpansion } from '@/lib/automation/generalImage/framing';
import { normRectToPixelRect } from '@/lib/automation/generalImage/measuredVerification';
import type { LayerProgram, PartAtlas, ReframeSpec } from '@/lib/automation/generalImage/layerProgramTypes';

const centreRequest = /(?:^|[.;!?]\s*)\s*(?:please\s+)?cent(?:er|re)\b([^.;!?]*)/iu;
const groupPlacement = /\b(?:both|together|group|logo|branding|watermark)\b/iu;
const keepBranding = /\b(?:keep|preserve|retain|leave)\b[^.!?;]*\b(?:logo|branding|watermark)\b/iu;
const spacing = /\b(\d+(?:\.\d+)?)\s*%\s+(?:of\s+)?(?:(?:white|empty|clear)\s+)?(?:space|margin(?:s)?|padding|breathing room)\b/giu;

/** Honor the product's margin with a padded frame when the full source fits at native scale. */
export function planCatalogueFramePlacement(program: LayerProgram, goal: string | undefined, atlas: PartAtlas): ReframeSpec | null {
  const spec = program.reframe;
  if (!goal || program.pre.length || program.post.length || !spec || spec.kind !== 'frame'
    || spec.expand || !spec.square || spec.width || spec.height || spec.margin === null || spec.marginPixels
    || typeof spec.padding === 'string' || !spec.subject || !('union' in spec.subject) || spec.subject.union.length !== 2
    || !keepBranding.test(goal)) return null;
  const centreClause = centreRequest.exec(goal)?.[1];
  if (!centreClause || groupPlacement.test(centreClause.split(/\b(?:and )?(?:keep|preserve|retain|leave)\b/iu)[0]!)) return null;

  // A different planned margin can be compensating for the combined extent. Only reuse a literal margin.
  const margins = [...goal.matchAll(spacing)];
  if (margins.length !== 1 || Number(margins[0]![1]) / 100 !== spec.margin) return null;
  const padding = spec.padding;
  const backdrop = atlas.getPartMeta?.({ part: 'backdrop' });
  if (!backdrop?.reliable || !backdrop.dominantRgb.every((channel, index) => channel === padding[index])) return null;

  const parts = spec.subject.union.map(ref => ('part' in ref || 'pick' in ref) && atlas.isReliable(ref)
    ? atlas.getPartMeta?.(ref) : null);
  const product = parts.find(part => part?.kind === 'product' && part.reliable);
  const logo = parts.find(part => part?.kind === 'logo' && part.reliable);
  if (!product || !logo) return null;

  const { width, height } = atlas.nativeSize;
  const box = normRectToPixelRect(product.box, width, height);
  const mark = normRectToPixelRect(logo.box, width, height);
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const unionX = (Math.min(box.x, mark.x) + Math.max(box.x + box.width, mark.x + mark.width)) / 2;
  const unionY = (Math.min(box.y, mark.y) + Math.max(box.y + box.height, mark.y + mark.height)) / 2;
  if (Math.abs(centerX - unionX) <= 1 && Math.abs(centerY - unionY) <= 1) return null;

  const side = Math.ceil(Math.max(box.width, box.height) / (1 - 2 * spec.margin));
  const left = Math.round(side / 2 - centerX);
  const top = Math.round(side / 2 - centerY);
  const expand = { left, top, right: side - width - left, bottom: side - height - top };
  // Whole-photo containment includes any logo antialiasing and unlabelled neighbors.
  if (Object.values(expand).some(edge => edge < 0)
    || !generalImageFramePreviewSize({ width: side, height: side })) return null;
  const preview = planGeneralImageExpansion(atlas.workingSize, atlas.nativeSize, expand);
  if (!preview || preview.scale !== 1 || preview.output.width !== preview.output.height
    || Math.abs(preview.output.width - side * atlas.workingSize.width / width) > 2
    || Math.abs(preview.output.height - side * atlas.workingSize.height / height) > 2) return null;
  return Object.freeze({
    kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding, expand: Object.freeze(expand),
  });
}
