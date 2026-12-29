/** The Brand Kits form: a kit as fields, and how the form follows its kit when another window changes it. */
import { withBrandKitField, type BrandKitContent, type BrandKitField } from '@/lib/library/brandKitMerge';
import { brandKitLook, type BrandKitV1 } from '@/lib/library/brandKitStore';
import { logoDraftOf, type LogoDraft } from './BrandKitLogo';

export const NO_LOOK = '__none__';
export const KEEP_CURRENT = '__keep__';

export interface FormState {
  /** The kit as this form knows it: what the person changed is the difference to it. Null for a new kit. */
  readonly editing: BrandKitV1 | null;
  /** The kit was deleted in another window; the next save puts it back. */
  readonly deletedElsewhere: boolean;
  readonly name: string;
  readonly lookKey: string;
  readonly swatches: string;
  readonly logo: LogoDraft;
  readonly logoDark: LogoDraft;
  /** Font stacks; empty when none is chosen. */
  readonly heading: string;
  readonly body: string;
}

/** The kit's field each form value edits. */
const KIT_FIELD = { name: 'name', lookKey: 'look', swatches: 'swatches', logo: 'logo', logoDark: 'logoDark', heading: 'heading', body: 'body' } as const satisfies Partial<Record<keyof FormState, BrandKitField>>;
const VALUES = Object.keys(KIT_FIELD) as (keyof typeof KIT_FIELD)[];

export const formOfKit = (editing: BrandKitV1 | null): FormState => ({
  editing, deletedElsewhere: false, name: editing?.name ?? '', lookKey: editing && brandKitLook(editing) ? KEEP_CURRENT : NO_LOOK, swatches: editing?.swatches.join(', ') ?? '',
  logo: logoDraftOf(editing?.logo), logoDark: logoDraftOf(editing?.logoDark), heading: editing?.fonts?.heading ?? '', body: editing?.fonts?.body ?? '',
});

/** A logo taken out again counts as nothing; one read in counts, whichever it is. */
const isTouched = (form: FormState, start: FormState, key: keyof typeof KIT_FIELD): boolean => {
  if (form[key] === start[key]) return false;
  return !((key === 'logo' || key === 'logoDark') && form[key].kind === 'none' && start[key].kind === 'none');
};

/** Whether leaving the form would lose something. */
export const formChanged = (form: FormState, start: FormState): boolean => VALUES.some(key => isTouched(form, start, key));

/**
 * The open form after its kit was changed in another window. Fields the person left alone show the kit as it is now. One
 * they changed stays, and `editing` keeps the value it started from, so that the save still sees two changes of one field.
 */
export function followKit(form: FormState, start: FormState, stored: BrandKitV1): { readonly form: FormState; readonly start: FormState } {
  if (!form.editing) return { form, start };
  const now = formOfKit(stored);
  const touched = VALUES.filter(key => isTouched(form, start, key));
  const pick = (source: FormState) => Object.fromEntries(touched.map(key => [key, source[key]])) as Partial<FormState>;
  const from = form.editing;
  const editing = { ...stored, ...touched.reduce<BrandKitContent>((kit, key) => withBrandKitField(kit, KIT_FIELD[key], from), stored) };
  return { form: { ...now, ...pick(form), editing }, start: { ...now, ...pick(start), editing } };
}
