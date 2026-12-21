import { createContext, useContext, useLayoutEffect, useRef } from 'react';

/**
 * One press a project component hands to the kept row. `onPress` is the component's own handler, called unchanged:
 * the row only draws the button, so Save, Save & Next Photo and the repeat offer keep their one code path each.
 */
export interface AskKeptOffer {
  readonly label: string;
  readonly onPress: () => void;
  readonly ariaLabel?: string;
  readonly title?: string;
  /** Drawn as `aria-disabled`, never native `disabled`, so a pressed button keeps focus while it works. */
  readonly busy?: boolean;
  /** Marks the button for the components' own attributes (`data-ask-project-repeat`, ...). */
  readonly data?: Readonly<Record<string, string>>;
}

/** What the project save line hands over while the photo has unsaved kept edits (`AskProjectSave`). */
export interface AskKeptSaveOffers {
  readonly sentence: string;
  /** Null on the project's last photo. */
  readonly saveAndNext: AskKeptOffer | null;
  readonly save: AskKeptOffer;
}

/** What the project's next step hands over under a kept project photo (`AskProjectNextStep`). */
export interface AskKeptRunOffers {
  /** The offer's sentence, or the step's own line when there is nothing to offer. */
  readonly sentence: string;
  /** Null when there is nothing to repeat. */
  readonly repeat: AskKeptOffer | null;
  readonly back: AskKeptOffer;
}

export interface AskKeptOffers {
  readonly save?: AskKeptSaveOffers | null;
  readonly run?: AskKeptRunOffers | null;
}

export type AskKeptControl =
  | { readonly kind: 'save-and-next' | 'save' | 'repeat'; readonly offer: AskKeptOffer }
  | { readonly kind: 'export' | 'apply-to-others' | 'edit' };

export interface AskKeptStep {
  readonly primary: AskKeptControl | null;
  readonly secondary: AskKeptControl | null;
  /** One quiet sentence with no buttons in it. */
  readonly note: string | null;
}

/**
 * The kept moment's one step: one filled control, at most one quiet one beside it, one sentence. An unsaved project
 * photo saves first (the repeat offer waits until it is saved); a saved one offers the repeat with Export beside it;
 * a lone photo exports, with Apply to Other Photos… or else the one edit chip beside it.
 */
export function askKeptStep({ offers, exportOffered, applyOffered, editOffered }: Readonly<{
  offers: AskKeptOffers; exportOffered: boolean; applyOffered: boolean; editOffered: boolean;
}>): AskKeptStep {
  const exportControl = exportOffered ? { kind: 'export' as const } : null;
  const { save, run } = offers;
  if (save) {
    return save.saveAndNext
      ? { primary: { kind: 'save-and-next', offer: save.saveAndNext }, secondary: { kind: 'save', offer: save.save }, note: save.sentence }
      : { primary: { kind: 'save', offer: save.save }, secondary: exportControl, note: save.sentence };
  }
  if (run?.repeat) return { primary: { kind: 'repeat', offer: run.repeat }, secondary: exportControl, note: run.sentence };
  return {
    primary: exportControl,
    secondary: applyOffered ? { kind: 'apply-to-others' } : editOffered ? { kind: 'edit' } : null,
    note: run?.sentence ?? null,
  };
}

/**
 * The kept row's seat. `seated` is true only where the row that draws these offers is mounted, so a component outside
 * it (after Undo, in set review, in a host with no row) draws its own buttons as before and nothing is lost.
 */
export interface AskKeptSeat {
  readonly seated: boolean;
  readonly report: <K extends keyof AskKeptOffers>(key: K, value: AskKeptOffers[K]) => void;
}

export const AskKeptSeatContext = createContext<AskKeptSeat>({ seated: false, report: () => undefined });

type Offered = AskKeptSaveOffers | AskKeptRunOffers;

/** Every offer's handler behind a stable wrapper that calls the newest render's closure, so a report is per change, not per render. */
function stable<T extends Offered>(value: T, latest: { current: T | null }): T {
  const wrap = (pick: (from: T) => AskKeptOffer | null): AskKeptOffer | null => {
    const offer = pick(value);
    return offer ? { ...offer, onPress: () => { const now = latest.current ? pick(latest.current) : null; now?.onPress(); } } : null;
  };
  if ('save' in value) {
    return { ...value, save: wrap(from => (from as AskKeptSaveOffers).save)!, saveAndNext: wrap(from => (from as AskKeptSaveOffers).saveAndNext) } as T;
  }
  return { ...value, repeat: wrap(from => (from as AskKeptRunOffers).repeat), back: wrap(from => (from as AskKeptRunOffers).back)! } as T;
}

function shape(value: Offered | null): string {
  return JSON.stringify(value, (_key, item: unknown) => (typeof item === 'function' ? undefined : item));
}

/**
 * Hands `value` to the kept row while seated and returns whether the row draws it; the caller then leaves its own
 * buttons out. Unseating or unmounting takes the offer back.
 */
export function useAskKeptSeat<K extends keyof AskKeptOffers>(key: K, value: NonNullable<AskKeptOffers[K]> | null): boolean {
  const { seated, report } = useContext(AskKeptSeatContext);
  const latest = useRef<Offered | null>(null);
  latest.current = value;
  const handed = seated && value !== null;
  const signature = handed ? shape(value) : '';
  useLayoutEffect(() => {
    if (!handed || latest.current === null) return;
    report(key, stable(latest.current, latest as { current: Offered | null }) as AskKeptOffers[K]);
    return () => report(key, null);
  }, [handed, key, report, signature]);
  return handed;
}

/** Renders nothing; hands `value` to the kept row while seated. For components whose offers exist only after early returns. */
export function AskKeptSeatReport<K extends keyof AskKeptOffers>({ slot, value }: Readonly<{ slot: K; value: NonNullable<AskKeptOffers[K]> }>): null {
  useAskKeptSeat(slot, value);
  return null;
}
