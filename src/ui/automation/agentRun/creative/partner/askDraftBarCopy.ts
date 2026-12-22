import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/** The device draft's own words on the result bar; its name, Before, Discard and Keep stay in `askCopy.ts`. */
export const ASK_DRAFT_BAR_COPY = Object.freeze({
  /** Beside the name while a Keep settles; short so the name keeps its room (the panel says it in full). */
  keeping: 'Keeping…',
  /** A Keep the host refused; read beside the name on the bar and in the panel's Keep row, for that draft only. */
  keepFailed: 'Not kept. Try Keep again.',
  /** The photo could not be read to check the draft, after several tries. */
  unchecked: 'Can’t check yet.',
  uncheckedReason: 'I can’t read the photo right now, so this draft isn’t checked and can’t be kept yet. You can discard it or ask again.',
  /** The draft's check ended and could not show that every drafted part is on the photo. */
  unproven: 'Can’t be confirmed.',
  unprovenReason: 'I can’t confirm this draft does what you asked, so it can’t be kept. Discard it, or ask again in other words.',
  /** A Keep's History step, named as the bar named its draft. */
  historyLabel: (name: string) => `Ask: ${name}`,
  /** The draft named by what is on the photo now: "Warmer +33%". */
  stateName: (label: string, amount: string) => `${label} ${amount}`,
});

/** One whole-photo slider the bar can name by its value; the words read in the direction the value moves. */
const STATE_FIELDS: Readonly<Record<string, Readonly<{ kind: string; more: string; less: string }>>> = Object.freeze({
  temperaturePermille: { kind: 'temperature', more: 'Warmer', less: 'Cooler' },
  tintPermille: { kind: 'temperature', more: 'More magenta', less: 'Greener' },
  brightnessPermille: { kind: 'brightness-contrast', more: 'Brighter', less: 'Darker' },
  contrastPermille: { kind: 'brightness-contrast', more: 'More contrast', less: 'Less contrast' },
  vibrancePermille: { kind: 'vibrance', more: 'More vivid', less: 'Less vivid' },
  saturationPermille: { kind: 'vibrance', more: 'More saturated', less: 'Less saturated' },
});
/** A second change this much smaller than the first is a helper of it. */
const STATE_DOMINANCE = 3;
/** Colour changes Ask pairs with a smaller light change of its own (a warmer photo is also darkened for headroom). */
const COLOUR_FIELDS = new Set(['temperaturePermille', 'tintPermille', 'vibrancePermille', 'saturationPermille']);
const LIGHT_HELPER_FIELDS = new Set(['brightnessPermille', 'contrastPermille']);
/** The reply names two changes or more ("Warmer and brighter", "Brighter; more contrast"), not one with its amount. */
const SEVERAL_CHANGES = /\band\b|;|,(?!\s*[+−-]?\d)/u;

/** The draft as one named amount: a label and a signed per-cent of the slider's range. */
export interface AskDraftState { readonly label: string; readonly percent: number }

/**
 * Names the draft by what its graph holds now, not by the words of the last reply: "Warmer +33%" after "a bit more",
 * where the reply said "A little warmer". Only a draft that is one whole-photo slider (or one clearly ahead of small
 * helpers) has such a name; anything else (a look, an area, several changes) returns null and keeps the reply's name.
 * On top of a Keep (`kept`: its operations by instance) the words say which way the slider moved from the kept value:
 * contrast kept at +18% and taken to +9% is "Less contrast +9%".
 */
export function askDraftState(graph: CreativeAssignmentGraphV1 | null | undefined, reply = '', kept: ReadonlyMap<string, string> | null = null): AskDraftState | null {
  // The words only veto: a draft the reply calls two changes keeps the reply's name.
  if (!graph || graph.regions.length > 0 || SEVERAL_CHANGES.test(reply)) return null;
  const found: { field: string; value: number; moved: number }[] = [];
  for (const operation of graph.operations) {
    if (operation.scope.kind !== 'whole-photo') return null;
    const values = operation as unknown as Readonly<Record<string, unknown>>;
    const was = JSON.parse(kept?.get(operation.instanceId) ?? '{}') as Readonly<Record<string, unknown>>;
    let named = false;
    for (const [field, words] of Object.entries(STATE_FIELDS)) {
      if (words.kind !== operation.kind) continue;
      named = true;
      const value = values[field];
      if (typeof value === 'number' && Number.isFinite(value) && value !== 0) found.push({ field, value, moved: typeof was[field] === 'number' ? value - was[field] : value });
    }
    if (!named) return null;
  }
  const colour = Math.max(0, ...found.filter(item => COLOUR_FIELDS.has(item.field)).map(item => Math.abs(item.value)));
  const primary = found.filter(item => !(LIGHT_HELPER_FIELDS.has(item.field) && Math.abs(item.value) <= colour));
  primary.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const [first, second] = primary;
  if (!first || second && Math.abs(first.value) < Math.abs(second.value) * STATE_DOMINANCE) return null;
  const percent = Math.round(first.value / 10);
  if (percent === 0) return null;
  const words = STATE_FIELDS[first.field]!;
  return { label: (first.moved || first.value) > 0 ? words.more : words.less, percent };
}

/** A look as a short label: "Brighter, +0.35 EV." reads "Brighter", since the amount is what the slider beside it changes. */
export function askLookLabel(description: string): string {
  return description.trim().replace(/\.$/u, '').replace(/\s*\(“[^)]*”\)$/u, '').replace(/,\s*[+−-]?\d[\d.,]*\s*(?:%|EV)$/u, '');
}

/** A name written elsewhere (an engine, or a reply saved by an earlier version) may say "+26 %"; the bar reads "+26%". */
export function askDraftBarTightPercents(name: string): string {
  return name.replace(/(\d)\s+%/gu, '$1%');
}
