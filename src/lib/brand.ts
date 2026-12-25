/**
 * The app's name, for every text a person reads. To rename the app, change this file (and the drawing in
 * `src/ui/icons/brandMark.ts`), then run `npm run brand`, which carries both into the page head, the manifest, the desktop
 * package, the link picture and the icons.
 *
 * Never taken from here, because it is stored or exchanged and must outlive a name: storage keys and databases (`gimpshop:…`,
 * `gimpshop-library`), the `.gimpshop` and `.gimpshoproj` files and what is written in them, event, header and command
 * names (`editor.help.about-gimpshop-web`), environment variables, the desktop app's id, data folders and keychain
 * item, the words sent to a model, and the repository's address. Changing one of those loses people's projects or keys.
 * `npm run ui:contract:check` names any other text that spells the name out.
 */
export const APP_NAME = 'GIMPshop Web';
/** The desktop app's name, and the name inside a sentence. It may equal `APP_NAME`. */
export const APP_SHORT_NAME = 'GIMPshop';
/** The short name with its article, as in "not a … project". */
export const A_SHORT_NAME = `a ${APP_SHORT_NAME}`;
/** The one line of what it is, as About says it. */
export const APP_TAGLINE = 'A photo editor that runs in your browser';
