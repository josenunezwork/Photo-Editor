/** What happened to each held photo of a release, for the person or program that reads the end of the run and not the report. */
import { LIFESTYLE_SOURCE_HOLD, LOOSE_PIECE_HOLD } from './lifestyleSource';
import type { ReleasePersonReading } from './releasePersonCheck';

interface HeldRow {
  readonly source: string; readonly status: string; readonly reasons: readonly string[];
  /** What the last stage found. Prepare's guesses stand beside it in `reasons`, also where this stage found otherwise. */
  readonly methodReasons?: readonly string[];
  readonly draft?: { readonly stage?: string; readonly outputs: readonly { readonly path: string }[] }; readonly personCheck?: ReleasePersonReading;
}
/** More photos than this are left to the report. */
const MOST = 20;

/** The first that fits is said: what makes the photo unusable stands before what only spoils the draft. */
const WORDS: readonly (readonly [RegExp, string])[] = [
  [/unable to decode image|could not be decoded|could-not-be-decoded|decode-failed/iu, 'The file cannot be read as a picture. It may be damaged: ask for it again.'],
  [/worker lost|timed out/iu, 'The program stopped on this photo. Run the same command again.'],
  [/^run-incomplete$/u, 'The release did not finish this photo. Run the same command again.'],
  [/^paid-outline-refused\b/u, 'The online outline was refused for this photo.'],
  [/^paid-outline-/u, 'The online outline did not finish for this photo.'],
  [/^room-scene:ground-not-plain/u, 'The background is not plain, and the product could not be told from it.'],
  [/^(?:room-scene|busy-scene)/u, 'It shows a scene or a person, not one product on a plain ground.'],
  [/^loose-piece/u, 'Beside the product lies something small: a shadow, a logo or a loose part.'],
  [/more-than-one-product|multi-product|incomplete-pair/u, 'There is more than one product in it.'],
  [/enlargement|too-small/u, 'The product is too small in the photo for this size.'],
  [/^logo-uncertain/u, 'Something like a logo is in it, and it is not one that the photos of this folder share.'],
  [/^(?:vendor-mark|mark-|logo|source-mark)/u, 'A logo in it could not be taken off cleanly.'],
  [/overlay-text|margin-text|text-or-marks/u, 'There is writing in the photo.'],
  [/cropped-at-source-frame|clipped/u, 'The photo cuts the product off.'],
  [/low-contrast/u, 'The product has too little contrast against the background.'],
  [/outline-soft-patch|outline-uncertain|model-unsure|matte-confidence/u, 'The outline of the product is uncertain.'],
  [/^not-separated|no-subject|empty-subject|split-subject/u, 'The product could not be told from what is behind it.'],
  [/^components:|detached-ink-islands/u, 'Detached pieces were left outside the product.'],
  [/edge-disagreement/u, 'The outline does not follow the edge of the product. A part of it may be missing.'],
  [/outline-ragged/u, 'The outline is ragged where the photo shows no clear edge.'],
  [/part-torn/u, 'A part of the outline looks torn off or floats on its own.'],
  [/background-residual/u, 'Some of the old background is left at the edge or in the shadow of the product.'],
  [/^segmentation:fail/u, 'The product could not be told from what is behind it.'],
  [/^qualification:framing/u, 'The product did not pass the framing check.'],
];

