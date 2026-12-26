import { BRAND_CORAL, brandArches, brandDoor, type BrandDetail } from '@/lib/brandDrawing';

/**
 * The app's logo in the ink of its place, the door always coral. `detail` says how finely it is drawn: from 24 px on, bring a
 * finer drawing from `brandDrawingDetailed.ts`, which the first screen must not load.
 */
export function BrandMark({ className, detail = 'small', size }: { className?: string; detail?: BrandDetail; size: number }) {
  return (
    <svg aria-hidden="true" className={className} height={size} viewBox="0 0 100 100" width={size}>
      <path d={brandArches(detail).join('')} fill="currentColor" />
      <path d={brandDoor(detail)} fill={BRAND_CORAL} />
    </svg>
  );
}
