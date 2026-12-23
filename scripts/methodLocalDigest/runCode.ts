// The code identity a command-line run stores, so a resumed run never mixes results of two versions of the code. It binds
// what the command line itself runs; a Look's own proof binds only the code its steps run in the browser.
import { codeDigest, type CodePart } from './codeParts';
import fingerprints from './entries/fingerprints.json';

const LOOK_RUN: readonly CodePart[] = ['look', 'tone', 'role', 'cli', 'decode-cli', 'decode-colour'];
const FOREIGN: readonly { readonly name: RegExp; readonly parts: readonly CodePart[] }[] = [
  { name: /\.tiff?$/iu, parts: ['decode-tiff'] },
  { name: /\.(?:heic|heif|hif|avif)$/iu, parts: ['decode-heic', 'decode-raw'] },
];
const PLAIN = /\.(?:jpe?g|jpe|png|webp)$/iu;

/** A saved Look run on the command line, whatever the photo formats. */
export const LOOK_RUN_CODE_DIGEST = codeDigest(fingerprints, LOOK_RUN);
/** A role method or recorded automation run; both read only JPEG, PNG and WebP. */
export const ROLE_RUN_CODE_DIGEST = codeDigest(fingerprints, ['look', 'tone', 'role', 'decode-cli', 'decode-colour']);
/** A saved Look run and every photo format it can read, for a cache that does not record its formats. */
export const LOOK_RUN_ALL_FORMATS_CODE_DIGEST = codeDigest(fingerprints, [...LOOK_RUN, 'decode-tiff', 'decode-heic', 'decode-raw']);

/**
 * The code that reads the photos of a run that are not JPEG, PNG or WebP. Undefined when there are none, or while that code
 * is what it was at the split, so a run saved before this field existed still resumes on the code it was made with.
 */
export function photoReadingCodeDigest(names: readonly string[]): string | undefined {
  const parts = new Set(names.filter(name => !PLAIN.test(name))
    .flatMap(name => FOREIGN.find(format => format.name.test(name))?.parts ?? (['decode-raw'] as const)));
  const digest = codeDigest(fingerprints, [...parts]);
  return digest === fingerprints.baseline.digest ? undefined : digest;
}
