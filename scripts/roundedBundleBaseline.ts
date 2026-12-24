// The small form of `scripts/bundle-baseline.json` (schemaVersion 2): the three totals the growth alarms compare,
// rounded, so the commit id a build embeds cannot change the file. `check-bundle-budget.ts` reads both forms.

/** The totals the growth alarms compare. */
export interface BundleGrowthTotals {
  readonly entryGzipBytes: number;
  readonly bootGzipBytes: number;
  readonly precacheJsGzipBytes: number;
}

export interface RoundedBundleBaseline {
  readonly schemaVersion: 2;
  readonly mode: 'standalone' | 'hosted' | 'agentic';
  readonly totals: BundleGrowthTotals;
}

const ROUNDING_BYTES = 1_000;
/** The rounding step plus the 512 B a commit id alone may move a total. */
export const ROUNDED_BASELINE_TOLERANCE_BYTES = ROUNDING_BYTES + 512;

/** `mode` is already checked by the caller; throws unless all three totals are whole multiples of the rounding step. */
export function parseRoundedBundleBaseline(
  totals: unknown,
  mode: RoundedBundleBaseline['mode'],
  sourceLabel: string,
): RoundedBundleBaseline {
  if (typeof totals !== 'object' || totals === null) throw new Error(`${sourceLabel}: totals must be an object.`);
  const read = (key: keyof BundleGrowthTotals): number => {
    const bytes: unknown = (totals as Partial<Record<string, unknown>>)[key];
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 0 || bytes % ROUNDING_BYTES !== 0) {
      throw new Error(`${sourceLabel}.totals.${key} must be a non-negative integer rounded to ${ROUNDING_BYTES.toString()} bytes.`);
    }
    return bytes;
  };
  return {
    schemaVersion: 2,
    mode,
    totals: {
      entryGzipBytes: read('entryGzipBytes'),
      bootGzipBytes: read('bootGzipBytes'),
      precacheJsGzipBytes: read('precacheJsGzipBytes'),
    },
  };
}

/** The totals of a build that a rounded baseline no longer describes. */
export function findRoundedBaselineDrift(built: BundleGrowthTotals, pinned: BundleGrowthTotals): (keyof BundleGrowthTotals)[] {
  return (['entryGzipBytes', 'bootGzipBytes', 'precacheJsGzipBytes'] as const)
    .filter((key) => Math.abs(built[key] - pinned[key]) > ROUNDED_BASELINE_TOLERANCE_BYTES);
}
