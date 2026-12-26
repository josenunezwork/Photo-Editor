/**
 * The app's name, for every text a person reads. To rename the app, change this file (and the drawing in
 * `src/lib/brandDrawing.ts`), then run `npm run brand`, which carries both into the page head, the manifest, the desktop
 * package, the link picture and the icons.
 *
 * Never taken from here, because it is stored or exchanged and must outlive a name: storage keys and databases (`gimpshop:…`,
 * `gimpshop-library`), the endings of our files (`src/lib/project/projectFileKinds.ts`) and what is written in them, event,
 * header and command names (`editor.help.about-gimpshop-web`), environment variables, the desktop app's id, data folders and
 * keychain item, instructions that only a model reads, and the repository's address. Changing one of those loses people's
 * projects or keys.
 * `npm run ui:contract:check` names any other text that spells the name out.
 */
export const APP_NAME = 'Creative Gates';
/** The desktop app's name, and the name inside a sentence. It may equal `APP_NAME`. */
export const APP_SHORT_NAME = 'Creative Gates';
/** The name under the icon on a phone, which cuts a longer one after about 12 letters. */
export const APP_PHONE_NAME = 'Gates';
/** The short name with its article, as in "not a … project". */
export const A_SHORT_NAME = `a ${APP_SHORT_NAME}`;
/** The name as one word: in the files the app offers to save, in copied CSS, and in package.json. */
export const APP_SLUG = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '');
/** The one line of what it is, as About says it. */
export const APP_TAGLINE = 'A photo editor that runs in your browser';
