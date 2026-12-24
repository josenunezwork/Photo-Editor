import { useLayoutEffect, useState, type RefObject } from 'react';

import type { LayerStyle } from '@/model/Layer';

interface CardState {
  owner: string;
  ids: readonly string[];
  open: ReadonlySet<string>;
  /** The card a new style just opened, until it has been scrolled into view. */
  reveal: string | null;
  /** The next change came from a preset tile, which must stay under the pointer: no card opens or scrolls. */
  hold: boolean;
}

/**
 * Which style cards show their controls. A layer opens on its newest style with the rest folded to their summary; a
 * style that arrives (added, pasted, duplicated, from a preset) opens and scrolls into view, and no card the person
 * opened or folded changes under them.
 */
export function useLayerStyleCards(owner: string, styles: readonly LayerStyle[], sectionRef: RefObject<HTMLElement | null>) {
  const ids = styles.map((style) => style.id);
  const newestOf = (owned: readonly string[]) => new Set(owned.slice(-1));
  const [stored, setStored] = useState<CardState>(() => ({ owner, ids, open: newestOf(ids), reveal: null, hold: false }));
  let cards = stored;
  if (stored.owner !== owner) {
    cards = { owner, ids, open: newestOf(ids), reveal: null, hold: false };
  } else if (ids.length !== stored.ids.length || ids.some((id, index) => id !== stored.ids[index])) {
    const added = ids.filter((id) => !stored.ids.includes(id)).at(-1) ?? null;
    cards = added === null || stored.hold
      ? { owner, ids, open: stored.open, reveal: null, hold: false }
      : { owner, ids, open: new Set([...stored.open, added]), reveal: added, hold: false };
  }
  // Settled during render, so a new card never paints folded first.
  if (cards !== stored) setStored(cards);

  const { reveal } = cards;
  useLayoutEffect(() => {
    if (reveal === null) return;
    const card = [...(sectionRef.current?.querySelectorAll<HTMLElement>('[data-layer-style-card]') ?? [])]
      .find((entry) => entry.dataset.layerStyleCard === reveal);
    card?.scrollIntoView?.({ block: 'nearest' });
  }, [reveal, sectionRef]);

  return {
    isOpen: (id: string) => cards.open.has(id),
    /** Call beside the store write a preset tile makes. */
    holdForPreset: () => setStored((current) => ({ ...current, hold: true })),
    toggle: (id: string) => setStored((current) => {
      const open = new Set(current.open);
      if (!open.delete(id)) open.add(id);
      return { ...current, open };
    }),
  };
}