/** Short labels (no trailing period) for review cards and filter pills, keeping every distinct hold reason visible. */
const LABELS: readonly (readonly [RegExp, string])[] = [
  [/unable to decode image|could not be decoded|could-not-be-decoded|decode-failed/iu, 'File cannot be read as a picture'],
  [/worker lost|timed out/iu, 'Program stopped on this photo'],
  [/^run-incomplete$/u, 'Run did not finish'],
  [/^paid-outline-refused\b/u, 'Online outline refused'],
  [/^paid-outline-/u, 'Online outline did not finish'],
  [/^room-scene:ground-not-plain/u, 'Background is not plain'],
  [/^(?:room-scene|busy-scene)/u, 'Scene or person, not one product'],
  [/^loose-piece/u, 'Something small beside the product'],
  [/more-than-one-product|multi-product|incomplete-pair/u, 'More than one product in photo'],
  [/enlargement|too-small/u, 'Product too small for output size'],
  [/^logo-uncertain/u, 'Something like a logo in photo'],
  [/^(?:vendor-mark|mark-|logo|source-mark)/u, 'Logo or mark could not be removed'],
  [/overlay-text|margin-text|text-or-marks/u, 'Text or writing in photo'],
  [/cropped-at-source-frame|(?<!output)clipped(?!\s*=\s*0\b)|outputClipped=(?!0\b)/iu, 'Product cut off at photo edge'],
  [/low-contrast/u, 'Low contrast against background'],
  [/outline-soft-patch|outline-uncertain|model-unsure|matte-confidence/u, 'Uncertain product outline'],
  [/^not-separated|no-subject|empty-subject|split-subject|^segmentation:fail/u, 'Product could not be separated from background'],
  [/^components:|detached-ink-islands/u, 'Detached pieces outside product'],
  [/edge-disagreement/u, 'Outline misses part of product edge'],
  [/outline-ragged/u, 'Ragged edge'],
  [/part-torn/u, 'Part of the outline looks torn off'],
  [/background-residual/u, 'Old background left at edge or shadow'],
  [/^qualification:framing/u, 'Framing check failed'],
];

export function heldLabels({ draft, personCheck, reasons: every }: HeldRow): string[] {
  const reasons = every.includes(LOOSE_PIECE_HOLD) ? every.filter((reason) => reason !== 'more-than-one-product') : every;
  if (personCheck?.verdict === 'person' && personCheck.samSeesPerson === undefined && draft && reasons.every((reason) => reason === LIFESTYLE_SOURCE_HOLD)) {
    return ['Flagged as a person (unconfirmed)'];
  }
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const reason of reasons) {
    const match = LABELS.find(([pattern]) => pattern.test(reason));
    const label = match ? match[1] : `Held for ${reason.split('(')[0]!}`;
    if (!seen.has(label)) { seen.add(label); labels.push(label); }
  }
  return labels.length ? labels : ['Held without a reason'];
}

export function heldWords({ draft, methodReasons = [], personCheck, reasons }: HeldRow): string {
  // The small finder of people takes a shoe or a bag for one now and then, and only a second model can overrule it.
  if (personCheck?.verdict === 'person' && personCheck.samSeesPerson === undefined && draft && reasons.every((reason) => reason === LIFESTYLE_SOURCE_HOLD)) {
    return 'The picture is finished and passed every other check, but the finder of people took something in it for a person, and no second model is set up here to confirm that. Look at it: if there is no person, only this check was wrong.';
  }
  // A person outweighs everything. Then the stage that gave up last says why; an earlier guess counts only where it says nothing.
  // "Perhaps a logo" is a doubt: a fault measured in the very picture the person looks at is said before it.
  const doubtOnly = methodReasons.length > 0 && methodReasons.every((reason) => reason.startsWith('logo-uncertain'));
  const seen = doubtOnly && draft?.stage === 'prepare' ? reasons.filter((reason) => reason.startsWith('render:')) : [];
  for (const said of [reasons.filter((reason) => reason === LIFESTYLE_SOURCE_HOLD), seen, methodReasons, reasons]) {
    const plain = said.filter((reason) => !/clipped=0|outputClipped=0/iu.test(reason));
    for (const [pattern, words] of WORDS) if (plain.some((reason) => pattern.test(reason))) return words;
  }
  return reasons.length ? `Held for ${reasons[0]!.split('(')[0]!}.` : 'Held without a reason.';
}

export function heldPhotosText(rows: readonly HeldRow[]): string {
  const held = rows.filter(({ status }) => status === 'held');
  if (held.length === 0) return '';
  const lines = held.slice(0, MOST).map((row) => {
    const picture = row.draft?.outputs.map(({ path }) => path).find((path) => /\.(?:png|jpe?g)$/iu.test(path));
    return `  ${row.source}: ${heldWords(row)}${picture ? ` Draft: ${picture}` : ''}`;
  });
  return ['Held photos (drafts are inside --out; a person accepts one with npm run catalogue:review):', ...lines,
    ...(held.length > MOST ? [`  … and ${String(held.length - MOST)} more in the report.`] : [])].join('\n');
}
