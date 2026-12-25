import { useLayoutEffect, useState, type RefObject } from 'react';

import { isReadableTextStyle } from '@/lib/text/readableText';
import type { LayerStyle } from '@/model/Layer';

/** Longer than the list takes to close. */
const FOCUS_RETURN_MS = 600;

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
  const newestOf = () => new Set(styles.filter((style) => !isReadableTextStyle(style)).slice(-1).map((style) => style.id));
  const [stored, setStored] = useState<CardState>(() => ({ owner, ids, open: newestOf(), reveal: null, hold: false }));
  let cards = stored;
  if (stored.owner !== owner) {
    cards = { owner, ids, open: newestOf(), reveal: null, hold: false };
  } else if (ids.length !== stored.ids.length || ids.some((id, index) => id !== stored.ids[index])) {
    // The Readable switch sits further up, and what it adds is set there.
    const added = styles.filter((style) => !stored.ids.includes(style.id) && !isReadableTextStyle(style)).at(-1)?.id ?? null;
    cards = added === null || stored.hold
      ? { owner, ids, open: stored.open, reveal: null, hold: false }
      : { owner, ids, open: new Set([...stored.open, added]), reveal: added, hold: false };
  }
  // Settled during render, so a new card never paints folded first.
  if (cards !== stored) setStored(cards);

  const { reveal } = cards;
  useLayoutEffect(() => {
    if (reveal === null) return;
    const section = sectionRef.current;
    const show = () => {
      [...(section?.querySelectorAll<HTMLElement>('[data-layer-style-card]') ?? [])]
        .find((entry) => entry.dataset.layerStyleCard === reveal)?.scrollIntoView?.({ block: 'nearest' });
    };
    show();
    // A style from the list: the closing list hands focus back to its button, and the browser scrolls up to that.
    const refocused = () => { show(); stop(); };
    const stop = () => {
      window.clearTimeout(timer);
      section?.removeEventListener('focusin', refocused);
      window.removeEventListener('pointerdown', stop, true);
      window.removeEventListener('keydown', stop, true);
    };
    const timer = window.setTimeout(stop, FOCUS_RETURN_MS);
    section?.addEventListener('focusin', refocused);
    window.addEventListener('pointerdown', stop, true);
    window.addEventListener('keydown', stop, true);
    return stop;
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
