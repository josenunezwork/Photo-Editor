/**
 * Plain-language copy for recorded automations (draft ADR rec-automate,
 * decision 11). A person never sees "role", "binding" or "RoleProgram": every
 * step kind, placement, status, steering rule and hold reason reads the way a
 * person would say it.
 */

import type { AutomationCanvasAnchor } from '@/lib/automation/recipe/recipeTypes';
import type {
  RecordedBindingV1,
  RecordedConstraintV1,
  RecordedReferenceV1,
  RecordedRoleNameV1,
  RecordedStepKindV1,
  RecordedStepStatusV1,
} from './recordedAutomationTypes';
import type { RoleMatteExpr } from '@/lib/automation/generalImage/roleProgramTypes';

/** What each part of a photo is called on screen. */
export const RECORDED_PART_NAMES: Readonly<Record<RecordedRoleNameV1, string>> = Object.freeze({
  subject: 'the product',
  backdrop: 'the background',
  'cast-shadow': 'the shadow',
  'contact-shadow': 'the shadow under the product',
  'interior-holes': 'the gaps inside the product',
  hardware: 'the hooks and fittings',
  'corner-marks': 'the corner marks',
  'margin-text': 'the text around the edge',
  floor: 'the floor',
  wall: 'the wall',
  'glass-pane': 'the glass',
  person: 'the person',
  'learned-brand-marks': 'the logo',
  'brand-mark-slot': 'the logo spot',
  'full-frame': 'the whole photo',
});

export const RECORDED_STEP_KIND_COPY: Readonly<Record<RecordedStepKindV1, string>> = Object.freeze({
  'role-layer': 'Change part of the photo',
  reframe: 'Crop or resize',
  document: 'Add to the photo',
  crop: 'Crop the photo',
  canvas: 'Change the canvas size',
});

export const RECORDED_STEP_STATUS_COPY: Readonly<Record<RecordedStepStatusV1, string>> = Object.freeze({
  decided: 'Ready',
  'needs-decision': 'Needs a decision',
  'cannot-repeat': "This step can't be repeated on other photos",
});

/** Short chip names for each kind of placement, used in the chip menu. */
export const RECORDED_BINDING_KIND_COPY: Readonly<Record<RecordedBindingV1['kind'], string>> = Object.freeze({
  role: 'On every photo: the same part',
  'relative-box': 'Same spot on every photo',
  anchor: 'Same spot every time',
  frame: 'The same size frame around the product',
  literal: 'Exactly as recorded',
});

export const RECORDED_ANCHOR_COPY: Readonly<Record<AutomationCanvasAnchor, string>> = Object.freeze({
  'top-left': 'top left',
  top: 'top center',
  'top-right': 'top right',
  left: 'middle left',
  center: 'center',
  right: 'middle right',
  'bottom-left': 'bottom left',
  bottom: 'bottom center',
  'bottom-right': 'bottom right',
});

/** Why a photo was held for review instead of being changed. Keys are used by the replay lanes. */
export const RECORDED_HOLD_REASON_COPY = Object.freeze({
  'part-missing': "Couldn't find the product",
  'part-ambiguous': 'Found more than one product',
  'box-outside': 'The change would fall outside the photo',
  'box-too-thin': 'The box is too thin to change anything on this photo',
  'text-does-not-fit': 'Text would not fit under the product',
  'frame-enlarges': 'The photo would have to be made bigger',
  'canvas-cuts': 'The canvas size would cut into the photo',
  'canvas-larger': 'The photo is smaller than the canvas size',
  'canvas-too-large': 'The canvas would be too large',
  'has-person': 'Has a person',
  'people-unchecked': "Couldn't check for people on this device",
  'more-than-one-product': 'Has more than one product',
  'needs-the-app': 'This step needs the app; open the photo to finish it',
  'font-missing': "A font this automation uses isn't installed",
  'look-missing': "The Look this step uses isn't on this device",
  'cannot-repeat': "This step can't be repeated on other photos",
  unreadable: "Couldn't open this photo",
  'nothing-to-do': 'Nothing in this automation changes this photo',
} as const);

export type RecordedHoldReasonKeyV1 = keyof typeof RECORDED_HOLD_REASON_COPY;

/**
 * The sentence for one live hold (rec-steerpin): a missing part is named from RECORDED_PART_NAMES ("Couldn't find the
 * background"). Without a part it is the stored sentence, which stored project rows keep reading.
 */
export function recordedHoldSentenceV1(hold: Readonly<{ reason: RecordedHoldReasonKeyV1; part?: RecordedRoleNameV1 }>): string {
  if (hold.reason === 'part-missing' && hold.part !== undefined && hold.part !== 'subject') return "Couldn't find " + RECORDED_PART_NAMES[hold.part];
  if (hold.reason === 'box-too-thin' && hold.part !== undefined && hold.part !== 'subject') return 'The box on ' + RECORDED_PART_NAMES[hold.part] + ' is too thin to change anything on this photo';
  return RECORDED_HOLD_REASON_COPY[hold.reason];
}

