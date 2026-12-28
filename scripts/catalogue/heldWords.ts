/** What happened to each held photo of a release, for the person or program that reads the end of the run and not the report. */
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';
import type { ReleasePersonReading } from './releasePersonCheck';

interface HeldRow {
  readonly source: string; readonly status: string; readonly reasons: readonly string[];
  readonly draft?: { readonly outputs: readonly { readonly path: string }[] }; readonly personCheck?: ReleasePersonReading;
}
/** More photos than this are left to the report. */
const MOST = 20;

/** The first that fits is said: what makes the photo unusable stands before what only spoils the draft. */
const WORDS: readonly (readonly [RegExp, string])[] = [
  [/could not be decoded|could-not-be-decoded|decode-failed/u, 'The file cannot be read as a picture. It may be damaged: ask for it again.'],
  [/worker lost|timed out/iu, 'The program stopped on this photo. Run the same command again.'],
  [/^(?:room-scene|busy-scene)/u, 'It shows a scene or a person, not one product on a plain ground.'],
  [/more-than-one-product|multi-product|incomplete-pair/u, 'There is more than one product in it.'],
  [/enlargement|too-small/u, 'The product is too small in the photo for this size.'],
  [/^(?:mark-|logo|source-mark)/u, 'A logo in it could not be taken off cleanly.'],
  [/overlay-text|margin-text|text-or-marks/u, 'There is writing in the photo.'],
  [/cropped-at-source-frame|clipped/u, 'The photo cuts the product off.'],
  [/^not-separated|no-subject|empty-subject|split-subject/u, 'The product could not be told from what is behind it.'],
  [/edge-disagreement/u, 'The outline does not follow the edge of the product. A part of it may be missing.'],
  [/outline-ragged/u, 'The outline is ragged where the photo shows no clear edge.'],
  [/part-torn/u, 'A part of the outline looks torn off or floats on its own.'],
  [/background-residual/u, 'Some of the old background is left at the edge or in the shadow of the product.'],
];

export function heldWords({ draft, personCheck, reasons }: HeldRow): string {
  // The small finder of people takes a shoe or a bag for one now and then, and only a second model can overrule it.
  if (personCheck?.verdict === 'person' && personCheck.samSeesPerson === undefined && draft && reasons.every((reason) => reason === LIFESTYLE_SOURCE_HOLD)) {
    return 'The picture is finished and passed every other check, but the finder of people took something in it for a person, and no second model is set up here to confirm that. Look at it: if there is no person, only this check was wrong.';
  }
  const plain = reasons.filter((reason) => !/clipped=0|outputClipped=0/iu.test(reason));
  for (const [pattern, words] of WORDS) if (plain.some((reason) => pattern.test(reason))) return words;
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
