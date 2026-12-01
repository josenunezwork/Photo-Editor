type EscapeLayer = { order: number; peel: () => boolean };

const layers = new Set<EscapeLayer>();

export function registerProjectDetailEscapeLayer(order: number, peel: () => boolean): () => void {
  const layer = { order, peel };
  layers.add(layer);
  return () => { layers.delete(layer); };
}

/** The first open layer in ascending order consumes Escape. */
export function peelProjectDetailEscape(): boolean {
  return [...layers].sort((a, b) => a.order - b.order).some(layer => layer.peel());
}
