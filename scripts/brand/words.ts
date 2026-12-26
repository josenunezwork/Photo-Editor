import { APP_NAME, APP_PHONE_NAME, APP_SHORT_NAME, APP_SLUG, APP_TAGLINE } from '@/lib/brand';
import { brandDrawing } from '@/lib/brandDrawing';
import { BRAND_LARGE } from '@/lib/brandDrawingDetailed';

/** A place outside the TypeScript sources that says the app's name or shows its logo: the group in `find` is what that takes the place of. */
interface Place { readonly file: string; readonly find: RegExp; readonly say: string }

const place = (file: string, find: RegExp, say: string): Place => ({ file, find, say });

export const BRAND_PLACES: readonly Place[] = [
  place('index.html', /(?<=<title>)([^<]*)(?= — browser photo editor<\/title>)/u, APP_NAME),
  place('index.html', /(?<=href="data:image\/svg\+xml,[^"]* aria-label=')([^']*)(?=')/u, APP_NAME),
  place('index.html', /(?<=name="apple-mobile-web-app-title" content=")([^"]*)(?=")/u, APP_PHONE_NAME),
  place('index.html', /(?<=property="og:title" content=")([^"]*)(?= — browser photo editor")/u, APP_NAME),
  place('index.html', /(?<=name="twitter:title" content=")([^"]*)(?= — browser photo editor")/u, APP_NAME),
  place('public/manifest.webmanifest', /(?<=^ {2}"name": ")([^"]*)(?= — Photo Editor")/mu, APP_NAME),
  place('public/manifest.webmanifest', /(?<=^ {2}"short_name": ")([^"]*)(?=")/mu, APP_PHONE_NAME),
  place('public/icon.svg', /(?<=^<svg[^>]*aria-label=")([^"]*)(?=")/u, APP_NAME),
  place('public/og-image.svg', /(?<=^<svg[^>]*aria-label=")([^"]*)(?= social preview")/u, APP_NAME),
  place('public/og-image.svg', /(?<=<g id="card-logo"[^>]*>)(.*)(?=<\/g><!-- logo -->)/u, brandDrawing(BRAND_LARGE)),
  place('public/og-image.svg', /(?<=<text id="card-name"[^>]*>)([^<]*)(?=<\/text>)/u, APP_NAME),
  place('public/og-image.svg', /(?<=<text id="card-line"[^>]*>)([^<]*)(?=<\/text>)/u, APP_TAGLINE),
  place('desktop/src/brand.ts', /(?<=APP_NAME = ')([^']*)(?=')/u, APP_NAME),
  place('desktop/src/brand.ts', /(?<=APP_SHORT_NAME = ')([^']*)(?=')/u, APP_SHORT_NAME),
  place('desktop/package.json', /(?<="productName": ")([^"]*)(?=")/u, APP_SHORT_NAME),
  place('desktop/package.json', /(?<="description": "Desktop shell for the )([^"]*)(?= editor\.")/u, APP_SHORT_NAME),
  place('desktop/electron-builder.yml', /(?<=^productName: )(.*)$/mu, APP_SHORT_NAME),
  place('desktop/electron-builder.yml', /(?<=NSPhotoLibraryUsageDescription: )(.*)(?= opens only the photos you pick)/u, APP_SHORT_NAME),
  place('desktop/electron-builder.yml', /(?<=name: )(.*)(?= project file$)/mu, APP_SHORT_NAME),
  place('desktop/electron-builder.yml', /(?<=name: )(.*)(?= project archive$)/mu, APP_SHORT_NAME),
  place('src/lib/platform/host/desktopBridgeContract.ts', /(?<=^const OWN_NAMES = \[)([^\]]*)(?=\];$)/mu, [...new Set([APP_NAME, APP_SHORT_NAME])].map(name => `'${name}'`).join(', ')),
  place('CHANGELOG.md', /(?<=^All notable, user-visible changes to )(.*)(?= are recorded here\.$)/mu, APP_NAME),
  // Inside code marks, which `docs.ts` leaves alone.
  place('desktop/README.md', /(?<=`\.tmp\/desktop-out\/mac-arm64\/)([^`]*)(?=\.app`)/u, APP_SHORT_NAME),
  place('docs/HOSTED_DEPLOYMENT.md', /(?<=^\| Stripe product \| `)([^`]*)(?= Pro` \|)/mu, APP_NAME),
  // Not package-lock.json: its checksum says which packages are installed (tests/runner/dependency-qualification.json).
  place('package.json', /(?<=^ {2}"name": ")([^"]*)(?=")/mu, APP_SLUG),
];

/** The names go into HTML, JSON, YAML, a file name and a menu as they are. */
export function assertPlainName(name: string): void {
  if (!/^\p{L}[\p{L}\p{N} .’-]*[\p{L}\p{N}]$/u.test(name)) throw new Error(`"${name}" needs letters, digits, spaces, points, ’ or - only: it goes into file names and HTML as it is.`);
}

/** Every file with the names in it, and the places that said something else. A place that is gone throws: its line moved, so its rule must too. */
export function brandedFiles(read: (file: string) => string): { readonly files: ReadonlyMap<string, string>; readonly stale: readonly string[] } {
  for (const name of [APP_NAME, APP_SHORT_NAME, APP_PHONE_NAME]) assertPlainName(name);
  const files = new Map<string, string>();
  const stale: string[] = [];
  for (const { file, find, say } of BRAND_PLACES) {
    const text = files.get(file) ?? read(file);
    const said = find.exec(text)?.[1];
    if (said === undefined) throw new Error(`${file}: no place for the name matches ${find.source}. Mend its rule in scripts/brand/words.ts.`);
    if (said !== say) stale.push(`${file}: says "${said}", should say "${say}"`);
    files.set(file, text.replace(find, () => say));
  }
  return { files, stale };
}
