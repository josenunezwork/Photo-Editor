# ADR draft — A new file ends in .gates or .gatesproject, and every file keeps the ending it has

Status: proposed, 25 December 2026. The owner decided that the app's new name is the only one a person meets; the newname
lane worked out the endings.

The app's earlier name stood at the end of every file: `photo.gimpshop` and `Shop.gimpshoproj` in Finder, in the Save window,
in every sentence about files.

- **New files.** A photo with its layers is saved as `.gates`, a whole project as `.gatesproject`. The command line writes the
  same: `…-result.gates` beside each finished picture.
- **Files from before.** `.gimpshop` and `.gimpshoproj` open everywhere a new one opens: File ▸ Open, a drop, a double-click, a
  folder, the command line. Save writes such a file back under the name it has, and it stays linked. Save Project As proposes
  the new ending and keeps an old one that somebody types. A run of the command line that was stopped before the change goes on
  and keeps its finished files under their names.
- **Nothing inside changed.** Same bytes, same version, same type names (`application/x-gimpshop`), same entry names in a project
  file, same paths in Cloud backup. So an older version of the app opens a new file as soon as it is renamed to the old ending.
- **One list.** The endings stand in `src/lib/project/projectFileKinds.ts`, the first one is for new files. They do not come from
  `src/lib/brand.ts`, because files outlive a name, and an ending never leaves the list. What the system reads repeats them:
  `public/manifest.webmanifest`, `desktop/electron-builder.yml` and `desktop/src/openableFiles.ts`.
- **Folders.** The folders an installation has made (`GIMPshop output` in a watched folder, `Pictures/GIMPshop`) stay in use where
  they exist. Only a new one gets the new word.

`scripts/featureProjects/` still writes `.gimpshop`: it prepares and checks one fixed set of files by their exact names.

What it costs: a version from before this change, such as a tab that has been open for days, does not list `.gates` files in its
Open window until it is updated.
