/**
 * Every place this app keeps something in the browser, and what "Erase local workspace" does with it. The erase
 * (`src/lib/hosted/localPrivacy.ts`) works from this list, and `localStores.contract.test.ts` fails when code opens a
 * store that is not on it. Each entry is erased, or kept for a reason the sign-out dialog tells the person.
 * Only the erase loads this module; an opener keeps its own name constant, so nothing is added to the first load.
 */
export type LocalStoreKind = 'indexeddb' | 'library-table' | 'opfs' | 'cache' | 'key';

/**
 * What becomes of a store when a person goes on at another computer with the safety copies folder. There is no fourth way.
 * `along`: it is in the folder. `again`: this computer makes it anew when it is needed. `stays`: it is left here on
 * purpose, and `why` is what the person is told; `what` names it where `label` would name something larger. `but` names a part of an `along` store that is not in the folder.
 */
export type LocalStoreMove =
  | { readonly way: 'along'; readonly but?: string }
  | { readonly way: 'again' }
  | { readonly way: 'stays'; readonly why: string; readonly what?: string };

/** How a list of the person's own things is stored, for the safety copies: `field` when it lies in an envelope, `most` rows. */
export interface OwnListShape {
  readonly rows: 'by-id' | 'by-name' | 'words' | 'names';
  readonly field?: string;
  readonly most?: number;
}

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
  /** Not optional: a store nobody decided about is left behind without a word when a person changes computers. */
  readonly move: LocalStoreMove;
  readonly list?: OwnListShape;
  /** The name is the start of one key for each project, and its id follows. The safety copies carry it to the project there. */
  readonly ofProject?: true;
  /** No code of this version opens it; an earlier or a later version may have left it. */
  readonly retired?: true;
}

const PROJECTS_KEPT = 'Saved projects are deleted one by one in the Library, never by signing out.';
const APP_FILES_KEPT = 'App files, the same for everyone. They hold nothing the person made.';

const ALONG = { way: 'along' } as const;
const AGAIN = { way: 'again' } as const;
const HISTORY = { way: 'stays', why: 'Runs, conversations, exports and recent photos are the history of this computer.' } as const;
const HERE_ONLY = { way: 'stays', why: 'Keys, permissions and access to folders are given on each computer.' } as const;
const WINDOW = { way: 'stays', why: 'Each computer keeps its own window layout and settings.' } as const;
const NOT_COPIED = { way: 'stays', why: 'These are not in the copies yet. Save what you need of them as photos or files.' } as const;

const OF_RUNS = { way: 'stays', why: 'They belong to runs, and runs are the history of this computer.' } as const;
const STARTS_HERE = { way: 'stays', why: 'What starts by itself starts on one computer only. Set it up again where it should run.' } as const;

