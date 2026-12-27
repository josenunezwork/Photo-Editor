import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { BatchExportOutputSummary } from './batchExportDimensions';

export const BATCH_EXPORT_DIMENSIONS_COPY = {
  unverified: (help: string) => `${help} Sizes not verified.`,
  native: (total: number, width: number, height: number, target: number | null) => {
    const subject = total === 1 ? '1 photo stays' : `All ${total} stay`;
    const smaller = target !== null && Math.max(width, height) < target ? `smaller than ${target}; ` : '';
    return `${subject} at ${dimensionText(width, height)} (${smaller}never enlarged)`;
  },
};

export function batchExportOutputHelp(summary: BatchExportOutputSummary, staticHelp: string): string {
  const { total, unknown, outcomes, target, buckets, enlargeToSquare } = summary;
  const [first] = buckets;
  if (unknown > 0 || !first) return BATCH_EXPORT_DIMENSIONS_COPY.unverified(staticHelp);

  const reduced = outcomes.reduced + outcomes['reduced-and-padded'];
  const enlarged = outcomes.enlarged + outcomes['enlarged-and-padded'];
  const padded = outcomes.padded + outcomes['reduced-and-padded'] + outcomes['enlarged-and-padded'];
  if (buckets.length === 1) {
    if (outcomes.unchanged === total) {
      return enlargeToSquare
        ? `${total === 1 ? '1 photo stays' : `All ${total} stay`} at ${dimensionText(first.width, first.height)}`
        : BATCH_EXPORT_DIMENSIONS_COPY.native(total, first.width, first.height, target);
    }
    const subject = total === 1 ? '1 photo exports' : `All ${total} export`;
    const changes = [
      reduced > 0 && (reduced === total ? 'reduced' : `${reduced} reduced`),
      enlarged > 0 && (enlarged === total ? 'enlarged' : `${enlarged} enlarged`),
      padded > 0 && (padded === total ? 'padded' : `${padded} padded`),
    ].filter(Boolean).join(', ');
    if (enlargeToSquare) return `${subject} at ${dimensionText(first.width, first.height)} (${changes})`;
    return `${subject} at ${dimensionText(first.width, first.height)} (${changes}; ${padded ? 'photos ' : ''}never enlarged)`;
  }

  const shown = buckets.slice(0, 3);
  const sizes = shown.map(({ width, height, count }) => `${count} at ${dimensionText(width, height)}`);
  const other = total - shown.reduce((sum, bucket) => sum + bucket.count, 0);
  if (other > 0) sizes.push(countNoun(other, 'photo at another size', 'photos at other sizes'));
  const changes = reduced > 0 ? `${reduced} reduced. ` : '';
  return `${countNoun(total, 'photo')} export at ${countNoun(buckets.length, 'size')} (${sizes.join(' · ')}). ${changes}Photos never enlarged.`;
}
