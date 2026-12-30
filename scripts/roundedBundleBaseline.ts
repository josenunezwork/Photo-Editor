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
// Rounding step plus 512 B, the maximum total shift an embedded commit id alone can cause.
export const ROUNDED_BASELINE_TOLERANCE_BYTES = ROUNDING_BYTES + 512;

export function roundBundleBaseline(mode: RoundedBundleBaseline['mode'], totals: BundleGrowthTotals): RoundedBundleBaseline {
  const round = (bytes: number): number => Math.round(bytes / ROUNDING_BYTES) * ROUNDING_BYTES;
  return {
    schemaVersion: 2,
    mode,
    totals: {
      entryGzipBytes: round(totals.entryGzipBytes),
      bootGzipBytes: round(totals.bootGzipBytes),
      precacheJsGzipBytes: round(totals.precacheJsGzipBytes),
    },
  };
}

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

export function findRoundedBaselineDrift(built: BundleGrowthTotals, pinned: BundleGrowthTotals): (keyof BundleGrowthTotals)[] {
  return (['entryGzipBytes', 'bootGzipBytes', 'precacheJsGzipBytes'] as const)
    .filter((key) => Math.abs(built[key] - pinned[key]) > ROUNDED_BASELINE_TOLERANCE_BYTES);
}
