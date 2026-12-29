/**
 * Every place this app keeps something in the browser, and what "Erase local workspace" does with it. The erase
 * (`src/lib/hosted/localPrivacy.ts`) works from this list, and `localStores.contract.test.ts` fails when code opens a
 * store that is not on it. Each entry is erased, or kept for a reason the sign-out dialog tells the person.
 * Only the erase loads this module; an opener keeps its own name constant, so nothing is added to the first load.
 */
export type LocalStoreKind = 'indexeddb' | 'library-table' | 'opfs' | 'cache' | 'key';

export interface LocalStore {
  readonly kind: LocalStoreKind;
  /** Exact name, or the start of a family of names when `family` is true. */
  readonly name: string;
  readonly family?: true;
  readonly holds: string;
  /** What the person is told is still here when it could not be erased. */
  readonly label: string;
  /** Absent: erased. Present: kept, and why. The dialog must say it. */
  readonly kept?: string;
  /** No code opens it any more; an earlier version may have left it. */
  readonly retired?: true;
}

const PROJECTS_KEPT = 'Saved projects are deleted one by one in the Library, never by signing out.';
const APP_FILES_KEPT = 'App files, the same for everyone. They hold nothing the person made.';

export const LOCAL_STORES = [
  { kind: 'indexeddb', name: 'gimpshop-library', holds: 'saved projects: names, notes, photo records, small previews, links to files', label: 'saved projects', kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-library-tiles', holds: 'pixels of the photos, edits and saved versions in saved projects', label: 'saved projects', kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-project-films', holds: 'the film made in a saved project: its title, order and sound; deleted with the project', label: 'saved projects', kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-shown-outlines', holds: 'outlines a person showed for photos in a saved project; deleted with the photo or the project', label: 'saved projects', kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-ask-photo-conversations', holds: 'what was said to Ask about photos in saved projects; deleted with the photo or the project', label: 'preferences and Ask conversations' },
  { kind: 'indexeddb', name: 'gimpshop-project-notes', holds: 'which photos each saved project exported last, as short codes, the counts of its last export, and the earlier lines of its talk with Ask; deleted with the project', label: 'export records and earlier Ask conversations' },
  { kind: 'indexeddb', name: 'gimpshop-recovery', holds: 'crash-recovery records of open photos', label: 'crash recovery copies' },
  { kind: 'indexeddb', name: 'gimpshop-tile-checkpoints', holds: 'pixels of crash-recovery copies', label: 'crash recovery copies' },
  { kind: 'indexeddb', name: 'gimpshop-typed-words', holds: 'words still being typed on a photo, kept for crash recovery', label: 'unfinished typed text' },
  { kind: 'indexeddb', name: 'gimpshop-undo-spill', holds: 'pixels Undo needs, moved out of memory', label: 'undo history' },
  { kind: 'indexeddb', name: 'gimpshop-resource-pages-', family: true, holds: 'pixels of open photos, moved out of memory', label: 'open photos' },
  { kind: 'indexeddb', name: 'gimpshop-project-prep', holds: 'cutouts, brand marks and measurements of project photos', label: 'photo preparation' },
  { kind: 'indexeddb', name: 'gimpshop-library-grid-derivatives', holds: 'larger previews of project photos', label: 'photo previews' },
  { kind: 'indexeddb', name: 'gimpshop-automation-jobs', holds: 'runs, their prepared photos and project activity', label: 'runs and activity' },
  { kind: 'indexeddb', name: 'gimpshop-batch-result-previews', holds: 'before and after previews of batch runs', label: 'runs and activity' },
  { kind: 'indexeddb', name: 'gimpshop-automation-memory', holds: 'automation choices and examples', label: 'automation memory' },
  { kind: 'indexeddb', name: 'gimpshop-agent-run-history', holds: 'earlier Agent Run entries, with typed requests', label: 'runs and activity', retired: true },
  { kind: 'indexeddb', name: 'gimpshop-agent-project-fanout', holds: 'earlier multi-photo Agent Run records', label: 'runs and activity', retired: true },
  { kind: 'indexeddb', name: 'gimpshop-spatial-masks', holds: 'reviewed area masks', label: 'area masks' },
  { kind: 'indexeddb', name: 'gimpshop-generated-references', holds: 'generated reference pictures', label: 'reference pictures', retired: true },
  { kind: 'indexeddb', name: 'gimpshop-creative-studio', holds: 'creative sessions, references and brand facts', label: 'creative sessions' },
  { kind: 'indexeddb', name: 'gimpshop-creative-studio-integrity', holds: 'the key that signs creative sessions', label: 'creative sessions' },
  { kind: 'indexeddb', name: 'gimpshop-project-consistency', holds: 'Check Consistency measurements and choices', label: 'Check Consistency results' },
  { kind: 'indexeddb', name: 'gimpshop-project-similar-shots', holds: 'similar-shot fingerprints for grouping shots in a project', label: 'similar-shot analysis' },
  { kind: 'indexeddb', name: 'gimpshop-brand-kits', holds: 'brand kit logos', label: 'brand kits' },
  { kind: 'indexeddb', name: 'gimpshop-screenshot-backdrop-v1', holds: 'the photo last put behind a screenshot', label: 'screenshot background photo' },
  { kind: 'indexeddb', name: 'gimpshop-safety-copies', holds: 'the folder for safety copies and what was copied there; the folder itself stays', label: 'the link to the safety copies folder' },
  { kind: 'indexeddb', name: 'gimpshop-export-receipts', holds: 'names and checksums of exported files and access to their folders; the files themselves stay', label: 'the list of exported files' },
  { kind: 'indexeddb', name: 'gimpshop-project-deliveries', holds: 'export destinations, folder access and what each was sent', label: 'export destinations' },

  // Rows inside `gimpshop-library` that are not part of a saved project.
  { kind: 'library-table', name: 'recentAssets', holds: 'recent photos: small previews and file access', label: 'recents' },
  { kind: 'library-table', name: 'providerKeys', holds: 'the person’s own AI provider keys', label: 'AI provider keys' },
  { kind: 'library-table', name: 'creativeExamples', holds: 'saved looks, Ask examples and image collections of each project', label: 'saved looks and Ask context' },
  { kind: 'library-table', name: 'projectSyncConsents', holds: 'Cloud backup choices per project', label: 'Cloud backup settings' },

  { kind: 'opfs', name: 'gimpshop-imported-originals', holds: 'original photo files imported into projects; the ones a saved project uses stay with it', label: 'imported original photos' },
  { kind: 'opfs', name: 'gimpshop-photo-pages', holds: 'pixels of open photos, moved out of memory', label: 'open photos' },
  { kind: 'opfs', name: 'gimpshop-undo-spill', holds: 'pixels Undo needs, moved out of memory', label: 'undo history' },
  { kind: 'opfs', name: 'batch-export-zips', holds: 'exported photos on their way into a ZIP', label: 'unfinished export files' },
  { kind: 'opfs', name: 'recorded-export-staging', holds: 'exported photos on their way into a ZIP', label: 'unfinished export files' },

  { kind: 'cache', name: 'gimpshop-local-models-v1', holds: 'downloaded on-device model files', label: 'on-device models' },
  { kind: 'cache', name: 'gimpshop-large-fill-v1', holds: 'the large fill model, downloaded after the person’s yes', label: 'large fill model' },
  { kind: 'cache', name: 'gimpshop-shell:', family: true, holds: 'the app’s own files for offline use', label: 'app files', kept: APP_FILES_KEPT },
  { kind: 'cache', name: 'gimpshop-room-test:', family: true, holds: 'an empty file that checks free space', label: 'app files', kept: APP_FILES_KEPT },

  // localStorage and sessionStorage.
  { kind: 'key', name: 'gimpshop:', family: true, holds: 'preferences, presets, Ask conversations and choices', label: 'preferences and Ask conversations' },
  { kind: 'key', name: 'gimpshop.', family: true, holds: 'preferences, recents, brand kits and per-project choices', label: 'preferences and Ask conversations' },
  { kind: 'key', name: 'gimpshop-', family: true, holds: 'reload and storage-permission markers', label: 'preferences and Ask conversations' },
] as const satisfies readonly LocalStore[];

export type ErasedLibraryTable = Extract<(typeof LOCAL_STORES)[number], { kind: 'library-table' }>['name'];

export function localStoresOf(kind: LocalStoreKind): readonly LocalStore[] {
  return LOCAL_STORES.filter(store => store.kind === kind);
}

/** The registered store a name belongs to: an exact match first, then a family. */
export function localStoreNamed(kind: LocalStoreKind, name: string): LocalStore | undefined {
  const stores = localStoresOf(kind);
  return stores.find(store => !store.family && store.name === name) ?? stores.find(store => store.family && name.startsWith(store.name));
}
