type Size = Readonly<{ width: number; height: number }>;
type Bounds = Readonly<{ x: number; y: number; width: number; height: number }>;
type Rect = Readonly<{ x: number; y: number; width: number; height: number }>;

const W = 36, H = 24, INSET = 1, MIN = 3;

/**
 * The locator's two rectangles in its 36x24 box: the photo letterboxed to the source's proportions, and the region
 * inside it, never drawn smaller than 3x3 and never outside the photo. Null when the source has no size.
 */
export function generalImageLocatorGeometry(bounds: Bounds, source: Size): { photo: Rect; region: Rect } | null {
  if (!(source.width > 0 && source.height > 0)) return null;
  const scale = Math.min((W - 2 * INSET) / source.width, (H - 2 * INSET) / source.height);
  const photo = { width: source.width * scale, height: source.height * scale, x: 0, y: 0 };
  photo.x = (W - photo.width) / 2;
  photo.y = (H - photo.height) / 2;
  const width = Math.min(photo.width, Math.max(MIN, bounds.width * scale));
  const height = Math.min(photo.height, Math.max(MIN, bounds.height * scale));
  const x = Math.min(photo.x + photo.width - width, Math.max(photo.x, photo.x + bounds.x * scale));
  const y = Math.min(photo.y + photo.height - height, Math.max(photo.y, photo.y + bounds.y * scale));
  return { photo, region: { x, y, width, height } };
}

/**
 * A data picture, not a family glyph: where one detected object sits in the photo. It carries the bounds sentence as
 * its accessible name, because it replaces that sentence on screen.
 */
export function GeneralImageRegionLocator({ bounds, source, label }: Readonly<{ bounds: Bounds; source: Size; label: string }>) {
  const geometry = generalImageLocatorGeometry(bounds, source);
  if (!geometry) return null;
  const { photo, region } = geometry;
  return <svg data-general-image-region-locator="true" role="img" aria-label={label} width={W} height={H} viewBox={`0 0 ${String(W)} ${String(H)}`} className="shrink-0 text-secondary">
    <title>{label}</title>
    <rect x={photo.x} y={photo.y} width={photo.width} height={photo.height} rx={3} fill="none" stroke="currentColor" strokeOpacity={0.35} strokeWidth={1} />
    <rect data-general-image-region-locator-area="true" x={region.x} y={region.y} width={region.width} height={region.height} rx={Math.min(1.5, region.width / 2, region.height / 2)} fill="var(--ask)" fillOpacity={0.85} />
  </svg>;
}
