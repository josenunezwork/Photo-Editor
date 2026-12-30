// The code identity a command-line run stores, so a resumed run never mixes results of two versions of the code. It binds
// everything the command line can run, the renderer code a Look file itself does not bind included.
import { codeDigest, type CodePart } from './codeParts';
import fingerprints from './entries/fingerprints.json';

const LOOK_RUN: readonly CodePart[] = ['look', 'tone', 'program', 'role', 'cli', 'decode-cli', 'decode-colour'];
const FOREIGN: readonly { readonly name: RegExp; readonly parts: readonly CodePart[] }[] = [
  { name: /\.tiff?$/iu, parts: ['decode-tiff'] },
  { name: /\.(?:heic|heif|hif|avif)$/iu, parts: ['decode-heic', 'decode-raw'] },
];
const PLAIN = /\.(?:jpe?g|jpe|png|webp)$/iu;

export const LOOK_RUN_CODE_DIGEST = codeDigest(fingerprints, LOOK_RUN);
export const ROLE_RUN_CODE_DIGEST = codeDigest(fingerprints, LOOK_RUN);
export const LOOK_RUN_ALL_FORMATS_CODE_DIGEST = codeDigest(fingerprints, [...LOOK_RUN, 'decode-tiff', 'decode-heic', 'decode-raw']);

export function photoReadingCodeDigest(names: readonly string[]): string | undefined {
  const parts = new Set(names.filter(name => !PLAIN.test(name))
    .flatMap(name => FOREIGN.find(format => format.name.test(name))?.parts ?? (['decode-raw'] as const)));
  const digest = codeDigest(fingerprints, [...parts]);
  return digest === fingerprints.baseline.digest ? undefined : digest;
}
