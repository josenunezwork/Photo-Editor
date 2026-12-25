import { useSyncExternalStore } from 'react';

import { clsx } from 'clsx';

import { MenuCheck, MenuReason } from '@/ui/primitives/menuParts';
import { MENU_ROW_DIM_CLASS } from '@/ui/primitives/menuStyles';

/** What a layer menu row needs of its entry to draw the marks and the words. */
type MarkedMenuItem = Parameters<LayerMenuGlyph>[0] & { readonly checked?: boolean; readonly label: string; readonly swatch?: string | null };

export type LayerMenuGlyph = typeof import('./layerMenuGlyphs').layerMenuGlyph;
let layerMenuGlyph: LayerMenuGlyph | null = null;
const waiting = new Set<() => void>();
/** Called when the panel is first reached, so the marks are there before a menu can be. Without them a menu is words only. */
export function loadLayerMenuGlyphs(): void {
  if (!layerMenuGlyph) void import('./layerMenuGlyphs').then((module) => { layerMenuGlyph = module.layerMenuGlyph; for (const tell of [...waiting]) tell(); }, () => undefined);
}

/** Asks for the marks and draws the menu again when they come: a menu opened before that showed none until it was opened a second time. */
export function useLayerMenuGlyphs(): void {
  useSyncExternalStore((tell) => { waiting.add(tell); loadLayerMenuGlyphs(); return () => { waiting.delete(tell); }; }, () => layerMenuGlyph);
}

/** The marks of one menu, or none: a column that most rows leave empty only pushes the words aside. */
export function layerMenuGlyphsFor(items: readonly MarkedMenuItem[]): LayerMenuGlyph | null {
  const glyphOf = layerMenuGlyph;
  if (!glyphOf || items.some((item) => item.checked !== undefined || item.swatch !== undefined)) return null;
  const rows = items.filter((item) => item.label !== '-');
  return rows.filter((item) => glyphOf(item)).length * 2 > rows.length ? glyphOf : null;
}

export function LayerContextMenuLabel({ glyphOf, item, reason = null, ticks }: { glyphOf: LayerMenuGlyph | null; item: MarkedMenuItem; reason?: string | null; ticks: boolean }) {
  const Glyph = glyphOf?.(item);
  // Only the lead marks and the label dim, so the reason under them stays readable.
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      {ticks || glyphOf || item.swatch !== undefined ? (
        <span className={clsx('flex shrink-0 items-center gap-2', MENU_ROW_DIM_CLASS, reason && 'self-start')}>
          {ticks ? <MenuCheck on={item.checked === true} /> : null}
          {glyphOf ? <span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center">{Glyph ? <Glyph className="h-4 w-4" /> : null}</span> : null}
          {item.swatch === undefined ? null : <span
            aria-hidden="true"
            className={clsx('h-3 w-3 shrink-0 rounded-sm', item.swatch === null && 'border border-dashed border-muted')}
            data-layer-label-swatch="true"
            style={item.swatch === null ? undefined : { backgroundColor: item.swatch }}
          />}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={clsx('block truncate', MENU_ROW_DIM_CLASS)}>{item.label}</span>
        {reason ? <MenuReason>{reason}</MenuReason> : null}
      </span>
    </span>
  );
}