/**
 * The sentence for a text that does not fit, from where the text is placed: "under the product" only for a text placed
 * under the product, otherwise on the photo, whose edge is what it did not fit inside.
 */
export function recordedTextHoldSentenceV1(binding: RecordedBindingV1 | null | undefined): string {
  const underProduct = binding?.kind === 'anchor' && binding.of !== 'canvas' && binding.of.role === 'subject' && binding.anchor.startsWith('bottom') && binding.offsetY >= 0;
  return underProduct ? RECORDED_HOLD_REASON_COPY['text-does-not-fit'] : 'Text would not fit on the photo';
}

/** What a result says of a photo that its size would have made bigger than the automation may. */
export function recordedKeptSizeCopyV1(scale: number): string {
  return scale > 1 ? 'Kept at ' + Number(scale.toFixed(2)).toString() + '× its own size' : 'Kept at its own size';
}

/** The families of a CSS font-family list, in order, unquoted: quoted names keep their commas; backslash escapes are honoured. */
export function recordedFontFamiliesV1(list: string): string[] {
  const families: string[] = [];
  let current = '';
  let quote: string | null = null;
  let quoted = false;
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i]!;
    if (ch === '\\' && i + 1 < list.length) { current += list[i + 1]; i += 1; continue; }
    if (quote) { if (ch === quote) quote = null; else current += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; quoted = true; continue; }
    if (ch === ',') { families.push(quoted ? current : current.trim()); current = ''; quoted = false; continue; }
    current += ch;
  }
  families.push(quoted ? current : current.trim());
  return families.map(family => family.trim()).filter(Boolean);
}

/** One family as a CSS list of one, so a name with commas or quotes survives a round trip through recordedFontFamiliesV1. */
export function recordedQuoteFontFamilyV1(family: string): string {
  return `"${family.replace(/[\\"]/g, ch => `\\${ch}`)}"`;
}

const FONT_NAME_MAX = 60;
/** Controls, format characters (bidi overrides and isolates, zero-width, BOM), default-ignorables (Hangul fillers, variation
 * selectors, U+034F), the braille blank, lone surrogates, line/paragraph separators and quotes. */
const FONT_NAME_DROP = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u3164\u115F\u1160\uFFA0"“”„‟″‶＂\u301D\u301E\u301F]/gu;

/** The font-missing hold naming its family: the first family of the list not ready (by `isReady`, else the first), unquoted,
 * invisible and quote characters dropped, at most 60 code points with an ellipsis. */
export function recordedFontMissingSentenceV1(font: string, isReady: (family: string) => boolean = () => false): string {
  const families = recordedFontFamiliesV1(font);
  const raw = families.find(family => !isReady(family)) ?? families[0] ?? '';
  const points = Array.from(raw.replace(FONT_NAME_DROP, '').replace(/\s+/g, ' ').trim());
  const family = points.length > FONT_NAME_MAX ? `${points.slice(0, FONT_NAME_MAX).join('').trimEnd()}…` : points.join('');
  return family ? `Font "${family}" isn't available on this device` : RECORDED_HOLD_REASON_COPY['font-missing'];
}

/** After "Automation saved", for a recording that started from a project photo. */
export const RECORDED_RUN_FROM_SAVE_COPY = Object.freeze({
  action: 'Run on this project',
  /** The tooltip: it opens Run Automation with this automation chosen; nothing runs until the person continues. */
  hint: 'Opens Run Automation for this project with this automation chosen. Nothing runs until you continue.',
} as const);

/** Messages for Open File, Save and Save to File. */
export const RECORDED_STORAGE_COPY = Object.freeze({
  saved: 'Automation saved',
  full: 'You have 50 automations. Delete one before saving another.',
  'rolled-back': 'There is no room left to save this automation. Nothing was changed.',
  uncertain: 'Saving did not finish. Check your saved automations before trying again.',
  unreadable: 'Your saved automations could not be read, so nothing was saved. Keep this one with Save to File, then reload the app.',
  invalid: 'Part of this automation is not valid, so it was not saved. Check its steps, then save again.',
  importRefused: 'This file could not be opened as an automation.',
  importMinted: 'This file has steps that only a recording made in this app can hold. Record those steps again.',
  importNeedsTrial: 'Try this automation on 3 photos before saving it.',
} as const);

function partName(reference: RecordedReferenceV1): string {
  return reference === 'canvas' ? 'the photo' : RECORDED_PART_NAMES[reference.role];
}

