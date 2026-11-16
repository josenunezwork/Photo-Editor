export interface LayerNameCandidate {
  name: string;
  parentId: string | null;
}

export function duplicateLayerNameDraft(layers: readonly LayerNameCandidate[], layer: LayerNameCandidate): string {
  const siblingNames = new Set(
    layers
      .filter((candidate) => candidate.parentId === layer.parentId)
      .map((candidate) => candidate.name),
  );
  const base = layer.name.replace(/\s+copy(?:\s+\d+)?$/i, '').trim() || layer.name.trim() || 'Layer';
  let name = base + ' copy';
  let index = 2;

  while (siblingNames.has(name)) {
    name = base + ' copy ' + index.toString();
    index += 1;
  }

  return name;
}

export const PASTED_IMAGE_NAME = 'Pasted Image';

export function pastedImageName(layers: readonly Pick<LayerNameCandidate, 'name'>[]): string {
  const names = new Set(layers.map((layer) => layer.name));
  let name = PASTED_IMAGE_NAME;
  let index = 2;
  while (names.has(name)) name = `${PASTED_IMAGE_NAME} ${index++}`;
  return name;
}
