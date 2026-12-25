import { isWebpRefusalText } from '@/lib/export/exportDeliveryCopy';
import type { ExportFormat } from '@/lib/export/exportFormats';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

const OTHERS = [{ format: 'png', label: 'Use PNG' }, { format: 'jpeg', label: 'Use JPEG' }] as const satisfies readonly { format: ExportFormat; label: string }[];

/** When this photo cannot be saved as WebP, one click goes on with a format every browser writes. `reason` is the message shown beside it. */
export function ExportWebpRefusal({ format, reason, onChoose }: { format: ExportFormat; reason: string | null; onChoose: (format: ExportFormat) => void }) {
  // A set can hold a WebP beside another main format; changing the main one would not help it.
  if (format !== 'webp' || !isWebpRefusalText(reason)) return null;
  return OTHERS.map((other) => (
    <button className={BUTTON_SECONDARY} key={other.format} onClick={() => onChoose(other.format)} type="button">{other.label}</button>
  ));
}
