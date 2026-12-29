import { dimensionText } from '@/lib/shell/copyFormat';
import {
  type SceneModelDescription,
} from './sceneModelTypes';

/**
 * Formats a SceneModelDescription into a compact, deterministic text block with 1-based pick numbers
 * suitable for stateless Plan and Review turns.
 */
export function formatSceneModelSummary(description: SceneModelDescription): string {
  const lines: string[] = [];
  const bgRgb = description.backdropRgb ? ` rgb(${description.backdropRgb.join(',')})` : '';
  const tilt = description.tiltDegrees !== null
    ? `tilt=${description.tiltDegrees.toFixed(2)}deg(${description.tiltAxis ?? 'auto'})`
    : 'tilt=plumb';
  const persp = description.hasPerspectiveSlope
    ? ` perspective-slope(div=${(description.axisDivergenceDegrees ?? 0).toFixed(1)}deg)`
    : '';
  const panes = description.glassPaneCount !== null ? ` glassPanes=${description.glassPaneCount}` : '';
  lines.push(
    `Scene ${dimensionText(description.native.width, description.native.height)} (work ${dimensionText(description.working.width, description.working.height)}) `
    + `backdrop=${description.backdrop}${bgRgb} ${tilt}${persp}${panes}`,
  );
  if (description.parts.length > 0) {
    lines.push('Parts (pick # and 0..10000 bounds):');
    for (const part of description.parts) {
      const b = part.bounds;
      const flags = [
        part.surface,
        part.periodic ? 'periodic' : null,
        part.reflective ? 'reflective' : null,
        part.unreliable ? 'unreliable' : null,
      ].filter(Boolean).join(',');
      lines.push(
        `- #${part.pick} ${part.name} [${part.kind}] box=(${b.left},${b.top},${b.right},${b.bottom}) `
        + `cov=${(part.coverage * 100).toFixed(1)}% surf=${flags} rgb=(${part.dominantRgb.join(',')}) conf=${part.confidence.toFixed(2)}`,
      );
    }
  }
  if (description.relations.length > 0) {
    lines.push(`Relations: ${description.relations.join('; ')}`);
  }
  return lines.join('\n');
}
