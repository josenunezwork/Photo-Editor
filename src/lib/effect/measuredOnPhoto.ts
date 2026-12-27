import type { AutoEnhanceCommandLabel } from '@/lib/shell/autoEnhanceCopy';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

/**
 * Adjustments whose values were read from the open photo: Auto Levels, a white balance picked on a gray card. Pasted on
 * another photo they would correct a fault that photo does not have, so Paste Adjustments measures again what an Auto
 * command measured, and names the rest and leaves it out until asked. Session-scoped like the seed locks
 * (`seedLock.ts`): never written into a document.
 */
interface Measurement {
  /** What the person did to get the values, as Paste Adjustments names it. */
  readonly label: string;
  /** The measured settings. One changed by hand since makes the adjustment the person's own. */
  readonly params: AdjustmentNode['params'];
  /** The Auto command that finds the values for another photo; none for a measurement a person placed. */
  readonly command?: AutoEnhanceCommandLabel;
}

/** The measurements made inside an adjustment's own controls; the Auto commands go by their command's name. */
export const MEASURED_LABEL = { autoLensCorrection: 'Auto Lens Correction', autoLevels: 'Auto Levels', pickedWhiteBalance: 'Picked white balance' } as const;

const measurements = new Map<string, Measurement>();

export function noteMeasuredOnPhoto(nodeId: string, label: string, params: AdjustmentNode['params'], command?: AutoEnhanceCommandLabel): void {
  measurements.set(nodeId, { label, params, command });
}

/** How this adjustment was measured, or null when a person chose its settings. */
export function measurementOf(node: Pick<AdjustmentNode, 'id' | 'params'>): Measurement | null {
  const measurement = measurements.get(node.id);
  if (!measurement) return null;
  const isUnchanged = Object.entries(measurement.params).every(([name, value]) => JSON.stringify(node.params[name]) === JSON.stringify(value));
  return isUnchanged ? measurement : null;
}

export const measuredOnPhotoLabel = (node: Pick<AdjustmentNode, 'id' | 'params'>): string | null => measurementOf(node)?.label ?? null;
