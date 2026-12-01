type EscapeLayer = {
  order: number;
  peel: () => boolean;
  getDisclosure?: () => HTMLButtonElement | null;
};

const layers = new Set<EscapeLayer>();

export function registerProjectDetailEscapeLayer(order: number, peel: () => boolean, getDisclosure?: EscapeLayer['getDisclosure']): () => void {
  const layer = { order, peel, getDisclosure };
  layers.add(layer);
  return () => { layers.delete(layer); };
}

export function isProjectDetailDisclosureFocused(trigger: HTMLButtonElement | null | undefined): boolean {
  if (!trigger) return false;
  const { ownerDocument } = trigger;
  const panelId = trigger.getAttribute('aria-controls');
  return ownerDocument.activeElement === trigger
    || Boolean(panelId && ownerDocument.getElementById(panelId)?.contains(ownerDocument.activeElement));
}

/** Close a focused disclosure before peeling the default layers in order. */
export function peelProjectDetailEscape(): boolean {
  return [...layers]
    .map(layer => ({ layer, focused: isProjectDetailDisclosureFocused(layer.getDisclosure?.()) }))
    .sort((a, b) => Number(b.focused) - Number(a.focused) || a.layer.order - b.layer.order)
    .some(({ layer }) => layer.peel());
}
