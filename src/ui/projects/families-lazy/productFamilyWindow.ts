
export interface ProductFamilyRow {
  readonly sectionId: string;
  readonly start: number;
  readonly end: number;
  readonly top: number;
  readonly height: number;
  readonly offset: number;
  readonly key: string;
}

interface Section {
  readonly id: string;
  readonly photos: readonly { readonly id: string }[];
  readonly top: number;
  readonly width: number;
  readonly tileHeight: number;
  readonly gap: number;
}

export interface ProductFamilyLayout {
  readonly rows: readonly ProductFamilyRow[];
  readonly heights: ReadonlyMap<string, number>;
  readonly photoRows: ReadonlyMap<string, readonly ProductFamilyRow[]>;
}

export interface ProductFamilyViewport { readonly top: number; readonly height: number }

export function buildProductFamilyLayout(sections: readonly Section[], tileWidth: number): ProductFamilyLayout {
  const rows: ProductFamilyRow[] = [];
  const heights = new Map<string, number>();
  const photoRows = new Map<string, ProductFamilyRow[]>();
  for (const section of sections) {
    const gap = Number.isFinite(section.gap) ? Math.max(0, section.gap) : 8;
    const height = Number.isFinite(section.tileHeight) && section.tileHeight > 0 ? section.tileHeight : 184;
    const columns = Number.isFinite(section.width) && section.width > 0 && tileWidth > 0
      ? Math.max(1, Math.floor((section.width + gap) / (tileWidth + gap))) : 1;
    for (let start = 0, index = 0; start < section.photos.length; start += columns, index++) {
      const row = { sectionId: section.id, start, end: Math.min(start + columns, section.photos.length),
        top: section.top + index * (height + gap), height, offset: index * (height + gap), key: `${section.id}:${index}` };
      rows.push(row);
      for (const photo of section.photos.slice(row.start, row.end)) {
        const occurrences = photoRows.get(photo.id) ?? [];
        occurrences.push(row);
        photoRows.set(photo.id, occurrences);
      }
    }
    heights.set(section.id, Math.max(0, Math.ceil(section.photos.length / columns) * (height + gap) - gap));
  }
  return { rows, heights, photoRows };
}

export function selectProductFamilyRows(
  layout: ProductFamilyLayout,
  viewport: ProductFamilyViewport | null,
  pins: readonly (string | null | undefined)[],
): readonly ProductFamilyRow[] {
  const selected = new Set<ProductFamilyRow>();
  for (const id of pins) if (id) for (const row of layout.photoRows.get(id) ?? []) selected.add(row);
  if (!viewport || !Number.isFinite(viewport.top) || !(viewport.height > 0)) {
    // Unmeasured layouts use single-photo rows so pins can displace bootstrap tiles without exceeding the cap.
    let remaining = 96 - [...selected].reduce((count, row) => count + row.end - row.start, 0);
    for (const row of layout.rows) {
      if (!selected.has(row) && row.end - row.start <= remaining) {
        selected.add(row);
        remaining -= row.end - row.start;
      }
    }
  } else {
    let low = 0;
    let high = layout.rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const row = layout.rows[mid]!;
      if (row.top + row.height < viewport.top) low = mid + 1;
      else high = mid;
    }
    for (let index = Math.max(0, low - 1); index < layout.rows.length; index++) {
      const row = layout.rows[index]!;
      selected.add(row);
      if (row.top > viewport.top + viewport.height) break;
    }
  }
  return layout.rows.filter(row => selected.has(row));
}

/** The photos whose tile a box touches, in the coordinates of the rows' own `top`, mounted or not. */
export function productFamilyPhotosInBox(
  layout: ProductFamilyLayout,
  sections: readonly { readonly id: string; readonly photos: readonly { readonly id: string }[] }[],
  tile: { readonly left: number; readonly width: number; readonly gap: (sectionId: string) => number },
  box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
): string[] {
  const photos = new Map(sections.map(section => [section.id, section.photos]));
  const found: string[] = [];
  for (const row of layout.rows) {
    if (row.top + row.height <= box.top || row.top >= box.bottom) continue;
    const stride = tile.width + tile.gap(row.sectionId);
    for (let at = row.start; at < row.end; at++) {
      const left = tile.left + (at - row.start) * stride;
      if (left < box.right && left + tile.width > box.left) found.push(photos.get(row.sectionId)![at]!.id);
    }
  }
  return found;
}

/** The photo an arrow key moves to: Left and Right in reading order, Up and Down by row across product groups. */
export function productFamilyArrowTarget(
  layout: ProductFamilyLayout,
  shown: readonly { readonly id: string }[],
  id: string,
  key: string,
): string | null {
  const index = shown.findIndex(photo => photo.id === id);
  if (index < 0) return null;
  if (key === 'Home') return shown[0]!.id;
  if (key === 'End') return shown[shown.length - 1]!.id;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return shown[index + (key === 'ArrowLeft' ? -1 : 1)]?.id ?? null;
  // Rows follow the shown order, so a row's first photo is found by counting the photos in the rows before it.
  let before = 0;
  for (let at = 0; at < layout.rows.length; at++) {
    const row = layout.rows[at]!;
    const count = row.end - row.start;
    if (index < before + count) {
      const next = layout.rows[key === 'ArrowUp' ? at - 1 : at + 1];
      if (!next) return null;
      const nextStart = key === 'ArrowUp' ? before - (next.end - next.start) : before + count;
      return shown[nextStart + Math.min(index - before, next.end - next.start - 1)]?.id ?? null;
    }
    before += count;
  }
  return null;
}

export function productFamilyRevealOffset(
  row: Pick<ProductFamilyRow, 'top' | 'height'>,
  viewport: ProductFamilyViewport,
  block: ScrollLogicalPosition = 'nearest',
): number {
  if (block === 'center') return Math.max(0, row.top + (row.height - viewport.height) / 2);
  if (block === 'start') return Math.max(0, row.top);
  if (block === 'end') return Math.max(0, row.top + row.height - viewport.height);
  if (row.top < viewport.top) return Math.max(0, row.top);
  if (row.top + row.height > viewport.top + viewport.height) return Math.max(0, row.top + row.height - viewport.height);
  return viewport.top;
}