export const LOCAL_STORES = [
  { kind: 'indexeddb', name: 'gimpshop-library', holds: 'saved projects: names, notes, photo records, small previews, links to files', label: 'saved projects', move: ALONG, kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-library-tiles', holds: 'pixels of the photos, edits and saved versions in saved projects', label: 'saved projects', move: ALONG, kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-project-films', holds: 'the film made in a saved project: its title, order and sound; deleted with the project', label: 'saved projects', move: { ...NOT_COPIED, what: 'films made in projects' }, kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-shown-outlines', holds: 'outlines a person showed for photos in a saved project; deleted with the photo or the project', label: 'saved projects', move: AGAIN, kept: PROJECTS_KEPT },
  { kind: 'indexeddb', name: 'gimpshop-ask-photo-conversations', holds: 'what was said to Ask about photos in saved projects; deleted with the photo or the project', label: 'preferences and Ask conversations', move: HISTORY },
  { kind: 'indexeddb', name: 'gimpshop-project-notes', holds: 'which photos each saved project exported last, as short codes, the counts of its last export, and the earlier lines of its talk with Ask; deleted with the project', label: 'export records and earlier Ask conversations', move: HISTORY },
  { kind: 'indexeddb', name: 'gimpshop-recovery', holds: 'crash-recovery records of open photos', label: 'crash recovery copies', move: ALONG },
  { kind: 'indexeddb', name: 'gimpshop-tile-checkpoints', holds: 'pixels of crash-recovery copies', label: 'crash recovery copies', move: ALONG },
  { kind: 'indexeddb', name: 'gimpshop-typed-words', holds: 'words still being typed on a photo, kept for crash recovery', label: 'unfinished typed text', move: { way: 'stays', why: 'Words you are still typing are not in the copies. Finish the text on the photo first.' } },
  { kind: 'indexeddb', name: 'gimpshop-undo-spill', holds: 'pixels Undo needs, moved out of memory', label: 'undo history', move: HISTORY },
  { kind: 'indexeddb', name: 'gimpshop-resource-pages-', family: true, holds: 'pixels of open photos, moved out of memory', label: 'open photos', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-project-prep', holds: 'cutouts, brand marks and measurements of project photos', label: 'photo preparation', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-library-grid-derivatives', holds: 'larger previews of project photos', label: 'photo previews', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-ask-chain', holds: 'earlier requests done in steps: the words and the answers so far, never a picture', label: 'Ask conversations', move: HISTORY, retired: true },
  { kind: 'indexeddb', name: 'gimpshop-ask-set', holds: 'a set that is being given one look: the answers and the finished pictures, until it is kept or discarded, seven days at most', label: 'Ask conversations', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-automation-jobs', holds: 'runs, their prepared photos and project activity', label: 'runs and activity', move: HISTORY },
  { kind: 'indexeddb', name: 'gimpshop-batch-result-previews', holds: 'before and after previews of batch runs', label: 'runs and activity', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-automation-memory', holds: 'automation choices and examples', label: 'automation memory', move: HISTORY },
  { kind: 'indexeddb', name: 'gimpshop-agent-run-history', holds: 'earlier Agent Run entries, with typed requests', label: 'runs and activity', move: HISTORY, retired: true },
  { kind: 'indexeddb', name: 'gimpshop-agent-project-fanout', holds: 'earlier multi-photo Agent Run records', label: 'runs and activity', move: HISTORY, retired: true },
  { kind: 'indexeddb', name: 'gimpshop-spatial-masks', holds: 'reviewed area masks', label: 'area masks', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-generated-references', holds: 'generated reference pictures', label: 'reference pictures', move: HISTORY, retired: true },
  { kind: 'indexeddb', name: 'gimpshop-creative-studio', holds: 'creative sessions, references and brand facts', label: 'creative sessions', move: HISTORY, retired: true },
  { kind: 'indexeddb', name: 'gimpshop-creative-studio-integrity', holds: 'the key that signs creative sessions', label: 'creative sessions', move: HISTORY, retired: true },
  { kind: 'indexeddb', name: 'gimpshop-project-consistency', holds: 'Check Consistency measurements and choices', label: 'Check Consistency results', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-project-similar-shots', holds: 'similar-shot fingerprints for grouping shots in a project', label: 'similar-shot analysis', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-brand-kits', holds: 'brand kit logos', label: 'brand kits', move: ALONG },
  { kind: 'indexeddb', name: 'gimpshop-screenshot-backdrop-v1', holds: 'the photo last put behind a screenshot', label: 'screenshot background photo', move: AGAIN },
  { kind: 'indexeddb', name: 'gimpshop-safety-copies', holds: 'the folder for safety copies and what was copied there; the folder itself stays', label: 'the link to the safety copies folder', move: HERE_ONLY },
  { kind: 'indexeddb', name: 'gimpshop-export-receipts', holds: 'names and checksums of exported files and access to their folders; the files themselves stay', label: 'the list of exported files', move: HISTORY },
  { kind: 'indexeddb', name: 'gimpshop-project-deliveries', holds: 'export destinations, folder access and what each was sent', label: 'export destinations', move: HERE_ONLY },
  { kind: 'indexeddb', name: 'gimpshop-local-storage-copy', holds: 'a diary of the last changes to the preferences, presets and talks below, made again after a crash; erase leaves one entry in it, that everything was erased', label: 'preferences and Ask conversations', move: AGAIN },

  // Rows inside `gimpshop-library` that are not part of a saved project.
  { kind: 'library-table', name: 'recentAssets', holds: 'recent photos: small previews and file access', label: 'recents', move: HISTORY },
  { kind: 'library-table', name: 'providerKeys', holds: 'the person’s own AI provider keys', label: 'AI provider keys', move: HERE_ONLY },
  { kind: 'library-table', name: 'creativeExamples', holds: 'saved looks, Ask examples and image collections of each project', label: 'saved looks and Ask context', move: { way: 'along', but: 'Ask examples and image collections' } },
  { kind: 'library-table', name: 'projectSyncConsents', holds: 'Cloud backup choices per project', label: 'Cloud backup settings', move: HERE_ONLY },

  { kind: 'opfs', name: 'gimpshop-imported-originals', holds: 'original photo files imported into projects; the ones a saved project uses stay with it', label: 'imported original photos', move: ALONG },
  { kind: 'opfs', name: 'gimpshop-photo-pages', holds: 'pixels of open photos, moved out of memory', label: 'open photos', move: AGAIN },
  { kind: 'opfs', name: 'gimpshop-undo-spill', holds: 'pixels Undo needs, moved out of memory', label: 'undo history', move: HISTORY },
  { kind: 'opfs', name: 'batch-export-zips', holds: 'exported photos on their way into a ZIP', label: 'unfinished export files', move: AGAIN },
  { kind: 'opfs', name: 'recorded-export-staging', holds: 'exported photos on their way into a ZIP', label: 'unfinished export files', move: AGAIN },

  { kind: 'cache', name: 'gimpshop-local-models-v1', holds: 'downloaded on-device model files', label: 'on-device models', move: AGAIN },
  { kind: 'cache', name: 'gimpshop-large-fill-v1', holds: 'the large fill model, downloaded after the person’s yes', label: 'large fill model', move: AGAIN },
  { kind: 'cache', name: 'gimpshop-shell:', family: true, holds: 'the app’s own files for offline use', label: 'app files', move: AGAIN, kept: APP_FILES_KEPT },
  { kind: 'cache', name: 'gimpshop-room-test:', family: true, holds: 'an empty file that checks free space', label: 'app files', move: AGAIN, kept: APP_FILES_KEPT },

  // localStorage and sessionStorage.
  { kind: 'key', name: 'gimpshop:', family: true, holds: 'preferences, presets, Ask conversations and choices', label: 'preferences and Ask conversations', move: WINDOW },
  { kind: 'key', name: 'gimpshop.', family: true, holds: 'preferences, recents, brand kits and per-project choices', label: 'preferences and Ask conversations', move: WINDOW },
  { kind: 'key', name: 'gimpshop-', family: true, holds: 'reload and storage-permission markers', label: 'preferences and Ask conversations', move: WINDOW },

  // Choices about one project that lie beside it. Those with `ofProject` are carried to the same project there; the others are named as staying.
  { kind: 'key', name: 'gimpshop.projectPins.v1', holds: 'which projects are pinned', label: 'pins of projects', move: ALONG },
  { kind: 'key', name: 'gimpshop.projectExportSettings.v1:', family: true, holds: 'what each project was last exported with', label: 'export settings of projects', move: ALONG, ofProject: true },
  { kind: 'key', name: 'gimpshop.projectPhotoExport.v1:', family: true, holds: 'what the photos of each project were last exported with', label: 'export settings of project photos', move: ALONG, ofProject: true },
  { kind: 'key', name: 'gimpshop.projectMethodReview.', family: true, holds: 'photos put on Hold or set aside in Review', label: 'Holds and set aside photos in Review', move: OF_RUNS },
  { kind: 'key', name: 'gimpshop.runSchedule.v1', holds: 'runs planned for a time', label: 'planned runs', move: STARTS_HERE },
  { kind: 'key', name: 'gimpshop.hotFolder.v1:', family: true, holds: 'which folder a project watches', label: 'watched folders', move: STARTS_HERE },
  { kind: 'key', name: 'gimpshop:calendars:v1', holds: 'the design and dates of calendars', label: 'the design of calendars',
    move: { way: 'stays', why: 'The pages of a calendar go along as photos. Its design and dates can be changed only on this computer.' } },
  { kind: 'key', name: 'gimpshop.projectStart.v1:', family: true, holds: 'the look and brand kit a new project offers', label: 'what a new project offers at its start',
    move: { way: 'stays', why: 'The look and brand kit that a project was started with are not offered on its page again. Choose them there.' } },

  // What the person made that belongs to no project. The safety copies carry every key that has a `list`.
  { kind: 'key', name: 'gimpshop:customPresets', holds: 'the person’s looks from Adjust', label: 'looks from Adjust', move: ALONG, list: { rows: 'by-id' } },
  { kind: 'key', name: 'gimpshop:favoriteLooks', holds: 'the person’s favorite looks', label: 'favorite looks', move: ALONG, list: { rows: 'words' } },
  { kind: 'key', name: 'gimpshop:customTextStylePresets', holds: 'the person’s text styles', label: 'text styles', move: ALONG, list: { rows: 'by-id' } },
  { kind: 'key', name: 'gimpshop:customLayerStylePresets', holds: 'the person’s layer styles', label: 'layer styles', move: ALONG, list: { rows: 'by-id' } },
  { kind: 'key', name: 'gimpshop:myShapes', holds: 'the person’s shapes', label: 'shapes', move: ALONG, list: { rows: 'by-id', most: 24 } },
  { kind: 'key', name: 'gimpshop:export-quick-presets:v1', holds: 'the person’s export presets', label: 'export presets', move: ALONG, list: { rows: 'by-id' } },
  { kind: 'key', name: 'gimpshop:export-workspace-presets', holds: 'the person’s export presets in Export', label: 'export presets in Export', move: ALONG, list: { rows: 'by-name', most: 12 } },
  { kind: 'key', name: 'gimpshop.batchExportPresets.v1', holds: 'the person’s export presets for projects', label: 'export presets for projects', move: ALONG, list: { rows: 'by-id', most: 24 } },
  { kind: 'key', name: 'gimpshop.savedColors.v1', holds: 'the person’s saved colors', label: 'saved colors', move: ALONG, list: { rows: 'words', most: 24 } },
  { kind: 'key', name: 'gimpshop.savedColorNames.v1', holds: 'the person’s names of saved colors', label: 'names of saved colors', move: ALONG, list: { rows: 'names' } },
  { kind: 'key', name: 'gimpshop.brushTips.v1', holds: 'the person’s brush tips', label: 'brush tips', move: ALONG, list: { rows: 'by-id', most: 24 } },
  { kind: 'key', name: 'gimpshop.brandKits.v1', holds: 'the person’s brand kits', label: 'brand kits', move: ALONG, list: { rows: 'by-id', field: 'kits', most: 24 } },
  { kind: 'key', name: 'gimpshop.favoriteFonts.v1', holds: 'the person’s favorite fonts', label: 'favorite fonts', move: ALONG, list: { rows: 'words' } },
  { kind: 'key', name: 'gimpshop.favoriteCommands.v1', holds: 'the person’s favorite commands', label: 'favorite commands', move: ALONG, list: { rows: 'words', most: 24 } },
  { kind: 'key', name: 'gimpshop:customAutomationRecipes', holds: 'the person’s recipes', label: 'recipes', move: ALONG, list: { rows: 'by-id' } },
  { kind: 'key', name: 'gimpshop:recordedAutomations', holds: 'steps the person recorded', label: 'recorded steps', move: { way: 'stays', why: 'Recorded steps are tried once on a photo before another computer keeps them. Save them as files here and open them there.' } },
  { kind: 'key', name: 'gimpshop.projectTemplates.v1', holds: 'the person’s project templates', label: 'project templates', move: ALONG, list: { rows: 'by-id', field: 'templates', most: 40 } },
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
