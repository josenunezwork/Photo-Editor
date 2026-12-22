

// The hot folder's ledger: what it has done with each photo it found, kept as a small JSON file inside
// the hot folder's own output subfolder, so a relaunch never runs a finished photo again and no
// IndexedDB schema changes. Keyed by the photo's relative path; a new size or modified time makes
// the photo new again. An earlier photo still pending when a re-shot file at its path is added as a
// new photo keeps a second key, `<path>:<documentId>` (see `hotFolderEarlierKey`). Parsing is strict: bytes that are not exactly the documented shape, down to a
// single entry, are refused as damaged, never trusted and never read as an empty ledger (that would
// forget finished photos and run them again).

export const HOT_FOLDER_LEDGER_FILE = '.gimpshop-hotfolder.json';
