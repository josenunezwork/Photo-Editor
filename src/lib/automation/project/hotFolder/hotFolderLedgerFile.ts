// The hot folder's ledger: what it has done with each photo it found, kept as a small JSON file inside
// the hot folder's own output subfolder, so a relaunch never runs a finished photo again and no
// IndexedDB schema changes. Keyed by the photo's relative path; a new size or modified time makes
// the photo new again. An earlier photo still pending when a re-shot file at its path is added as a
// new photo keeps a second key, `<path>:<documentId>` (see `hotFolderEarlierKey`). Parsing is strict. A file that
// is not the documented shape, or holds no entry in it, is refused as damaged and never read as an empty
// ledger (that would forget finished photos and run them again). One malformed entry among good ones is set
// aside in `unreadable`: nothing in it is trusted, its file is never run, and every save writes it back.
// The first project to watch the folder has this file; each further one its own beside it (`hotFolderOwnLedgerFile`).

export const HOT_FOLDER_LEDGER_FILE = '.gimpshop-hotfolder.json';