function areaName(where: RoleMatteExpr): string {
  if ('role' in where) {
    if (where.role === 'capability-mask') return 'the marked area';
    const name = RECORDED_PART_NAMES[where.role];
    return 'selection' in where && where.selection === 'one' ? 'one ' + name.replace(/^the /, '') + ' (hold if more than one)' : name;
  }
  if ('not' in where) return 'everything except ' + areaName(where.not);
  if ('part' in where) return 'the found object';
  if ('union' in where) return where.union.map(areaName).join(' and ');
  if ('ring' in where) return 'the edge of ' + areaName(where.ring);
  if ('holesOf' in where) return 'the gaps inside ' + areaName(where.holesOf);
  if ('box' in where) return where.of ? 'a fixed place on ' + areaName(where.of) : 'a fixed place';
  return 'the chosen area';
}

/** The chip text for one step's placement. */
export function describeRecordedBindingV1(binding: RecordedBindingV1): string {
  switch (binding.kind) {
    case 'role':
      if ('kind' in binding.where) {
        return binding.where.count === 'all'
          ? 'On every photo: every ' + binding.where.noun
          : 'On every photo: the ' + binding.where.noun;
      }
      return 'On every photo: ' + areaName(binding.where);
    case 'relative-box':
      return binding.of === 'canvas' ? 'Same spot on every photo' : 'Same spot on ' + partName(binding.of);
    case 'anchor':
      return binding.of === 'canvas'
        ? 'Same spot every time: ' + RECORDED_ANCHOR_COPY[binding.anchor] + ' of the photo'
        : 'Kept at the ' + RECORDED_ANCHOR_COPY[binding.anchor] + ' of ' + partName(binding.of);
    case 'frame':
      return 'The same size frame around the product';
    case 'literal':
      return 'Exactly as recorded';
  }
}

/**
 * The chip text for a steering rule as the sheet shows it: a pin that places a step names that step
 * ("Always: “Add text "SALE"” at the bottom right"), so the person sees what moves. Other rules read as
 * `describeRecordedConstraintV1`.
 */
export function describeRecordedSteerChipV1(constraint: RecordedConstraintV1, steps: readonly Readonly<{ id: string; say: string }>[]): string {
  const step = constraint.kind === 'pin' && 'binding' in constraint ? steps.find((candidate) => candidate.id === constraint.stepId) : undefined;
  if (!step || constraint.kind !== 'pin' || !('binding' in constraint) || constraint.binding.kind !== 'anchor') return describeRecordedConstraintV1(constraint);
  const { binding } = constraint;
  const where = binding.of === 'canvas'
    ? 'at the ' + RECORDED_ANCHOR_COPY[binding.anchor]
    : binding.anchor.startsWith('bottom') && binding.offsetY > 0 ? 'under ' + partName(binding.of)
      : 'at the ' + RECORDED_ANCHOR_COPY[binding.anchor] + ' of ' + partName(binding.of);
  return 'Always: “' + step.say + '” ' + where;
}

/** The chip text for one steering rule. */
export function describeRecordedConstraintV1(constraint: RecordedConstraintV1): string {
  switch (constraint.kind) {
    case 'hold-if':
      return constraint.role === 'person'
        ? 'Skip photos with a person → held for review'
        : 'Only photos with one product → others held for review';
    case 'policy': {
      const parts: string[] = [];
      if (constraint.logos === 'keep') parts.push('Keep logos');
      if (constraint.logos === 'remove') parts.push('Remove logos');
      if (constraint.shadow === 'keep') parts.push('Keep shadows');
      if (constraint.shadow === 'remove') parts.push('Remove shadows');
      if (constraint.shadow === 'add') parts.push('Add a shadow');
      if (constraint.maxEnlargement === 1) parts.push('Never make photos bigger');
      else if (constraint.maxEnlargement !== undefined) parts.push('Make photos at most ' + constraint.maxEnlargement.toString() + '× bigger');
      if (constraint.whenTooSmall === 'keep-size') parts.push('Keep small photos at their size');
      if (constraint.whenTooSmall === 'needs-check') parts.push('Hold small photos for review');
      return parts.join(', ');
    }
    case 'pin':
      return 'color' in constraint
        ? 'Always use this color: ' + constraint.color.rgb.join(', ')
        : 'Always: ' + describeRecordedBindingV1(constraint.binding).replace(/^On every photo: /, '');
    case 'frame':
      return 'Frame ' + constraint.width.toString() + ' × ' + constraint.height.toString() + ' px with a margin of '
        + Math.round(constraint.margin * 100).toString() + '%';
    case 'tone':
      return 'Match brightness across the set';
    case 'unmapped':
      return 'Not understood — this part is ignored';
  }
}
