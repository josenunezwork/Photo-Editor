import type { Size } from '@/lib/marketplace/types';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, HAND_BUILT_SIZES, validHandBuiltBackground,
  type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { sameProjectMethodSize } from '@/ui/projects/project-methods-lazy/projectMethodSizing';

/**
 * One-click changes to the suggested look, limited to settings the on-device look has today: the two backgrounds
 * the dialog offers (a hex colour must be six digits, so there is no transparent background), margin, the soft
 * shadow, and the dialog's size presets. What the dialog sets beyond them still reads here: a colour picked there is a
 * third, chosen "Custom" chip; the margin shows as the dialog's percentage; a removed shadow is kept through a soft
 * shadow on and off. Every change is made through the same two calls the dialog's settings form
 * makes (`updateSettings`, `usePhotoSize`), so a look adjusted here saves exactly as one adjusted in the dialog.
 */
export const LOOK_BACKGROUNDS = ['#ffffff', '#f2f2f2'] as const;
/** Five points of margin per step: about one sixth of the 5–45% range, visible on a sample at a glance. */
export const LOOK_ROOM_STEP = 0.05;
/** The size presets offered beside "Original size", from the dialog's own list. */
export const LOOK_SIZE_PRESETS = ['square-2000', 'square-1600', 'portrait-1600-2000'] as const;
export type LookSizeChoice = 'photos' | (typeof LOOK_SIZE_PRESETS)[number];
/** Changes made here that Undo Change can step back through. */
export const LOOK_HISTORY_LIMIT = 12;

export type LookChip =
  | { readonly kind: 'background'; readonly value: string }
  | { readonly kind: 'room'; readonly direction: 1 | -1 }
  | { readonly kind: 'shadow'; readonly on: boolean }
  | { readonly kind: 'size'; readonly value: LookSizeChoice };

export type LookShadowOff = Exclude<HandBuiltMethodSettings['shadow'], 'add'>;

/** The hook functions the dialog's settings form calls; `photoSize` is the size its "photos" choice resolves to. */
export interface LookSettingsForm {
  readonly settings: HandBuiltMethodSettings;
  readonly photoSize: Size | undefined;
  /**
   * What Soft Shadow off goes back to: the shadow the look had before it was turned on (Keep or the dialog's Remove).
   * Omitted only when the look has had a soft shadow all along; off then keeps the photo's own shadow.
   */
  readonly shadowOff?: LookShadowOff;
  readonly updateSettings: (next: HandBuiltMethodSettings) => void;
  readonly usePhotoSize: () => void;
}

/** A look as it was before a change: the settings, and whether its size followed the photos. */
export interface LookSnapshot {
  readonly settings: HandBuiltMethodSettings;
  readonly photoSize: boolean;
}

export interface LookChipView {
  /** The chosen background chip: one of `LOOK_BACKGROUNDS`, or the dialog's own colour (then `customBackground` too). */
  readonly background: string | null;
  /** A valid colour picked in the dialog that is neither chip's; it shows as a third, chosen "Custom" chip. */
  readonly customBackground: string | null;
  readonly size: LookSizeChoice | null;
  readonly sizes: readonly LookSizeChoice[];
  readonly shadow: boolean;
  readonly moreRoom: boolean;
  readonly lessRoom: boolean;
  /** The margin as the dialog's slider shows it: percent of each side, to one decimal. */
  readonly marginPercent: number;
}

const lookSize = (settings: HandBuiltMethodSettings) => settings.size ?? HAND_BUILT_DEFAULTS.size;
const followsPhotos = (settings: HandBuiltMethodSettings, photoSize: Size | undefined) =>
  Boolean(photoSize && sameProjectMethodSize(photoSize, lookSize(settings)));

/** The next margin one step out or in, or null at the end of the range. Rounded so steps never drift. */
export function steppedMargin(margin: number, direction: 1 | -1): number | null {
  const next = Math.round(Math.min(HAND_BUILT_MAX_MARGIN, Math.max(HAND_BUILT_MIN_MARGIN, margin + direction * LOOK_ROOM_STEP)) * 1000) / 1000;
  return Math.abs(next - margin) < 0.0005 ? null : next;
}

/** Which chips read as chosen for these settings. A preset equal to the photos' size is offered once, as "Original size". */
export function lookChipView(settings: HandBuiltMethodSettings, photoSize: Size | undefined): LookChipView {
  const size = lookSize(settings);
  const sizes: LookSizeChoice[] = [...(photoSize ? ['photos' as const] : []),
    ...LOOK_SIZE_PRESETS.filter(id => !photoSize || !sameProjectMethodSize(photoSize, HAND_BUILT_SIZES[id]))];
  const background = settings.background.toLowerCase();
  const chip = (LOOK_BACKGROUNDS as readonly string[]).includes(background);
  const custom = !chip && validHandBuiltBackground(settings.background);
  return {
    background: chip || custom ? background : null,
    customBackground: custom ? background : null,
    size: followsPhotos(settings, photoSize) ? 'photos' : LOOK_SIZE_PRESETS.find(id => sameProjectMethodSize(HAND_BUILT_SIZES[id], size)) ?? null,
    sizes,
    shadow: settings.shadow === 'add',
    moreRoom: steppedMargin(settings.margin, 1) !== null,
    lessRoom: steppedMargin(settings.margin, -1) !== null,
    marginPercent: Math.round(settings.margin * 1000) / 10,
  };
}

export function lookSnapshot(form: Pick<LookSettingsForm, 'settings' | 'photoSize'>): LookSnapshot {
  return { settings: form.settings, photoSize: followsPhotos(form.settings, form.photoSize) };
}

/** Makes one chip's change through the form's own calls; false when the chip changes nothing. */
export function applyLookChip(form: LookSettingsForm, chip: LookChip): boolean {
  const { settings } = form;
  const view = lookChipView(settings, form.photoSize);
  switch (chip.kind) {
    case 'background':
      if (view.background === chip.value.toLowerCase()) return false;
      form.updateSettings({ ...settings, background: chip.value });
      return true;
    case 'room': {
      const margin = steppedMargin(settings.margin, chip.direction);
      if (margin === null) return false;
      form.updateSettings({ ...settings, margin });
      return true;
    }
    case 'shadow':
      if (view.shadow === chip.on) return false;
      // Off puts back what the look had before (a removed shadow stays removed), never the defaults' value.
      form.updateSettings({ ...settings, shadow: chip.on ? 'add' : form.shadowOff ?? 'keep' });
      return true;
    case 'size':
      if (view.size === chip.value) return false;
      if (chip.value === 'photos') form.usePhotoSize();
      else form.updateSettings({ ...settings, size: HAND_BUILT_SIZES[chip.value] });
      return true;
  }
}

/** Undo Change: puts a snapshot back through the same calls (settings first, then the photos' size if it followed them). */
export function restoreLookSnapshot(form: LookSettingsForm, snapshot: LookSnapshot): void {
  form.updateSettings(snapshot.settings);
  if (snapshot.photoSize) form.usePhotoSize();
}

/**
 * How many photos of another size to mention: only while the look has the size of some of the photos ("Original Size"), which could
 * read as each photo keeping its own. A preset or custom size says by itself that every result gets it.
 */
export function otherSizeCount(view: Pick<LookChipView, 'size'>, otherPhotos: number): number {
  return view.size === 'photos' ? otherPhotos : 0;
}
