import { arrowText, countNoun } from '@/lib/shell/copyFormat';


export function layerDuplicatePath(parts: readonly { position: number; name: string; }[]): string {
  return parts.map((part) => `${part.position.toString()}. “${part.name}”`).reduce(
    (path, part) => path ? arrowText(path, part) : part, ''
  );
}

export function layerDuplicateScopeText(layers: number, rasters: number, masks: number): string {
  return [countNoun(layers, 'layer'), countNoun(rasters, 'raster source'), countNoun(masks, 'mask')].join(' · ');
}

export function layerDuplicateRowText(typeLabel: string, mask: boolean): string {
  return mask ? `${typeLabel} · Mask included` : typeLabel;
}

export function layerDuplicatePublishedText(name: string, path: string): string {
  return `Created “${name}” at ${path}. The copy became the active layer.`;
}
