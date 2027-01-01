// The desktop bridge contract: the one trust boundary between the editor and a desktop shell.
//
// This file imports nothing, so the desktop main process and preload compile it as is. Main runs
// `parseRequest` on every renderer payload before acting; the renderer runs `parseResponse` on every
// reply before using it. Both reject anything that is not exactly the documented shape: extra keys,
// wrong types, unsafe paths, non-hex ids, NaN, negative or fractional counts, and over-cap sizes.
// Errors cross the boundary as `{ ok: false, code }` (a used-up plan with a time) and never carry a stack, path or payload text.
// No automation, agent or MCP tool may call `folders` or `engine.start/stop` (docs/adr/0255-draft-adr-one-platform-seam-for-a-desktop-shell.md).
// `image` takes bytes only, never a path: the shell decodes them in its own private temp folder.
// Wave 3 sections (keys, notify, models, files, memory, ai, photos, login) and which of their
// channels answer a person's click only: docs/adr/0263-draft-adr-desktop-bridge-sections-for-wave-3-keys-notify.md.

import { isAskWay, isKeyModel, KEY_TROUBLES, type AskWay, type KeyModel, type KeyTrouble } from '@/lib/automation/askWay/askWay';
import { DESK_JOBS, DESK_PAYS, isAnyDeskRow, isDeskFileName, sameDeskNames, type AnyDeskRow, type DeskJob } from '@/lib/deskWire';
import { MOST_PROGRAM_BOXES, PROGRAM_BOX_FAILURES, type ProgramBoxFailureCode } from '@/lib/programBoxFailures';

// The desk's own words, for `desktop/`, which reaches `src/` only through this file.
export { DESK_LIMITS, DESK_ROW_KINDS, DESK_ROWS_VERSION, DESK_SAME_NAMES, DESK_STEPS, deskRoom, isAnyDeskRow, isDeskFileName, isDeskJobOver, isDeskRow, knownDeskRow, othersWordsIn, sameDeskNames } from '@/lib/deskWire';
export type {
  AnyDeskRow, DeskDoubtRow, DeskEndedRow, DeskFile, DeskFolderJob, DeskJob, DeskLimit, DeskLimitRow, DeskMadeBy, DeskPhotoRow, DeskPlace, DeskProgramJob, DeskQuestionRow, DeskRow,
  DeskSpentRow, DeskStartedRow, DeskStep, DeskStepRow, DeskStoppedRow, DeskToolRow, DeskTryRow, DeskViewRow, DeskWishJob, OrLater, OtherDeskRow,
} from '@/lib/deskWire';

export const DESKTOP_APP_ORIGIN = 'gimpshop://app' as const;
export const DESKTOP_BRIDGE_GLOBAL = 'gimpshopDesktop' as const;
export const DESKTOP_BRIDGE_VERSION = 1 as const;
export const DESKTOP_SECTIONS = Object.freeze([
  'window', 'folders', 'engine', 'awake', 'image',
  'keys', 'notify', 'models', 'files', 'memory', 'ai', 'photos', 'login', 'accounts', 'programBox', 'desk',
] as const);
export type DesktopSection = (typeof DESKTOP_SECTIONS)[number];

/**
 * Bytes of a request beside its pictures, as the router counts them, where 64 KB are too few. A folder's job names its photos once: this holds 5,000 of them (the
 * most a linked folder lists), each under a name of 255 letters, with the longest program.
 */
export const DESKTOP_REQUEST_ROOM: { readonly [C in DesktopChannel]?: number } = Object.freeze({ 'desk.start': 4 * 1024 * 1024 });
/** Largest single read or write that crosses the bridge. */
export const DESKTOP_MAX_TRANSFER_BYTES = 512 * 1024 * 1024;
/** Longest relative path, in UTF-16 code units. */
export const DESKTOP_MAX_PATH_LENGTH = 1024;
/** Deepest folder walk `folders.entries` may ask for. */
export const DESKTOP_MAX_DEPTH = 6;
/** Most entries one `folders.entries` reply may carry. */
export const DESKTOP_MAX_FILES = 5000;
/** Longest folder display name. */
export const DESKTOP_MAX_NAME_LENGTH = 255;
/** Most grants one `folders.grants` reply may carry. */
export const DESKTOP_MAX_GRANTS = 256;
/** Most changed paths one `folders.changed` event may carry. */
export const DESKTOP_MAX_CHANGED_PATHS = 1000;
/** Widest or tallest picture `image.decodeHeic` may answer (HEIF's own grid limit is far below this). */
export const DESKTOP_MAX_IMAGE_EDGE = 65_535;
/** Longest engine pairing token. */
export const DESKTOP_MAX_TOKEN_LENGTH = 512;

/** The agy versions `engine.configure` lets make pictures: `AGY_IMAGE_VERSIONS` in `agyPlan.ts`, which the shell may not import (`agyPlan.test.ts` holds them equal). */
export const DESKTOP_AGY_IMAGE_VERSIONS: readonly string[] = Object.freeze(['1.6.4', '1.6.6']);
/** How long agy may take to say its version. The shell and the engine use this one limit, so neither calls an agy unreadable that the other reads. */
export const DESKTOP_AGY_VERSION_WAIT_MS = 15_000;
/**
 * What the shell asks the engine it started, over the private message channel between the two processes: `{ ask, id }`,
 * answered with `{ answer, id, pictures: DesktopPicturesReport | 'checking' }`. Nothing else on this computer can ask.
 */
export const ENGINE_PICTURES_QUESTION = 'pictures-in-use';
/**
 * Whether these first four bytes begin a compiled program (Mach-O, one or several architectures, or ELF). The version a
 * launcher script prints says nothing about what it starts next, so only a compiled agy counts as checked.
 */
export function isNativeProgramStart(start: Uint8Array): boolean {
  const word = [...start.subarray(0, 4)].reduce((value, byte) => value * 256 + byte, 0);
  return start.length >= 4 && [0xcffaedfe, 0xcefaedfe, 0xcafebabe, 0xcafebabf, 0x7f454c46].includes(word);
}

export const DESKTOP_ERROR_CODES = Object.freeze([
  'bad-request', 'bad-reply', 'unavailable', 'cancelled', 'denied', 'not-found', 'exists',
  'too-large', 'not-configured', 'port-busy', 'offline', 'failed',
  // A grant whose folder was moved, deleted or replaced: offer "pick the folder again".
  'gone',
  // The saved list of linked folders is damaged and could not be read.
  'damaged',
  // The person's Claude plan has nothing left for now.
  'plan-used-up',
  // Codex cannot be started without the person's own notes for it going along, so nothing was sent.
  'own-notes',
  // An `ai.run` or `models.segment` that ran out of time.
  'timeout',
  // The disk of this Mac has too little room for it.
  'no-room',
] as const);
export type DesktopErrorCode = (typeof DESKTOP_ERROR_CODES)[number];
export interface DesktopError { readonly ok: false; readonly code: DesktopErrorCode; /** Only with `plan-used-up`: when the plan starts again, where Claude said so. */ readonly until?: number }
export type DesktopReply<T> = { readonly ok: true; readonly value: T } | DesktopError;

export const DESKTOP_ENGINE_STATES = Object.freeze([
  'not-configured', 'stopped', 'starting', 'running', 'draining', 'port-busy', 'failed',
] as const);
export type DesktopEngineState = (typeof DESKTOP_ENGINE_STATES)[number];

export interface DesktopCapabilities { readonly version: typeof DESKTOP_BRIDGE_VERSION; readonly sections: readonly DesktopSection[] }
export interface DesktopFolderGrant { readonly id: string; readonly name: string }
export interface DesktopFolderEntry { readonly path: string; readonly kind: 'file' | 'folder'; readonly size: number; readonly modified: number }
/** Returned by `folders.entries` when `report: true` is asked: includes skipped unreadable subfolders and whether the cap cut the walk. */
export interface DesktopFolderEntriesReport {
  readonly entries: readonly DesktopFolderEntry[];
  readonly unreadableFolders: number;
  readonly truncated: boolean;
}
export interface DesktopEngineStatus { readonly state: DesktopEngineState }

/** What the preload exposes as `globalThis[DESKTOP_BRIDGE_GLOBAL]`, frozen. */
export interface DesktopBridge {
  readonly version: typeof DESKTOP_BRIDGE_VERSION;
  invoke(channel: string, request: unknown): Promise<unknown>;
  /** Subscribes to an allowlisted event; returns the unsubscribe. */
  on(event: string, listener: (payload: unknown) => void): () => void;
}

// --- Wave 3 sections (docs/adr/0263-draft-adr-desktop-bridge-sections-for-wave-3-keys-notify.md) --------------------------------------

/** Providers whose keys `keys.*` may hold: the browser providers today; a new one is one entry here. */
export const DESKTOP_KEY_PROVIDERS = Object.freeze(['openai', 'gemini'] as const);
export type DesktopKeyProvider = (typeof DESKTOP_KEY_PROVIDERS)[number];
/** A stored provider key's length bounds, as the page's own key store. */
export const DESKTOP_MIN_KEY_LENGTH = 20;
export const DESKTOP_MAX_KEY_LENGTH = 512;
/** Longest notification title and body. */
export const DESKTOP_MAX_NOTICE_TITLE_LENGTH = 128;
export const DESKTOP_MAX_NOTICE_BODY_LENGTH = 1024;
/** Largest count `notify.progress` may show. */
export const DESKTOP_MAX_PROGRESS_COUNT = 1_000_000;
export const DESKTOP_MODELS = Object.freeze(['isnet', 'sam31'] as const);
export type DesktopModel = (typeof DESKTOP_MODELS)[number];
/**
 * SHA-256 of the SAM 3.1 checkpoint the desktop `models` section downloads and verifies. A copy of
 * `SAM31_CHECKPOINT_SHA256` in src/lib/segmentation/localSamIdentity.ts, because this file imports nothing;
 * desktopBridgeContract.samIdentity.test.ts pins the two equal.
 */
export const DESKTOP_SAM31_CHECKPOINT_SHA256 = '0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6' as const;
/** Widest or tallest picture `models.segment` takes; the transfer cap bounds the area. */
export const DESKTOP_MAX_SEGMENT_EDGE = 16_384;
export const DESKTOP_MAX_SEGMENT_POINTS = 64;
/** Most alternative masks one `models.segment` reply may carry (SAM's interactive alternatives). */
export const DESKTOP_MAX_SEGMENT_MASKS = 4;
/** Most things one `models.segment` reply may carry for a word (`text`), and the longest word. As the model's own script. */
export const DESKTOP_MAX_NAMED_MASKS = 12;
export const DESKTOP_MAX_SEGMENT_TEXT = 120;
/** Most files one `files.takeOpened` reply (or `files.opened` event) may carry. */
export const DESKTOP_MAX_OPENED_FILES = 100;
/** Most file names one `files.keepOpened` request or reply may carry. */
export const DESKTOP_MAX_KEPT_FILES = 64;
export const DESKTOP_AI_CLIS = Object.freeze(['codex', 'claude', 'agy'] as const);
export type DesktopAiCli = (typeof DESKTOP_AI_CLIS)[number];
export const DESKTOP_MAX_AI_LOCAL = 32;
export const DESKTOP_MAX_AI_LABEL_LENGTH = 128;
/** Longest `ai.run` prompt: two bytes a character must fit the shell router's 64 KB structured budget. */
export const DESKTOP_MAX_AI_PROMPT_LENGTH = 24_576;
export const DESKTOP_MAX_AI_REPLY_LENGTH = 1_048_576;
export const DESKTOP_MAX_AI_IMAGES = 8;
export const DESKTOP_AI_EFFORTS = Object.freeze(['low', 'medium', 'high'] as const);
/** What `system` and `prompt` may have together: what is the same in every question goes first, so that it is read again for less. */
export const DESKTOP_MAX_AI_TOLD_LENGTH = DESKTOP_MAX_AI_PROMPT_LENGTH + 500;
export const DESKTOP_AI_MIN_TIMEOUT_MS = 1000;
export const DESKTOP_AI_MAX_TIMEOUT_MS = 600_000;
/** One wish with the person's own key never costs more, whatever the page says. */
export const DESKTOP_MOST_WISH_USD = 2;
/** As many as a question of the desk holds (`MOST_DESK_PICTURES`; talkInWords.test.ts holds the two together). */
export const MOST_ASK_WAY_IMAGES = 36;
const MOST_ASK_WAY_TEXT = 180_000;
export interface DesktopAskWayState { readonly chosen: AskWay | null; readonly hasKey: boolean; /** The last four characters, when they are plain. */ readonly hint: string | null }
/** `wish`: all questions of one wish have it, and share `mostUsd`. `once`: the key was offered on the card of this wish and taken there. */
export interface DesktopAskWayRequest {
  readonly runId: string; readonly wish: string; readonly mostUsd: number; readonly once?: true; readonly model: KeyModel; readonly effort?: (typeof DESKTOP_AI_EFFORTS)[number];
  /** Given as text; they cross as UTF-8 bytes, for a later question of one wish is longer than the 64 KB the shell's router takes as text (`askWayText` reads them). */
  readonly system: string | Uint8Array; readonly prompt: string | Uint8Array; readonly images?: readonly Uint8Array[]; readonly pieces?: true; readonly timeoutMs: number;
}
export type DesktopAskWayAnswer = { readonly text: string; readonly usd: number } | { readonly why: KeyTrouble; readonly usd: number };
/** Most items one `photos.pick` may ask for or answer. */
export const DESKTOP_MAX_PHOTOS = 100;

/** The menus the system menu bar may carry, as the editor names and orders them. */
export const DESKTOP_MENUS = Object.freeze(['File', 'Edit', 'Image', 'Layer', 'Select', 'Filter', 'View', 'Window', 'Help'] as const);
export type DesktopMenu = (typeof DESKTOP_MENUS)[number];
/** Most rows and submenus one `window.menu` request may carry, most rows all menus may hold together, and the longest label. */
export const DESKTOP_MAX_MENU_ROWS = 250;
export const DESKTOP_MAX_MENU_FOLDERS = 40;
export const DESKTOP_MAX_MENU_ROWS_TOGETHER = 600;
export const DESKTOP_MAX_MENU_LABEL_LENGTH = 80;
/** One command in the system menu. Main shows it and sends its id back; it never learns what the command does. */
export interface DesktopMenuCommand {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  /** The editor's own spelling, always with Cmd: `Shift+Cmd+E`. */
  readonly shortcut?: string;
  /** The submenus it sits in, outermost first, joined by ` › `. */
  readonly folder?: string;
}
/**
 * What Undo to Select All in the Edit menu do on the photo. Main draws those rows itself, with its own words and keys, so
 * no row of the page may use these ids but Select's own "All"; the page says only which are on (`window.editing`).
 */
export const DESKTOP_EDIT_COMMANDS = Object.freeze([
  'editor.edit.undo', 'editor.edit.redo', 'editor.edit.cut-pixels', 'editor.edit.copy-composite', 'editor.edit.paste-place-image', 'editor.select.all',
] as const);
export type DesktopEditCommand = (typeof DESKTOP_EDIT_COMMANDS)[number];
/**
 * `typing`: a text field has the keyboard, so those rows edit its text. `marked`: no field has it but words in the page are
 * highlighted, which Copy alone takes. `on`: which rows would act on the photo.
 */
export interface DesktopEditing { readonly typing: boolean; readonly marked: boolean; readonly on: readonly DesktopEditCommand[] }
/** All rows of one menu, in order; `null` is a dividing line. */
export interface DesktopMenuRequest { readonly menu: DesktopMenu; readonly rows: readonly (DesktopMenuCommand | null)[] }

export interface DesktopProgress { readonly done: number; readonly total: number; readonly held: number }
export interface DesktopNamedFile { readonly name: string; readonly bytes: Uint8Array }
export interface DesktopSegmentPoint { readonly x: number; readonly y: number; readonly positive: boolean }
/** A box prompt in whole pixels: edges, so `0 <= x0 < x1 <= width` and `0 <= y0 < y1 <= height`. */
export interface DesktopSegmentBox { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
export interface DesktopSegmentRequest {
  readonly model: DesktopModel;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly points?: readonly DesktopSegmentPoint[];
  readonly box?: DesktopSegmentBox;
  /** Plain words for what to find ("wooden spoon"), SAM 3.1 only and never beside points or a box. */
  readonly text?: string;
}
/** One alternative: `alpha` is width x height bytes, `score` the model's own confidence in 0..1. */
export interface DesktopSegmentMask { readonly alpha: Uint8Array; readonly score: number }
/**
 * `alpha` is the best mask. `masks` (1 to DESKTOP_MAX_SEGMENT_MASKS, in the model's order) are its alternatives when
 * the model has them; `alpha` and every mask together stay within the transfer cap. For `text` the reply carries `named`
 * instead: everything the words fit, the likeliest first, none where nothing does; `alpha` is all of it together.
 */
export interface DesktopSegmentReply {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
  readonly masks?: readonly DesktopSegmentMask[];
  readonly named?: readonly DesktopSegmentMask[];
}
/**
 * Per-CLI listing status the shell sends with `ai.list`. `needs-check`: listed, but the shell checks the CLI's tools
 * inside each consented run and may refuse it there (codex). `offered`: runs as listed. Absent (an older shell): the
 * renderer keeps its own rule.
 */
export const DESKTOP_AI_CLI_STATUSES = Object.freeze(['offered', 'needs-check'] as const);
export type DesktopAiCliStatus = (typeof DESKTOP_AI_CLI_STATUSES)[number];
export interface DesktopAiCatalog {
  readonly clis: readonly { readonly id: DesktopAiCli; readonly version: string; readonly status?: DesktopAiCliStatus }[];
  readonly local: readonly { readonly id: string; readonly label: string }[];
}
export interface DesktopAiRunRequest {
  /** Minted by the page (32 lowercase hex) so `ai.cancel` can name the run. */
  readonly runId: string;
  readonly id: string;
  readonly model?: string;
  readonly prompt: string;
  readonly images?: readonly Uint8Array[];
  readonly timeoutMs: number;
  /** Only for claude: how much it thinks. */
  readonly effort?: (typeof DESKTOP_AI_EFFORTS)[number];
  /** Only for claude: all it is told besides the prompt, instead of its own instructions and the person's settings and notes. */
  readonly system?: string;
  /** Sends `ai.wrote` while the answer is written, where the command gives it in pieces (claude, ollama). It changes nothing of what is asked. */
  readonly pieces?: true;
}

// --- One-app sections (docs/adr/0272-draft-adr-bridge-channels-for-accounts-key-hint-and-test-and.md): accounts, key hint and test, engine setup ------

/** The command-line tools whose sign-in state `accounts.*` reports. State only: no credential ever crosses. */
export const DESKTOP_ACCOUNT_CLIS = Object.freeze(['claude', 'codex', 'gemini', 'agy'] as const);
export type DesktopAccountCliId = (typeof DESKTOP_ACCOUNT_CLIS)[number];
export const DESKTOP_ACCOUNT_SIGNED_IN = Object.freeze(['yes', 'no', 'unknown'] as const);
/** What a sign-in is paid by: a plan, or an account that is billed by use. */
export const DESKTOP_ACCOUNT_PAID_BY = Object.freeze(['plan', 'billed'] as const);
export interface DesktopAccountCli {
  readonly id: DesktopAccountCliId;
  readonly installed: boolean;
  readonly version?: string;
  readonly signedIn: (typeof DESKTOP_ACCOUNT_SIGNED_IN)[number];
  /**
   * Only with `installed: false`: a copy is there, and the app will not run it because another account can change this
   * folder, link or file on the way to it. The home folder is written `~`. Absent from an older shell.
   */
  readonly refusedAt?: string;
  /** Only for claude, signed in, and only to a page that asks (`signIns`): a Claude plan, or an account that is billed by use. Absent: it did not say. */
  readonly paidBy?: (typeof DESKTOP_ACCOUNT_PAID_BY)[number];
}
/** `refusals` asks for `refusedAt`, which an older page could not read. An older shell answers `bad-request` to it: ask again with `{}`. */
/** `signIns` asks for claude alone, looked up anew, with `paidBy`. An older shell refuses it, too: then nobody knows. */
export interface DesktopAccountListRequest { readonly refusals?: true; readonly signIns?: true }
export interface DesktopAccountList { readonly clis: readonly DesktopAccountCli[] }
/** Outcome of a $0 key test; never carries the key or the provider's message. */
export const DESKTOP_KEY_TEST_RESULTS = Object.freeze(['ok', 'rejected', 'rate-limited', 'unreachable', 'failed'] as const);
export interface DesktopKeyHint { readonly provider: DesktopKeyProvider; readonly hint: string }
export const DESKTOP_ENGINE_PLANNERS = Object.freeze(['claude-cli', 'codex-cli', 'agy-cli', 'openai', 'gemini'] as const);
export type DesktopEnginePlanner = (typeof DESKTOP_ENGINE_PLANNERS)[number];
/**
 * What may make pictures for the engine, in the order the Power screen lists them; `none` keeps only the free tools on
 * this Mac, and `agy` is the Antigravity the person signed in to themselves: no key, and only ever their own choice. A new
 * source is one entry here plus its words in `PICTURE_SOURCES` (accountsCopy.ts).
 */
export const DESKTOP_ENGINE_PICTURES = Object.freeze(['gemini', 'openai', 'agy', 'none'] as const);
export type DesktopEnginePictures = (typeof DESKTOP_ENGINE_PICTURES)[number];
export type DesktopPictureService = Exclude<DesktopEnginePictures, 'none'>;
/**
 * The running engine's own answer. `uses`: what it would make a picture with now, in the order it tries them, wherever it
 * got the key. `holds`: those, and an Antigravity it had ready since it started but may not use any more, one of whose pictures may
 * still be finishing. Names only. A service that is resting after a refusal, or whose account is signed out, is still in `uses`.
 */
export interface DesktopPicturesReport { readonly uses: readonly DesktopPictureService[]; readonly holds: readonly DesktopPictureService[] }
/** `checking`: the engine is starting, or has not decided. `unknown`: it gave no answer this app can read. */
export type DesktopPicturesInUse = DesktopPicturesReport | 'checking' | 'unknown';
export const DESKTOP_ENGINE_RUNTIMES = Object.freeze(['bundled', 'repo', 'missing'] as const);
export const DESKTOP_ENGINE_SANDBOXES = Object.freeze(['ready', 'stopped', 'image-missing', 'not-installed'] as const);
export const DESKTOP_ENGINE_NATIVE_MODELS = Object.freeze(['configured', 'not-configured'] as const);
/**
 * `planner.chosen: null` is the needs-account state. `planner.saved` is the person's saved choice (null when none,
 * absent from an older main process); it may name a planner no longer in `choices`. `chosen !== saved` means an
 * automatic pick, which the desktop makes only for a CLI whose sign-in is confirmed.
 *
 * `pictures` (absent from an older main process): `saved` is the person's choice, null until they make one, when the key
 * switches alone decide as before. `chosen` is what the next start uses: null when nothing can make pictures and nobody
 * chose that, which includes a saved key that is gone or switched off, and a saved `agy` that is not installed. `choices` lists every source this shell can run,
 * ready or not.
 *
 * `keysInUse`: the providers whose key the running engine was started with, empty when none runs. A key switched off or
 * forgotten since is still in it, until the engine restarts. Absent from an older main process.
 *
 * `picturesInUse`: what the running engine answered when it was asked what makes pictures now, never worked out by the shell.
 * Null when no engine runs. Compare it with `pictures.chosen`: a choice, a key or a tool can change while an engine runs.
 */
export interface DesktopEngineSetup {
  readonly runtime: (typeof DESKTOP_ENGINE_RUNTIMES)[number];
  readonly sandbox: (typeof DESKTOP_ENGINE_SANDBOXES)[number];
  readonly planner: { readonly chosen: DesktopEnginePlanner | null; readonly choices: readonly DesktopEnginePlanner[]; readonly saved?: DesktopEnginePlanner | null };
  readonly pictures?: { readonly chosen: DesktopEnginePictures | null; readonly choices: readonly DesktopEnginePictures[]; readonly saved: DesktopEnginePictures | null };
  readonly keyUse: { readonly openai: boolean; readonly gemini: boolean };
  readonly keysInUse?: readonly DesktopKeyProvider[];
  readonly picturesInUse?: DesktopPicturesInUse | null;
  readonly nativeModels: (typeof DESKTOP_ENGINE_NATIVE_MODELS)[number];
}
/**
 * One save. With `pictures`, or once a pictures choice is saved, the shell turns off the key switch of every provider that
 * neither job uses any more; it never turns one on unless `keyUse` asks.
 */
export interface DesktopEngineConfigure {
  readonly planner?: DesktopEnginePlanner;
  readonly pictures?: DesktopEnginePictures;
  readonly keyUse?: { readonly provider: DesktopKeyProvider; readonly allowed: boolean };
}

export interface DesktopPhotoItem { readonly name: string; readonly bytes: Uint8Array; readonly width?: number; readonly height?: number }
export interface DesktopPhotosReply {
  readonly items: readonly DesktopPhotoItem[];
  /** The picked pictures that could not be handed over, by the names Photos has for them. An older shell leaves it out. */
  readonly left?: readonly string[];
  /** Picked pictures still to come: `photos.next` hands them over. Left out when there are none. */
  readonly waiting?: number;
}

/** Why no program can run on this Mac: there is no Python for it, its lock does not hold, its files are not as they were shipped, or the process around it does not start. */
export const DESKTOP_DESK_LACKS = Object.freeze(['python', 'lock', 'damaged', 'host'] as const);
export type DesktopDeskLack = (typeof DESKTOP_DESK_LACKS)[number];
/** `rows`: how many it has told so far. */
export interface DesktopDeskJob { readonly id: string; readonly is: DeskJob['is']; readonly state: 'waiting' | 'working'; readonly rows: number }
/** `at`: when its last row was written. */
export interface DesktopDeskOver { readonly id: string; readonly is: DeskJob['is']; readonly rows: number; readonly at: number }
/** A job that broke off: the app was quit, or the process around it went. `at`: when it had begun, 0 where it still waited. `goesOn`: `desk.goOn` takes it up where it was. Not so a wish of an earlier run of the app: what it has cost so far is no longer known, so it is asked anew, under a price. */
export interface DesktopDeskBrokeOff { readonly id: string; readonly is: DeskJob['is']; readonly at: number; readonly goesOn: boolean }
/** `brokeOff`: none of them runs, nor starts by itself; the last that began first. `jobs`: those that are not over, in their order. `over`: the last that are, the newest first, for a window that was closed when they ended and holds no id: each until `desk.letGo`. `free`: the room on the disk, in bytes. */
export interface DesktopDeskStatus { readonly lacks: DesktopDeskLack | null; readonly jobs: readonly DesktopDeskJob[]; readonly over?: readonly DesktopDeskOver[]; readonly brokeOff?: readonly DesktopDeskBrokeOff[]; readonly free?: number }
/** Into a job that is named by its id, before it starts or while it runs: a picture as RGBA, 8 bit, sRGB and upright, or a file of words as it is. */
export type DesktopDeskGive = { readonly id: string; readonly name: string } & (
  | { readonly width: number; readonly height: number; readonly pixels: Uint8Array }
  | { readonly words: Uint8Array });
/** A picture that lies there raw comes as RGBA with its size, any other file as its bytes. */
export type DesktopDeskTaken = { readonly width: number; readonly height: number; readonly pixels: Uint8Array } | { readonly bytes: Uint8Array };
/** `next`: where to read on from. */
export interface DesktopDeskRows { readonly rows: readonly AnyDeskRow[]; readonly next: number; readonly isOver: boolean }
/** Some pages of a person's words; what is longer goes in as a file of words. */
export const DESKTOP_MOST_DESK_WISH_LENGTH = 8000;
/** In UTF-16 code units: nearly four times the longest program that a model has written so far. */
export const DESKTOP_MOST_DESK_PROGRAM_LENGTH = 24_576;
/** A sentence or a list, typed into one field. */
export const DESKTOP_MOST_DESK_ANSWER_LENGTH = 2000;
/** A price list of some thousand rows, as the command line takes it. */
export const DESKTOP_MOST_DESK_WORDS_BYTES = 256 * 1024;
/** They wait one behind the other: more than anybody starts by hand. */
export const DESKTOP_MOST_DESK_JOBS = 100;
/** As many as a person could still be looking for. */
export const DESKTOP_MOST_DESK_OVER = 20;
/** In one reply; the rest comes with the next. */
export const DESKTOP_MOST_DESK_ROWS = 1000;
/** A call that waits longer could not be told from one that is lost. */
export const DESKTOP_MOST_DESK_WAIT_MS = 30_000;

// --- Primitive checks -------------------------------------------------------------------------

type Rec = Readonly<Record<string, unknown>>;

// eslint-disable-next-line no-restricted-syntax -- this file must import nothing (desktop main and preload compile it alone), and it is stricter than the shared tier: only Object.prototype or null prototypes, never arrays.
function isRecord(value: unknown): value is Rec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** A plain object with exactly the required keys plus any of the optional ones, nothing else. */
function hasExactKeys(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Rec {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  for (const key of required) if (!Object.prototype.hasOwnProperty.call(value, key)) return false;
  return keys.every(key => required.includes(key) || optional.includes(key));
}

function isCount(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function isPositiveCount(value: unknown, max: number): value is number {
  return isCount(value, max) && value >= 1;
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isBytes(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array && value.byteLength <= DESKTOP_MAX_TRANSFER_BYTES;
}

function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= DESKTOP_MAX_NAME_LENGTH
    && !value.includes('\0') && !value.includes('/') && !value.includes('\\');
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

// Anything a Windows or POSIX resolver could read as leaving the grant: a colon (drive letters,
// drive-relative `C:x`, NTFS streams `a:x`), a backslash, NUL or another control character.
const UNSAFE_PATH_CHARACTER = /[:\\\u0000-\u001f\u007f]/u;
// Windows device names (with any extension) and a trailing dot or space, which Windows strips, so
// `a.jpg.` or `a.jpg ` would name a different file than the one checked.
const UNSAFE_SEGMENT = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)|[. ]$/iu;

/**
 * A relative POSIX path inside a granted folder: 1 to 1,024 characters, no leading slash (so no
 * absolute or UNC path), no colon, backslash, NUL or control character, no empty segment, no
 * segment ending in a dot or space (which covers `.` and `..`), and no Windows device name.
 */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > DESKTOP_MAX_PATH_LENGTH) return false;
  if (UNSAFE_PATH_CHARACTER.test(value) || value.startsWith('/')) return false;
  return value.split('/').every(segment => segment !== '' && !UNSAFE_SEGMENT.test(segment));
}

/** Grant and hold ids are 32 lowercase hex characters minted by main. */
export function isGrantId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/u.test(value);
}

function isGrant(value: unknown): value is DesktopFolderGrant {
  return hasExactKeys(value, ['id', 'name']) && isGrantId(value.id) && isName(value.name);
}

function isEntry(value: unknown): value is DesktopFolderEntry {
  return hasExactKeys(value, ['path', 'kind', 'size', 'modified'])
    && isSafeRelativePath(value.path)
    && (value.kind === 'file' || value.kind === 'folder')
    && isCount(value.size, Number.MAX_SAFE_INTEGER)
    && isTime(value.modified);
}

function isEngineStatus(value: unknown): value is DesktopEngineStatus {
  return hasExactKeys(value, ['state']) && isOneOf(DESKTOP_ENGINE_STATES, value.state);
}

function arrayOf<T>(value: unknown, max: number, item: (entry: unknown) => entry is T): value is readonly T[] {
  if (!Array.isArray(value) || value.length > max) return false;
  // A hole is not an entry: `every` skips holes, so check each index by hand.
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index) || !item(value[index])) return false;
  }
  return true;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** A PNG whose IHDR (the first chunk, as the format requires) states exactly `width` by `height`. */
function isPngOfSize(bytes: Uint8Array, width: number, height: number): boolean {
  if (bytes.byteLength < 33 || !PNG_SIGNATURE.every((byte, at) => bytes[at] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return false;
  return view.getUint32(16) === width && view.getUint32(20) === height;
}

// --- Wave 3 section checks ---------------------------------------------------------------------

// Whitespace, control (Cc) and invisible format (Cf) characters: the provider-key shape rule.
const FORBIDDEN_KEY_CHARACTER = /[\s\p{Cc}\p{Cf}]/u;
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;
// A scheme with `//`, a bare `www.` host, or a scheme that runs or reads something on its own.
const URL_LIKE = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:javascript|data|file|mailto|vbscript):/iu;
const NOTICE_TAG = /^[A-Za-z0-9._:-]{1,64}$/u;
// Starts with a letter or digit, so a CLI never reads it as a flag.
const AI_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;
const AI_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/u;
const PRINTABLE_VERSION = /^[\x20-\x7e]{1,64}$/u;

function isKeyProvider(value: unknown): value is DesktopKeyProvider {
  return isOneOf(DESKTOP_KEY_PROVIDERS, value);
}

/** A provider key of the stored shape. Never reads more of the value than its length and characters. */
function isProviderKey(value: unknown): value is string {
  return typeof value === 'string' && value.length >= DESKTOP_MIN_KEY_LENGTH && value.length <= DESKTOP_MAX_KEY_LENGTH
    && !FORBIDDEN_KEY_CHARACTER.test(value);
}

function isNoticeText(value: unknown, min: number, max: number, newlines: boolean): value is string {
  if (typeof value !== 'string' || value.length < min || value.length > max) return false;
  const checked = newlines ? value.replace(/\n/gu, '') : value;
  return !CONTROL_OR_FORMAT.test(checked) && !URL_LIKE.test(value);
}

function isNoticeTag(value: unknown): value is string {
  return typeof value === 'string' && NOTICE_TAG.test(value);
}

/**
 * One file name with no folder part: a safe relative path of a single segment (so no slash,
 * backslash, colon, NUL, control character, device name, `.`/`..` or trailing dot or space), at
 * most 255 characters, and no invisible format character (a bidi override can disguise `.exe`).
 */
export function isSafeFileName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= DESKTOP_MAX_NAME_LENGTH && !value.includes('/')
    && isSafeRelativePath(value) && !/\p{Cf}/u.test(value);
}

function isNonEmptyBytes(value: unknown): value is Uint8Array {
  return isBytes(value) && value.byteLength > 0;
}

function withinTransferCap(items: readonly { readonly bytes: Uint8Array }[]): boolean {
  let total = 0;
  for (const item of items) {
    total += item.bytes.byteLength;
    if (total > DESKTOP_MAX_TRANSFER_BYTES) return false;
  }
  return true;
}

function isNamedFile(value: unknown): value is DesktopNamedFile {
  return hasExactKeys(value, ['name', 'bytes']) && isSafeFileName(value.name) && isBytes(value.bytes);
}

function isPhotoItem(value: unknown): value is DesktopPhotoItem {
  if (!hasExactKeys(value, ['name', 'bytes'], ['width', 'height'])) return false;
  if (!isSafeFileName(value.name) || !isNonEmptyBytes(value.bytes)) return false;
  const edgeOk = (key: 'width' | 'height') => !Object.prototype.hasOwnProperty.call(value, key)
    || isPositiveCount(value[key], DESKTOP_MAX_IMAGE_EDGE);
  return edgeOk('width') && edgeOk('height');
}

function copyPhotoItem(item: DesktopPhotoItem): DesktopPhotoItem {
  return {
    name: item.name,
    bytes: item.bytes,
    ...(item.width === undefined ? {} : { width: item.width }),
    ...(item.height === undefined ? {} : { height: item.height }),
  };
}

function photosReply(input: unknown): DesktopPhotosReply | undefined {
  if (!hasExactKeys(input, ['items'], ['left', 'waiting'])) return undefined;
  if (!arrayOf(input.items, DESKTOP_MAX_PHOTOS, isPhotoItem) || !withinTransferCap(input.items)) return undefined;
  const { left, waiting } = input;
  if (left !== undefined && !arrayOf(left, DESKTOP_MAX_PHOTOS, isSafeFileName)) return undefined;
  if (waiting !== undefined && !isPositiveCount(waiting, DESKTOP_MAX_PHOTOS)) return undefined;
  return { items: input.items.map(copyPhotoItem), ...(left === undefined ? {} : { left: [...left] }), ...(waiting === undefined ? {} : { waiting }) };
}

function isSegmentPoint(value: unknown, width: number, height: number): value is DesktopSegmentPoint {
  return hasExactKeys(value, ['x', 'y', 'positive'])
    && typeof value.x === 'number' && Number.isFinite(value.x) && value.x >= 0 && value.x < width
    && typeof value.y === 'number' && Number.isFinite(value.y) && value.y >= 0 && value.y < height
    && typeof value.positive === 'boolean';
}

function isSegmentBox(value: unknown, width: number, height: number): value is DesktopSegmentBox {
  return hasExactKeys(value, ['x0', 'y0', 'x1', 'y1'])
    && isCount(value.x0, width) && isCount(value.x1, width) && value.x0 < value.x1
    && isCount(value.y0, height) && isCount(value.y1, height) && value.y0 < value.y1;
}

function isSegmentMask(value: unknown, pixels: number): value is DesktopSegmentMask {
  return hasExactKeys(value, ['alpha', 'score'])
    && isBytes(value.alpha) && value.alpha.byteLength === pixels
    && typeof value.score === 'number' && Number.isFinite(value.score) && value.score >= 0 && value.score <= 1;
}

/** Printable words on one line. */
function isSegmentText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= DESKTOP_MAX_SEGMENT_TEXT && !/[\p{Cc}\p{Cf}]/u.test(value);
}

function isAiId(value: unknown): value is string {
  return typeof value === 'string' && AI_ID.test(value);
}

function isAiModel(value: unknown): value is string {
  return typeof value === 'string' && AI_MODEL.test(value);
}

function isAiPrompt(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= DESKTOP_MAX_AI_PROMPT_LENGTH && !value.includes('\0');
}

function isAiCli(value: unknown): value is DesktopAiCatalog['clis'][number] {
  return hasExactKeys(value, ['id', 'version'], ['status']) && isOneOf(DESKTOP_AI_CLIS, value.id)
    && typeof value.version === 'string' && PRINTABLE_VERSION.test(value.version)
    && (!Object.prototype.hasOwnProperty.call(value, 'status') || isOneOf(DESKTOP_AI_CLI_STATUSES, value.status));
}

function isAiLocal(value: unknown): value is DesktopAiCatalog['local'][number] {
  return hasExactKeys(value, ['id', 'label']) && isAiId(value.id)
    && typeof value.label === 'string' && value.label.length >= 1 && value.label.length <= DESKTOP_MAX_AI_LABEL_LENGTH
    && !CONTROL_OR_FORMAT.test(value.label);
}

// --- One-app section checks ---------------------------------------------------------------------

// A digit-led version such as 2.1.0 or 2.1.0+b3: API keys and tokens start with letters and carry no short suffix.
const ACCOUNT_VERSION = /^\d{1,4}(?:\.\d{1,6}){0,3}(?:[+-][0-9A-Za-z.]{1,16})?$/u;
const KEY_HINT = /^[A-Za-z0-9_-]{4}$/u;
const hasKey = (value: Rec, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/** An absolute path, or one in the home folder written `~`. */
export function isRefusedAt(value: unknown): value is string {
  return typeof value === 'string' && value.length <= DESKTOP_MAX_PATH_LENGTH && /^(?:\/|~(?:\/|$))/u.test(value) && !CONTROL_OR_FORMAT.test(value);
}

function isAccountCli(value: unknown): value is DesktopAccountCli {
  return hasExactKeys(value, ['id', 'installed', 'signedIn'], ['version', 'refusedAt', 'paidBy']) && isOneOf(DESKTOP_ACCOUNT_CLIS, value.id)
    && typeof value.installed === 'boolean' && isOneOf(DESKTOP_ACCOUNT_SIGNED_IN, value.signedIn)
    && (!hasKey(value, 'version') || (typeof value.version === 'string' && ACCOUNT_VERSION.test(value.version)))
    && (!hasKey(value, 'refusedAt') || (value.installed === false && isRefusedAt(value.refusedAt)))
    && (!hasKey(value, 'paidBy') || (value.id === 'claude' && value.signedIn === 'yes' && isOneOf(DESKTOP_ACCOUNT_PAID_BY, value.paidBy)))
    // A CLI that is not installed cannot be signed in, and has no version to report.
    && (value.installed === true || (value.signedIn !== 'yes' && !hasKey(value, 'version')));
}

function isKeyHint(value: unknown): value is DesktopKeyHint {
  return hasExactKeys(value, ['provider', 'hint']) && isKeyProvider(value.provider)
    && typeof value.hint === 'string' && KEY_HINT.test(value.hint);
}

function isEnginePlanner(value: unknown): value is DesktopEnginePlanner {
  return isOneOf(DESKTOP_ENGINE_PLANNERS, value);
}

const isPictureService = (value: unknown): value is DesktopPictureService => isEnginePictures(value) && value !== 'none';
function isEnginePictures(value: unknown): value is DesktopEnginePictures {
  return isOneOf(DESKTOP_ENGINE_PICTURES, value);
}
const isServiceList = (value: unknown): value is readonly DesktopPictureService[] => arrayOf(value, DESKTOP_ENGINE_PICTURES.length, isPictureService) && new Set(value).size === value.length;
/** What the engine says it makes pictures with, or undefined when it is not such an answer. */
export function parsePicturesReport(value: unknown): DesktopPicturesReport | 'checking' | undefined {
  if (value === 'checking') return value;
  if (!hasExactKeys(value, ['uses', 'holds']) || !isServiceList(value.uses) || !isServiceList(value.holds)) return undefined;
  const { uses, holds } = value;
  return uses.every(id => holds.includes(id)) ? { uses: [...uses], holds: [...holds] } : undefined;
}

/** Undefined when malformed: `chosen` must be a listed choice, and a key may be chosen only while its switch is on. */
function parseEnginePictures(value: unknown, keyUse: DesktopEngineSetup['keyUse']): DesktopEngineSetup['pictures'] {
  if (!hasExactKeys(value, ['chosen', 'choices', 'saved'])) return undefined;
  const { chosen, choices, saved } = value;
  if (!(chosen === null || isEnginePictures(chosen)) || !(saved === null || isEnginePictures(saved))) return undefined;
  if (!arrayOf(choices, DESKTOP_ENGINE_PICTURES.length, isEnginePictures) || new Set(choices).size !== choices.length) return undefined;
  if (chosen !== null && !choices.includes(chosen)) return undefined;
  if (isKeyProvider(chosen) && !keyUse[chosen]) return undefined;
  return { chosen, choices: [...choices], saved };
}

const accountList: Parse<DesktopAccountList> = input => {
  if (!hasExactKeys(input, ['clis'])) return undefined;
  const clis = input.clis;
  if (!arrayOf(clis, DESKTOP_ACCOUNT_CLIS.length, isAccountCli) || new Set(clis.map(cli => cli.id)).size !== clis.length) return undefined;
  return {
    clis: clis.map(cli => ({
      id: cli.id, installed: cli.installed,
      ...(cli.version === undefined ? {} : { version: cli.version }),
      signedIn: cli.signedIn,
      ...(cli.refusedAt === undefined ? {} : { refusedAt: cli.refusedAt }),
      ...(cli.paidBy === undefined ? {} : { paidBy: cli.paidBy }),
    })),
  };
};

const accountListRequest: Parse<DesktopAccountListRequest> = input => (
  !hasExactKeys(input, [], ['refusals', 'signIns']) || Object.values(input).some(one => one !== true) ? undefined : { ...(hasKey(input, 'refusals') ? { refusals: true as const } : {}), ...(hasKey(input, 'signIns') ? { signIns: true as const } : {}) }
);

const engineSetup: Parse<DesktopEngineSetup> = input => {
  if (!hasExactKeys(input, ['runtime', 'sandbox', 'planner', 'keyUse', 'nativeModels'], ['pictures', 'keysInUse', 'picturesInUse'])) return undefined;
  const { runtime, sandbox, planner, keyUse, nativeModels } = input;
  if (!isOneOf(DESKTOP_ENGINE_RUNTIMES, runtime) || !isOneOf(DESKTOP_ENGINE_SANDBOXES, sandbox)) return undefined;
  if (!isOneOf(DESKTOP_ENGINE_NATIVE_MODELS, nativeModels)) return undefined;
  if (!hasExactKeys(planner, ['chosen', 'choices'], ['saved']) || !(planner.chosen === null || isEnginePlanner(planner.chosen))) return undefined;
  const hasSaved = Object.prototype.hasOwnProperty.call(planner, 'saved');
  if (hasSaved && !(planner.saved === null || isEnginePlanner(planner.saved))) return undefined;
  if (!arrayOf(planner.choices, DESKTOP_ENGINE_PLANNERS.length, isEnginePlanner) || new Set(planner.choices).size !== planner.choices.length) return undefined;
  if (!hasExactKeys(keyUse, ['openai', 'gemini']) || typeof keyUse.openai !== 'boolean' || typeof keyUse.gemini !== 'boolean') return undefined;
  // The chosen planner is one of the choices, and a key-backed planner needs its key switch on.
  if (planner.chosen !== null && !planner.choices.includes(planner.chosen)) return undefined;
  if ((planner.chosen === 'openai' && !keyUse.openai) || (planner.chosen === 'gemini' && !keyUse.gemini)) return undefined;
  const switches = { openai: keyUse.openai, gemini: keyUse.gemini };
  const hasPictures = Object.prototype.hasOwnProperty.call(input, 'pictures');
  const pictures = hasPictures ? parseEnginePictures(input.pictures, switches) : undefined;
  if (hasPictures && pictures === undefined) return undefined;
  const inUse = input.keysInUse;
  const hasInUse = Object.prototype.hasOwnProperty.call(input, 'keysInUse');
  if (hasInUse && !(arrayOf(inUse, DESKTOP_KEY_PROVIDERS.length, isKeyProvider) && new Set(inUse).size === inUse.length)) return undefined;
  const hasPicturesInUse = Object.prototype.hasOwnProperty.call(input, 'picturesInUse');
  const picturesInUse = input.picturesInUse === null || input.picturesInUse === 'unknown' ? input.picturesInUse : parsePicturesReport(input.picturesInUse);
  if (hasPicturesInUse && picturesInUse === undefined) return undefined;
  return {
    runtime, sandbox, nativeModels,
    planner: { chosen: planner.chosen, choices: [...planner.choices], ...(hasSaved ? { saved: planner.saved as DesktopEnginePlanner | null } : {}) },
    ...(pictures === undefined ? {} : { pictures }),
    keyUse: switches,
    ...(hasInUse ? { keysInUse: [...inUse as DesktopKeyProvider[]] } : {}),
    ...(picturesInUse === undefined ? {} : { picturesInUse }),
  };
};

// --- System menu checks -------------------------------------------------------------------------

const MENU_COMMAND_ID = /^editor\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/u;
const MENU_SHORTCUT = /^((?:Alt\+|Cmd\+|Shift\+){1,3})([A-Z0-9+\-;'/[\],.])$/u;
const MENU_FOLDER_SEPARATOR = ' › ';
/** Keys of macOS and of the rows main draws itself. Control is no modifier here, so Control+Cmd+F cannot be written at all. */
const SYSTEM_KEYS = new Set([
  'Cmd+Q', 'Alt+Cmd+Q', 'Cmd+Shift+Q', 'Alt+Cmd+Shift+Q', 'Cmd+W', 'Alt+Cmd+W', 'Cmd+Shift+W', 'Cmd+H', 'Alt+Cmd+H', 'Cmd+M', 'Alt+Cmd+M', 'Cmd+,',
  'Alt+Cmd+D', 'Cmd+Shift+/', 'Cmd+Shift+3', 'Cmd+Shift+4', 'Cmd+Shift+5',
  'Cmd+Z', 'Cmd+Shift+Z', 'Cmd+X', 'Cmd+C', 'Cmd+V', 'Alt+Cmd+Shift+V', 'Cmd+A',
]);
/** The words of the rows macOS and main draw. A row or submenu of the page may not pass for one. */
const SYSTEM_WORDS = /^(?:about|new from clipboard|quit|hide|services|settings|preferences|hide others|show all|close|close photo|close window|close all|undo|redo|cut|copy|paste|paste and match style|delete|select all|minimi[sz]e|zoom|bring all to front|(?:toggle|enter|exit) full screen)$/u;
/** The app's names as `npm run brand` writes them: this file imports nothing. */
const OWN_NAMES = ['Creative Gates'];
/** "Quit <the app>" is the system's row too, whichever of its names it has. */
const OWN_NAME_WORDS = new RegExp(` (?:${[...OWN_NAMES, 'gimpshop web', 'gimpshop'].map(name => name.toLowerCase().replace(/[.]/gu, '\\.')).join('|')})(?![\\p{L}\\p{N}])`, 'gu');

/** As in Photoshop for the Mac: Cmd+M is Curves, and main's own Minimize takes Control+Cmd+M. */
const CURVES = { id: 'editor.image.curves', key: 'Cmd+M' };

/** A key the page's row `id` may show: Cmd, each modifier once, and not one the system uses. */
export function isMenuShortcut(id: string, value: unknown): value is string {
  const parts = typeof value === 'string' ? MENU_SHORTCUT.exec(value) : null;
  if (parts === null) return false;
  const modifiers = parts[1]!.split('+').filter(name => name !== '').sort();
  const key = `${modifiers.join('+')}+${parts[2]!}`;
  return modifiers.includes('Cmd') && new Set(modifiers).size === modifiers.length && (!SYSTEM_KEYS.has(key) || (id === CURVES.id && key === CURVES.key));
}

/** Words only: a slash or backslash must stand between spaces ("Pinch / Bulge"), so no label can hold a path or an address. */
export function isMenuLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= DESKTOP_MAX_MENU_LABEL_LENGTH
    && !CONTROL_OR_FORMAT.test(value) && !/[^ ][\\/]|[\\/][^ ]/u.test(value)
    && !SYSTEM_WORDS.test(value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').replace(OWN_NAME_WORDS, '').replace(/[ .]+$/u, '').trimStart());
}

function isMenuFolder(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const names = value.split(MENU_FOLDER_SEPARATOR);
  return names.length <= 3 && names.every(isMenuLabel);
}

/** Each named field read once, as data: a getter, an inherited field or an unknown one is no answer. */
function ownFields(value: unknown, required: readonly string[], optional: readonly string[] = []): Rec | undefined {
  if (!hasExactKeys(value, required, optional)) return undefined;
  const fields = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (field === undefined || !('value' in field)) return undefined;
    fields[key] = field.value;
  }
  return fields;
}

/** A list's entries by index, each read once as data; undefined for a hole, a getter or too many. */
function ownEntries(value: unknown, max: number): unknown[] | undefined {
  if (!Array.isArray(value) || value.length > max) return undefined;
  const entries: unknown[] = [];
  for (let index = 0, count = value.length; index < count; index += 1) {
    const entry = Object.getOwnPropertyDescriptor(value, index);
    if (entry === undefined || !('value' in entry)) return undefined;
    entries.push(entry.value);
  }
  return entries;
}

function menuRow(value: unknown): DesktopMenuCommand | undefined {
  const { id, label, enabled, shortcut, folder } = ownFields(value, ['id', 'label', 'enabled'], ['shortcut', 'folder']) ?? {};
  if (typeof id !== 'string' || id.length > 128 || !MENU_COMMAND_ID.test(id) || !isMenuLabel(label) || typeof enabled !== 'boolean') return undefined;
  if ((shortcut !== undefined && !isMenuShortcut(id, shortcut)) || (folder !== undefined && !isMenuFolder(folder))) return undefined;
  return { id, label, enabled, ...(shortcut === undefined ? {} : { shortcut }), ...(folder === undefined ? {} : { folder }) };
}

const menuRequest: Parse<DesktopMenuRequest> = input => {
  const { menu, rows: list } = ownFields(input, ['menu', 'rows']) ?? {};
  const entries = ownEntries(list, DESKTOP_MAX_MENU_ROWS);
  if (!isOneOf(DESKTOP_MENUS, menu) || entries === undefined) return undefined;
  const rows: (DesktopMenuCommand | null)[] = [];
  const ids = new Set<string>();
  const folders = new Set<string>();
  for (const entry of entries) {
    if (entry === null) { rows.push(null); continue; }
    const row = menuRow(entry);
    if (row === undefined || ids.has(row.id)) return undefined;
    if (isOneOf(DESKTOP_EDIT_COMMANDS, row.id) && !(menu === 'Select' && row.id === 'editor.select.all')) return undefined;
    ids.add(row.id);
    if (row.folder !== undefined) folders.add(row.folder);
    rows.push(row);
  }
  return folders.size > DESKTOP_MAX_MENU_FOLDERS ? undefined : { menu, rows };
};

const editing: Parse<DesktopEditing> = input => {
  const { typing, marked, on: list } = ownFields(input, ['typing', 'marked', 'on']) ?? {};
  const on = ownEntries(list, DESKTOP_EDIT_COMMANDS.length);
  if (typeof typing !== 'boolean' || typeof marked !== 'boolean' || on === undefined || !on.every(id => isOneOf(DESKTOP_EDIT_COMMANDS, id)) || new Set(on).size !== on.length) return undefined;
  return { typing, marked, on: on as DesktopEditCommand[] };
};

// --- Request and response parsers ------------------------------------------------------------

type Parse<T> = (input: unknown) => T | undefined;

const empty: Parse<Readonly<Record<string, never>>> = input => (hasExactKeys(input, []) ? {} : undefined);
const nothing: Parse<null> = input => (input === null ? null : undefined);
const grantOnly: Parse<{ readonly grantId: string }> = input => (
  hasExactKeys(input, ['grantId']) && isGrantId(input.grantId) ? { grantId: input.grantId } : undefined
);
const fileNames: Parse<{ readonly names: readonly string[] }> = input => (
  hasExactKeys(input, ['names']) && arrayOf(input.names, DESKTOP_MAX_KEPT_FILES, isSafeFileName) ? { names: [...input.names] } : undefined
);
const engineStatus: Parse<DesktopEngineStatus> = input => (isEngineStatus(input) ? { state: input.state } : undefined);
const providerOnly: Parse<{ readonly provider: DesktopKeyProvider }> = input => (
  hasExactKeys(input, ['provider']) && isKeyProvider(input.provider) ? { provider: input.provider } : undefined
);
/** `isForced`: started with `--program-box`. `isKnown`: the person has read the card about the new Ask. */
const isUsd = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const askWayState: Parse<DesktopAskWayState> = input => (
  hasExactKeys(input, ['chosen', 'hasKey', 'hint']) && (input.chosen === null || isAskWay(input.chosen)) && typeof input.hasKey === 'boolean' && (input.hint === null || (typeof input.hint === 'string' && /^[A-Za-z0-9_-]{4}$/u.test(input.hint)))
    ? { chosen: input.chosen, hasKey: input.hasKey, hint: input.hint } : undefined
);
/** Null for what is no text, or too long. A letter takes three bytes at most, so nothing larger is even read. */
export function askWayText(value: unknown): string | null {
  let text = value;
  if (isBytes(value)) { if (value.byteLength > MOST_ASK_WAY_TEXT * 3) return null; try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(value); } catch { return null; } }
  return typeof text === 'string' && text.length <= MOST_ASK_WAY_TEXT ? text : null;
}
const asBytes = (text: string | Uint8Array): Uint8Array => (typeof text === 'string' ? new TextEncoder().encode(text) : text);
function askWayRequest(input: unknown): DesktopAskWayRequest | undefined {
  if (!hasExactKeys(input, ['runId', 'wish', 'mostUsd', 'model', 'system', 'prompt', 'timeoutMs'], ['effort', 'images', 'once', 'pieces'])) return undefined;
  const { effort, images, model, mostUsd, once, pieces, prompt, runId, system, timeoutMs, wish } = input;
  if (!isGrantId(runId) || !isGrantId(wish) || !isUsd(mostUsd) || mostUsd <= 0 || !isKeyModel(model) || !askWayText(prompt) || askWayText(system) === null) return undefined;
  if (!isCount(timeoutMs, DESKTOP_AI_MAX_TIMEOUT_MS) || timeoutMs < DESKTOP_AI_MIN_TIMEOUT_MS || (once !== undefined && once !== true) || (pieces !== undefined && pieces !== true) || (effort !== undefined && !isOneOf(DESKTOP_AI_EFFORTS, effort))) return undefined;
  if (images !== undefined && !(arrayOf(images, MOST_ASK_WAY_IMAGES, isNonEmptyBytes) && withinTransferCap(images.map(bytes => ({ bytes }))))) return undefined;
  return { runId, wish, mostUsd, model, system: asBytes(system as string | Uint8Array), prompt: asBytes(prompt as string | Uint8Array), timeoutMs, ...(effort === undefined ? {} : { effort }), ...(images === undefined ? {} : { images: [...images] }), ...(once ? { once } : {}), ...(pieces ? { pieces } : {}) };
}
const askWayAnswer: Parse<DesktopAskWayAnswer> = input => (
  hasExactKeys(input, ['text', 'usd']) && isUsd(input.usd) && typeof input.text === 'string' && input.text.length <= DESKTOP_MAX_AI_REPLY_LENGTH ? { text: input.text, usd: input.usd }
    : hasExactKeys(input, ['why', 'usd']) && isUsd(input.usd) && isOneOf(KEY_TROUBLES, input.why) ? { why: input.why, usd: input.usd } : undefined
);

const newAskState: Parse<{ readonly on: boolean; readonly isForced: boolean; readonly isKnown: boolean }> = input => (
  hasExactKeys(input, ['on', 'isForced', 'isKnown']) && typeof input.on === 'boolean' && typeof input.isForced === 'boolean' && typeof input.isKnown === 'boolean'
    ? { on: input.on, isForced: input.isForced, isKnown: input.isKnown } : undefined
);
const loginState: Parse<{ readonly openAtLogin: boolean }> = input => (
  hasExactKeys(input, ['openAtLogin']) && typeof input.openAtLogin === 'boolean' ? { openAtLogin: input.openAtLogin } : undefined
);
/** Which of the boxes; the first where nothing is said. */
const isBoxNumber = (value: unknown): value is number | undefined => value === undefined || (Number.isInteger(value) && (value as number) >= 0 && (value as number) < MOST_PROGRAM_BOXES);
const boxFrame: Parse<{ readonly frame: Uint8Array; readonly box?: number }> = input => (
  hasExactKeys(input, ['frame'], ['box']) && isNonEmptyBytes(input.frame) && isBoxNumber(input.box) ? { frame: input.frame, ...(input.box === undefined ? {} : { box: input.box }) } : undefined
);
const boxEnd: Parse<{ readonly box?: number }> = input => (hasExactKeys(input, [], ['box']) && isBoxNumber(input.box) ? (input.box === undefined ? {} : { box: input.box }) : undefined);
const boxAnswer: Parse<{ readonly frame: Uint8Array; readonly failed: null } | { readonly frame: null; readonly failed: ProgramBoxFailureCode }> = (input) => {
  if (!hasExactKeys(input, ['frame', 'failed'])) return undefined;
  if (input.failed === null) return isNonEmptyBytes(input.frame) ? { frame: input.frame, failed: null } : undefined;
  return input.frame === null && isOneOf(PROGRAM_BOX_FAILURES, input.failed) ? { frame: null, failed: input.failed } : undefined;
};

const deskText = (value: unknown, most: number): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= most;
const jobOnly: Parse<{ readonly id: string }> = input => (hasExactKeys(input, ['id']) && isGrantId(input.id) ? { id: input.id } : undefined);
/** The name of one file that is handed in. */
const isGivenName = (value: unknown): value is string => isDeskFileName(value) && !value.includes('/');
/** Some names, each of a file of its own on the disk. */
const deskNames = (value: unknown, isName: (one: unknown) => one is string): value is readonly string[] => arrayOf(value, DESKTOP_MAX_FILES, isName) && value.length > 0 && sameDeskNames(value) === null;
/** A job as it crosses the bridge, and as it is read back from its folder. */
export function isDeskJob(value: unknown): value is DeskJob {
  if (!isRecord(value) || !isGrantId(value.id)) return false;
  if (value.is === 'folder') {
    const isLinked = Object.hasOwn(value, 'grantId');
    return hasExactKeys(value, isLinked ? ['is', 'id', 'program', 'grantId'] : ['is', 'id', 'program', 'photos'], isLinked ? ['photos'] : []) && deskText(value.program, DESKTOP_MOST_DESK_PROGRAM_LENGTH)
      && (!isLinked || isGrantId(value.grantId)) && (!Object.hasOwn(value, 'photos') || deskNames(value.photos, isLinked ? isSafeRelativePath : isGivenName));
  }
  if (!deskNames(value.photos, isGivenName) || (Object.hasOwn(value, 'texts') && !(deskNames(value.texts, isGivenName) && sameDeskNames([...value.photos, ...value.texts]) === null))) return false;
  if (value.is === 'program') return hasExactKeys(value, ['is', 'id', 'program', 'photos'], ['texts']) && deskText(value.program, DESKTOP_MOST_DESK_PROGRAM_LENGTH);
  return value.is === 'wish' && hasExactKeys(value, ['is', 'id', 'wish', 'photos', 'way', 'pays', 'mostUsd'], ['texts']) && deskText(value.wish, DESKTOP_MOST_DESK_WISH_LENGTH)
    && isAskWay(value.way) && isOneOf(DESK_PAYS, value.pays) && (value.way === 'key') === (value.pays === 'key') && isUsd(value.mostUsd) && (value.mostUsd > 0 || value.way === 'plan') && value.mostUsd <= DESKTOP_MOST_WISH_USD;
}
const isDeskOver = (value: unknown): value is readonly DesktopDeskOver[] => arrayOf(value, DESKTOP_MOST_DESK_OVER, (job): job is DesktopDeskOver => (
  hasExactKeys(job, ['id', 'is', 'rows', 'at']) && isGrantId(job.id) && isOneOf(DESK_JOBS, job.is) && isCount(job.rows, Number.MAX_SAFE_INTEGER) && isTime(job.at)
));
const isDeskBrokeOff = (value: unknown): value is readonly DesktopDeskBrokeOff[] => arrayOf(value, DESKTOP_MOST_DESK_OVER, (job): job is DesktopDeskBrokeOff => (
  hasExactKeys(job, ['id', 'is', 'at', 'goesOn']) && isGrantId(job.id) && isOneOf(DESK_JOBS, job.is) && isTime(job.at) && typeof job.goesOn === 'boolean'
));
const deskStatus: Parse<DesktopDeskStatus> = input => (
  hasExactKeys(input, ['lacks', 'jobs'], ['over', 'brokeOff', 'free']) && (!Object.hasOwn(input, 'free') || isCount(input.free, Number.MAX_SAFE_INTEGER)) && (!Object.hasOwn(input, 'brokeOff') || isDeskBrokeOff(input.brokeOff)) && (input.lacks === null || isOneOf(DESKTOP_DESK_LACKS, input.lacks)) && arrayOf(input.jobs, DESKTOP_MOST_DESK_JOBS, (job): job is DesktopDeskJob => (
    hasExactKeys(job, ['id', 'is', 'state', 'rows']) && isGrantId(job.id) && isOneOf(DESK_JOBS, job.is) && isOneOf(['waiting', 'working'], job.state) && isCount(job.rows, Number.MAX_SAFE_INTEGER)
  )) && (!Object.hasOwn(input, 'over') || isDeskOver(input.over)) ? { lacks: input.lacks, jobs: [...input.jobs], ...(isDeskOver(input.over) ? { over: [...input.over] } : {}), ...(isDeskBrokeOff(input.brokeOff) ? { brokeOff: [...input.brokeOff] } : {}), ...(typeof input.free === 'number' ? { free: input.free } : {}) } : undefined
);
const isDeskPixels = (value: Rec): value is Rec & { readonly width: number; readonly height: number; readonly pixels: Uint8Array } => (
  isPositiveCount(value.width, DESKTOP_MAX_IMAGE_EDGE) && isPositiveCount(value.height, DESKTOP_MAX_IMAGE_EDGE) && isBytes(value.pixels) && value.pixels.byteLength === value.width * value.height * 4
);
/** In the place of what is no row at all, so that the others arrive and keep their numbers. */
const UNREAD_ROW: AnyDeskRow = Object.freeze({ is: 'unread' });
const deskGive: Parse<DesktopDeskGive> = (input) => {
  if (hasExactKeys(input, ['id', 'name', 'words'])) return isGrantId(input.id) && isGivenName(input.name) && isBytes(input.words) && input.words.byteLength <= DESKTOP_MOST_DESK_WORDS_BYTES ? { id: input.id, name: input.name, words: input.words } : undefined;
  return hasExactKeys(input, ['id', 'name', 'width', 'height', 'pixels']) && isDeskPixels(input) && isGrantId(input.id) && isGivenName(input.name) ? { id: input.id, name: input.name, width: input.width, height: input.height, pixels: input.pixels } : undefined;
};
const deskTaken: Parse<DesktopDeskTaken> = (input) => {
  if (hasExactKeys(input, ['bytes'])) return isNonEmptyBytes(input.bytes) ? { bytes: input.bytes } : undefined;
  return hasExactKeys(input, ['width', 'height', 'pixels']) && isDeskPixels(input) ? { width: input.width, height: input.height, pixels: input.pixels } : undefined;
};

/**
 * Every channel the bridge carries, with its section and its request/response parsers. A channel
 * belongs to a section; `capabilities` belongs to the bridge itself and is always present.
 */
export const DESKTOP_CHANNELS = Object.freeze({
  capabilities: {
    section: null,
    request: empty,
    response: (input: unknown): DesktopCapabilities | undefined => {
      if (!hasExactKeys(input, ['version', 'sections']) || input.version !== DESKTOP_BRIDGE_VERSION) return undefined;
      const sections = input.sections;
      if (!arrayOf(sections, DESKTOP_SECTIONS.length, (entry): entry is DesktopSection => isOneOf(DESKTOP_SECTIONS, entry))) return undefined;
      if (new Set(sections).size !== sections.length) return undefined;
      return { version: DESKTOP_BRIDGE_VERSION, sections: [...sections] };
    },
  },
  'window.focus': { section: 'window', request: empty, response: nothing },
  // The rows of one system menu. Display only: a row can hold an id, words, a key and on or off, nothing that runs.
  'window.menu': { section: 'window', request: menuRequest, response: nothing },
  'window.editing': { section: 'window', request: editing, response: nothing },
  'folders.pick': {
    section: 'folders',
    request: empty,
    response: (input: unknown): DesktopFolderGrant | undefined => (isGrant(input) ? { id: input.id, name: input.name } : undefined),
  },
  'folders.grants': {
    section: 'folders',
    request: empty,
    response: (input: unknown): readonly DesktopFolderGrant[] | undefined => (
      arrayOf(input, DESKTOP_MAX_GRANTS, isGrant) ? input.map(grant => ({ id: grant.id, name: grant.name })) : undefined
    ),
  },
  'folders.entries': {
    section: 'folders',
    // Optional `exclude`: a safe relative path (such as a watched folder's output subfolder) that
    // is neither walked nor counted against `maxFiles`.
    // Optional `report: true`: asks for `{ entries, unreadableFolders, truncated }` instead of a bare array.
    request: (input: unknown): {
      readonly grantId: string;
      readonly maxDepth: number;
      readonly maxFiles: number;
      readonly exclude?: string;
      readonly report?: true;
    } | undefined => {
      if (!hasExactKeys(input, ['grantId', 'maxDepth', 'maxFiles'], ['exclude', 'report'])) return undefined;
      if (!isGrantId(input.grantId) || !isCount(input.maxDepth, DESKTOP_MAX_DEPTH) || !isPositiveCount(input.maxFiles, DESKTOP_MAX_FILES)) {
        return undefined;
      }
      const hasExclude = Object.prototype.hasOwnProperty.call(input, 'exclude');
      const hasReport = Object.prototype.hasOwnProperty.call(input, 'report');
      if (hasExclude && !isSafeRelativePath(input.exclude)) return undefined;
      if (hasReport && input.report !== true) return undefined;
      return {
        grantId: input.grantId,
        maxDepth: input.maxDepth,
        maxFiles: input.maxFiles,
        ...(hasExclude ? { exclude: input.exclude as string } : {}),
        ...(hasReport ? { report: true as const } : {}),
      };
    },
    response: (input: unknown): readonly DesktopFolderEntry[] | DesktopFolderEntriesReport | undefined => {
      if (arrayOf(input, DESKTOP_MAX_FILES, isEntry)) {
        return input.map(entry => ({ path: entry.path, kind: entry.kind, size: entry.size, modified: entry.modified }));
      }
      if (hasExactKeys(input, ['entries', 'unreadableFolders', 'truncated'])
        && arrayOf(input.entries, DESKTOP_MAX_FILES, isEntry)
        && isCount(input.unreadableFolders, Number.MAX_SAFE_INTEGER)
        && typeof input.truncated === 'boolean') {
        return {
          entries: input.entries.map(entry => ({ path: entry.path, kind: entry.kind, size: entry.size, modified: entry.modified })),
          unreadableFolders: input.unreadableFolders,
          truncated: input.truncated,
        };
      }
      return undefined;
    },
  },
  'folders.read': {
    section: 'folders',
    request: (input: unknown): { readonly grantId: string; readonly path: string } | undefined => (
      hasExactKeys(input, ['grantId', 'path']) && isGrantId(input.grantId) && isSafeRelativePath(input.path)
        ? { grantId: input.grantId, path: input.path }
        : undefined
    ),
    response: (input: unknown): Uint8Array | undefined => (isBytes(input) ? input : undefined),
  },
  'folders.write': {
    section: 'folders',
    // Exclusive by default (`exists` when the name is taken). `replace: true` (only the literal `true`)
    // publishes atomically over an existing file, so an export re-run can overwrite its own output.
    // `createParents: true` (only the literal `true`) first makes the path's missing folders inside the
    // grant, so an export can land in a new subfolder; without it the parent folder must already exist.
    request: (input: unknown): {
      readonly grantId: string;
      readonly path: string;
      readonly bytes: Uint8Array;
      readonly replace?: true;
      readonly createParents?: true;
    } | undefined => {
      if (!hasExactKeys(input, ['grantId', 'path', 'bytes'], ['replace', 'createParents'])) return undefined;
      if (!isGrantId(input.grantId) || !isSafeRelativePath(input.path) || !isBytes(input.bytes)) return undefined;
      const hasReplace = Object.prototype.hasOwnProperty.call(input, 'replace');
      const hasCreateParents = Object.prototype.hasOwnProperty.call(input, 'createParents');
      if ((hasReplace && input.replace !== true) || (hasCreateParents && input.createParents !== true)) return undefined;
      return {
        grantId: input.grantId,
        path: input.path,
        bytes: input.bytes,
        ...(hasReplace ? { replace: true as const } : {}),
        ...(hasCreateParents ? { createParents: true as const } : {}),
      };
    },
    response: nothing,
  },
  'folders.reveal': {
    section: 'folders',
    // Without `path`, the granted folder itself is revealed.
    request: (input: unknown): { readonly grantId: string; readonly path?: string } | undefined => {
      if (!hasExactKeys(input, ['grantId'], ['path']) || !isGrantId(input.grantId)) return undefined;
      if (!Object.prototype.hasOwnProperty.call(input, 'path')) return { grantId: input.grantId };
      return isSafeRelativePath(input.path) ? { grantId: input.grantId, path: input.path } : undefined;
    },
    response: nothing,
  },
  'folders.watch': { section: 'folders', request: grantOnly, response: nothing },
  'folders.unwatch': { section: 'folders', request: grantOnly, response: nothing },
  'folders.forget': { section: 'folders', request: grantOnly, response: nothing },
  'engine.status': { section: 'engine', request: empty, response: engineStatus },
  'engine.start': { section: 'engine', request: empty, response: engineStatus },
  'engine.stop': { section: 'engine', request: empty, response: engineStatus },
  'engine.pairing': {
    section: 'engine',
    request: empty,
    response: (input: unknown): { readonly token: string } | undefined => (
      hasExactKeys(input, ['token']) && typeof input.token === 'string'
        && input.token.length <= DESKTOP_MAX_TOKEN_LENGTH && /^[A-Za-z0-9_-]+$/u.test(input.token)
        ? { token: input.token }
        : undefined
    ),
  },
  'awake.hold': {
    section: 'awake',
    request: empty,
    response: (input: unknown): { readonly id: string } | undefined => (
      hasExactKeys(input, ['id']) && isGrantId(input.id) ? { id: input.id } : undefined
    ),
  },
  'awake.release': {
    section: 'awake',
    request: (input: unknown): { readonly id: string } | undefined => (
      hasExactKeys(input, ['id']) && isGrantId(input.id) ? { id: input.id } : undefined
    ),
    response: nothing,
  },
  // Whether any window holds a run open: a project's Method, a batch or an export takes a hold for as long as it works.
  'awake.status': {
    section: 'awake',
    request: empty,
    response: (input: unknown): { readonly held: boolean } | undefined => (
      hasExactKeys(input, ['held']) && typeof input.held === 'boolean' ? { held: input.held } : undefined
    ),
  },
  'image.decodeHeic': {
    section: 'image',
    request: (input: unknown): { readonly bytes: Uint8Array } | undefined => (
      hasExactKeys(input, ['bytes']) && isBytes(input.bytes) && input.bytes.byteLength > 0 ? { bytes: input.bytes } : undefined
    ),
    // An sRGB PNG with the orientation already applied; its IHDR must agree with the stated size.
    response: (input: unknown): { readonly png: Uint8Array; readonly width: number; readonly height: number } | undefined => (
      hasExactKeys(input, ['png', 'width', 'height']) && isBytes(input.png)
        && isPositiveCount(input.width, DESKTOP_MAX_IMAGE_EDGE) && isPositiveCount(input.height, DESKTOP_MAX_IMAGE_EDGE)
        && isPngOfSize(input.png, input.width, input.height)
        ? { png: input.png, width: input.width, height: input.height }
        : undefined
    ),
  },
  'keys.list': {
    section: 'keys',
    request: empty,
    response: (input: unknown): { readonly providers: readonly DesktopKeyProvider[] } | undefined => (
      hasExactKeys(input, ['providers']) && arrayOf(input.providers, DESKTOP_KEY_PROVIDERS.length, isKeyProvider)
        && new Set(input.providers).size === input.providers.length
        ? { providers: [...input.providers] }
        : undefined
    ),
  },
  'keys.get': {
    section: 'keys',
    request: providerOnly,
    response: (input: unknown): { readonly value: string | null } | undefined => (
      hasExactKeys(input, ['value']) && (input.value === null || isProviderKey(input.value)) ? { value: input.value } : undefined
    ),
  },
  'keys.set': {
    section: 'keys',
    request: (input: unknown): { readonly provider: DesktopKeyProvider; readonly value: string } | undefined => (
      hasExactKeys(input, ['provider', 'value']) && isKeyProvider(input.provider) && isProviderKey(input.value)
        ? { provider: input.provider, value: input.value }
        : undefined
    ),
    response: nothing,
  },
  'keys.forget': { section: 'keys', request: providerOnly, response: nothing },
  'notify.show': {
    section: 'notify',
    request: (input: unknown): { readonly title: string; readonly body: string; readonly tag: string } | undefined => (
      hasExactKeys(input, ['title', 'body', 'tag'])
        && isNoticeText(input.title, 1, DESKTOP_MAX_NOTICE_TITLE_LENGTH, false)
        && isNoticeText(input.body, 0, DESKTOP_MAX_NOTICE_BODY_LENGTH, true)
        && isNoticeTag(input.tag)
        ? { title: input.title, body: input.body, tag: input.tag }
        : undefined
    ),
    response: nothing,
  },
  'notify.progress': {
    section: 'notify',
    // `null` clears the badge and the menu-bar item.
    request: (input: unknown): DesktopProgress | null | undefined => {
      if (input === null) return null;
      if (!hasExactKeys(input, ['done', 'total', 'held'])) return undefined;
      const { done, total, held } = input;
      return isCount(total, DESKTOP_MAX_PROGRESS_COUNT) && isCount(done, total) && isCount(held, total)
        ? { done, total, held }
        : undefined;
    },
    response: nothing,
  },
  'models.status': {
    section: 'models',
    request: empty,
    response: (input: unknown): { readonly available: readonly DesktopModel[]; readonly reason?: DesktopErrorCode } | undefined => {
      if (!hasExactKeys(input, ['available'], ['reason'])) return undefined;
      const available = input.available;
      if (!arrayOf(available, DESKTOP_MODELS.length, (entry): entry is DesktopModel => isOneOf(DESKTOP_MODELS, entry))) return undefined;
      if (new Set(available).size !== available.length) return undefined;
      if (!Object.prototype.hasOwnProperty.call(input, 'reason')) return { available: [...available] };
      return isOneOf(DESKTOP_ERROR_CODES, input.reason) ? { available: [...available], reason: input.reason } : undefined;
    },
  },
  'models.segment': {
    section: 'models',
    request: (input: unknown): DesktopSegmentRequest | undefined => {
      if (!hasExactKeys(input, ['model', 'width', 'height', 'rgba'], ['points', 'box', 'text'])) return undefined;
      const { model, width, height, rgba } = input;
      if (!isOneOf(DESKTOP_MODELS, model)) return undefined;
      if (!isPositiveCount(width, DESKTOP_MAX_SEGMENT_EDGE) || !isPositiveCount(height, DESKTOP_MAX_SEGMENT_EDGE)) return undefined;
      if (!isBytes(rgba) || rgba.byteLength !== width * height * 4) return undefined;
      const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);
      const inside = (entry: unknown): entry is DesktopSegmentPoint => isSegmentPoint(entry, width, height);
      if (has('points') && !arrayOf(input.points, DESKTOP_MAX_SEGMENT_POINTS, inside)) return undefined;
      if (has('box') && !isSegmentBox(input.box, width, height)) return undefined;
      if (has('text')) return isSegmentText(input.text) && !has('points') && !has('box') ? { model, width, height, rgba, text: input.text } : undefined;
      const points = input.points as readonly DesktopSegmentPoint[] | undefined, box = input.box as DesktopSegmentBox | undefined;
      return {
        model, width, height, rgba,
        ...(points === undefined ? {} : { points: points.map(point => ({ x: point.x, y: point.y, positive: point.positive })) }),
        ...(box === undefined ? {} : { box: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 } }),
      };
    },
    response: (input: unknown): DesktopSegmentReply | undefined => {
      if (!hasExactKeys(input, ['width', 'height', 'alpha'], ['masks', 'named'])) return undefined;
      const { width, height, alpha } = input;
      if (!isPositiveCount(width, DESKTOP_MAX_SEGMENT_EDGE) || !isPositiveCount(height, DESKTOP_MAX_SEGMENT_EDGE)) return undefined;
      if (!isBytes(alpha) || alpha.byteLength !== width * height) return undefined;
      const fits = (entry: unknown): entry is DesktopSegmentMask => isSegmentMask(entry, width * height);
      const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);
      if (has('named')) {
        if (has('masks') || !arrayOf(input.named, DESKTOP_MAX_NAMED_MASKS, fits) || !withinTransferCap([{ bytes: alpha }, ...input.named.map(entry => ({ bytes: entry.alpha }))])) return undefined;
        return { width, height, alpha, named: input.named.map(entry => ({ alpha: entry.alpha, score: entry.score })) };
      }
      if (!has('masks')) return { width, height, alpha };
      if (!arrayOf(input.masks, DESKTOP_MAX_SEGMENT_MASKS, fits) || input.masks.length === 0) return undefined;
      if (!withinTransferCap([{ bytes: alpha }, ...input.masks.map(entry => ({ bytes: entry.alpha }))])) return undefined;
      return { width, height, alpha, masks: input.masks.map(entry => ({ alpha: entry.alpha, score: entry.score })) };
    },
  },
  'files.dragOut': {
    section: 'files',
    request: (input: unknown): DesktopNamedFile | undefined => (
      hasExactKeys(input, ['name', 'bytes']) && isSafeFileName(input.name) && isBytes(input.bytes) && input.bytes.byteLength > 0
        ? { name: input.name, bytes: input.bytes }
        : undefined
    ),
    response: nothing,
  },
  // Shows, in Finder, a file this app session itself saved to Downloads, named by its file name only.
  // Main reveals only a save path it recorded for a completed download; any other name is `not-found`.
  'files.reveal': {
    section: 'files',
    request: (input: unknown): { readonly name: string } | undefined => (
      hasExactKeys(input, ['name']) && isSafeFileName(input.name) ? { name: input.name } : undefined
    ),
    response: nothing,
  },
  // Whether a download the page has just asked for lies in Downloads with all its bytes, named by its own blob address.
  // Answers once the download has ended. It says nothing of any other file, and never a path.
  'files.arrived': {
    section: 'files',
    request: (input: unknown): { readonly url: string; readonly bytes: number } | undefined => (
      hasExactKeys(input, ['url', 'bytes']) && typeof input.url === 'string' && input.url.startsWith('blob:') && input.url.length <= 300
        && typeof input.bytes === 'number' && Number.isSafeInteger(input.bytes) && input.bytes >= 0
        ? { url: input.url, bytes: input.bytes }
        : undefined
    ),
    response: (input: unknown): { readonly state: 'saved' | 'stopped' | 'missing' | 'incomplete' | 'unknown' } | undefined => (
      hasExactKeys(input, ['state'])
        && (input.state === 'saved' || input.state === 'stopped' || input.state === 'missing' || input.state === 'incomplete' || input.state === 'unknown')
        ? { state: input.state }
        : undefined
    ),
  },
  // Opens again a file the system once opened with the app, by its file name only. It arrives through `files.opened`.
  'files.reopen': {
    section: 'files',
    request: (input: unknown): { readonly name: string } | undefined => (
      hasExactKeys(input, ['name']) && isSafeFileName(input.name) ? { name: input.name } : undefined
    ),
    response: nothing,
  },
  // The names Recents lists now. Main forgets where any other listed file was, and answers which it can open again.
  'files.keepOpened': { section: 'files', request: fileNames, response: fileNames },
  // Shows the system's Share menu for the person's own finished picture; they choose there who gets it.
  'files.share': {
    section: 'files',
    request: (input: unknown): DesktopNamedFile | undefined => (
      hasExactKeys(input, ['name', 'bytes']) && isSafeFileName(input.name) && isNonEmptyBytes(input.bytes)
        ? { name: input.name, bytes: input.bytes }
        : undefined
    ),
    response: nothing,
  },
  'files.takeOpened': {
    section: 'files',
    request: empty,
    response: (input: unknown): { readonly files: readonly DesktopNamedFile[] } | undefined => (
      hasExactKeys(input, ['files']) && arrayOf(input.files, DESKTOP_MAX_OPENED_FILES, isNamedFile) && withinTransferCap(input.files)
        ? { files: input.files.map(file => ({ name: file.name, bytes: file.bytes })) }
        : undefined
    ),
  },
  'memory.limits': {
    section: 'memory',
    request: empty,
    response: (input: unknown): { readonly heapLimitBytes: number; readonly deviceMemoryBytes: number } | undefined => (
      hasExactKeys(input, ['heapLimitBytes', 'deviceMemoryBytes'])
        && isPositiveCount(input.heapLimitBytes, Number.MAX_SAFE_INTEGER) && isPositiveCount(input.deviceMemoryBytes, Number.MAX_SAFE_INTEGER)
        ? { heapLimitBytes: input.heapLimitBytes, deviceMemoryBytes: input.deviceMemoryBytes }
        : undefined
    ),
  },
  'ai.list': {
    section: 'ai',
    request: empty,
    response: (input: unknown): DesktopAiCatalog | undefined => {
      if (!hasExactKeys(input, ['clis', 'local'])) return undefined;
      const { clis, local } = input;
      if (!arrayOf(clis, DESKTOP_AI_CLIS.length, isAiCli) || new Set(clis.map(cli => cli.id)).size !== clis.length) return undefined;
      if (!arrayOf(local, DESKTOP_MAX_AI_LOCAL, isAiLocal) || new Set(local.map(entry => entry.id)).size !== local.length) return undefined;
      return {
        clis: clis.map(cli => ({ id: cli.id, version: cli.version, ...(cli.status === undefined ? {} : { status: cli.status }) })),
        local: local.map(entry => ({ id: entry.id, label: entry.label })),
      };
    },
  },
  'ai.run': {
    section: 'ai',
    request: (input: unknown): DesktopAiRunRequest | undefined => {
      if (!hasExactKeys(input, ['runId', 'id', 'prompt', 'timeoutMs'], ['model', 'images', 'effort', 'system', 'pieces'])) return undefined;
      const { runId, id, prompt, timeoutMs } = input;
      if (!isGrantId(runId) || !isAiId(id) || !isAiPrompt(prompt)) return undefined;
      if (!isCount(timeoutMs, DESKTOP_AI_MAX_TIMEOUT_MS) || timeoutMs < DESKTOP_AI_MIN_TIMEOUT_MS) return undefined;
      const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);
      if (has('model') && !isAiModel(input.model)) return undefined;
      if ((has('effort') || has('system')) && id !== 'claude') return undefined;
      if (has('effort') && !isOneOf(DESKTOP_AI_EFFORTS, input.effort)) return undefined;
      if (has('system') && !(isAiPrompt(input.system) && input.system.length + prompt.length <= DESKTOP_MAX_AI_TOLD_LENGTH)) return undefined;
      if (has('pieces') && input.pieces !== true) return undefined;
      if (has('images') && !(arrayOf(input.images, DESKTOP_MAX_AI_IMAGES, isNonEmptyBytes) && withinTransferCap(input.images.map(bytes => ({ bytes }))))) return undefined;
      return {
        runId, id, prompt, timeoutMs,
        ...(has('model') ? { model: input.model as string } : {}),
        ...(has('effort') ? { effort: input.effort as DesktopAiRunRequest['effort'] } : {}),
        ...(has('system') ? { system: input.system as string } : {}),
        ...(has('pieces') ? { pieces: true as const } : {}),
        ...(has('images') ? { images: [...(input.images as readonly Uint8Array[])] } : {}),
      };
    },
    response: (input: unknown): { readonly text: string } | undefined => (
      hasExactKeys(input, ['text']) && typeof input.text === 'string' && input.text.length <= DESKTOP_MAX_AI_REPLY_LENGTH
        ? { text: input.text }
        : undefined
    ),
  },
  'ai.cancel': {
    section: 'ai',
    request: (input: unknown): { readonly runId: string } | undefined => (
      hasExactKeys(input, ['runId']) && isGrantId(input.runId) ? { runId: input.runId } : undefined
    ),
    response: nothing,
  },
  // How Ask reaches Claude, and its questions by the person's own key (desktop/src/askWayByKey.ts). No channel gives the key back; `choose`, `saveKey` and `forgetKey` answer a person's click only.
  'askWay.state': { section: 'keys', request: empty, response: askWayState },
  'askWay.choose': { section: 'keys', request: (input: unknown): { readonly way: AskWay } | undefined => (hasExactKeys(input, ['way']) && isAskWay(input.way) ? { way: input.way } : undefined), response: askWayState },
  'askWay.saveKey': { section: 'keys', request: (input: unknown): { readonly value: string } | undefined => (hasExactKeys(input, ['value']) && isProviderKey(input.value) ? { value: input.value } : undefined), response: askWayState },
  'askWay.forgetKey': { section: 'keys', request: empty, response: askWayState },
  'askWay.testKey': {
    section: 'keys', request: empty,
    response: (input: unknown): { readonly result: (typeof DESKTOP_KEY_TEST_RESULTS)[number] } | undefined => (hasExactKeys(input, ['result']) && isOneOf(DESKTOP_KEY_TEST_RESULTS, input.result) ? { result: input.result } : undefined),
  },
  'askWay.ask': { section: 'keys', request: askWayRequest, response: askWayAnswer },
  'askWay.cancel': { section: 'keys', request: (input: unknown): { readonly runId: string } | undefined => (hasExactKeys(input, ['runId']) && isGrantId(input.runId) ? { runId: input.runId } : undefined), response: nothing },
  'photos.pick': {
    section: 'photos',
    request: (input: unknown): { readonly max: number } | undefined => (
      hasExactKeys(input, ['max']) && isPositiveCount(input.max, DESKTOP_MAX_PHOTOS) ? { max: input.max } : undefined
    ),
    // `denied`, `cancelled` and `unavailable` arrive as error replies.
    response: photosReply,
  },
  // One reply is capped, so a large pick comes in several: asked for until a reply has no `waiting`.
  'photos.next': { section: 'photos', request: empty, response: photosReply },
  'accounts.list': { section: 'accounts', request: accountListRequest, response: accountList },
  'accounts.refresh': { section: 'accounts', request: accountListRequest, response: accountList },
  // Opens the CLI's own login in Terminal; a person's click only. Errors: `not-found`, `unavailable`.
  'accounts.signIn': {
    section: 'accounts',
    request: (input: unknown): { readonly id: DesktopAccountCliId } | undefined => (
      hasExactKeys(input, ['id']) && isOneOf(DESKTOP_ACCOUNT_CLIS, input.id) ? { id: input.id } : undefined
    ),
    response: nothing,
  },
  // Only the last four characters of a stored key, never the key (`keys.get` stays the one channel that carries a value).
  'keys.describe': {
    section: 'keys',
    request: empty,
    response: (input: unknown): { readonly providers: readonly DesktopKeyHint[] } | undefined => (
      hasExactKeys(input, ['providers']) && arrayOf(input.providers, DESKTOP_KEY_PROVIDERS.length, isKeyHint)
        && new Set(input.providers.map(entry => entry.provider)).size === input.providers.length
        ? { providers: input.providers.map(entry => ({ provider: entry.provider, hint: entry.hint })) }
        : undefined
    ),
  },
  // A $0 check of the stored key; a person's click only.
  'keys.test': {
    section: 'keys',
    request: providerOnly,
    response: (input: unknown): { readonly result: (typeof DESKTOP_KEY_TEST_RESULTS)[number] } | undefined => (
      hasExactKeys(input, ['result']) && isOneOf(DESKTOP_KEY_TEST_RESULTS, input.result) ? { result: input.result } : undefined
    ),
  },
  'engine.setup': { section: 'engine', request: empty, response: engineSetup },
  'engine.configure': {
    section: 'engine',
    request: (input: unknown): DesktopEngineConfigure | undefined => {
      if (!hasExactKeys(input, [], ['planner', 'pictures', 'keyUse'])) return undefined;
      const hasPlanner = hasKey(input, 'planner'), hasPictures = hasKey(input, 'pictures'), hasKeyUse = hasKey(input, 'keyUse');
      if (!hasPlanner && !hasPictures && !hasKeyUse) return undefined;
      if (hasPlanner && !isEnginePlanner(input.planner)) return undefined;
      if (hasPictures && !isEnginePictures(input.pictures)) return undefined;
      const keyUse = input.keyUse;
      if (hasKeyUse && !(hasExactKeys(keyUse, ['provider', 'allowed']) && isKeyProvider(keyUse.provider) && typeof keyUse.allowed === 'boolean')) return undefined;
      return {
        ...(hasPlanner ? { planner: input.planner as DesktopEnginePlanner } : {}),
        ...(hasPictures ? { pictures: input.pictures as DesktopEnginePictures } : {}),
        ...(hasKeyUse ? { keyUse: { provider: (keyUse as Rec).provider as DesktopKeyProvider, allowed: (keyUse as Rec).allowed as boolean } } : {}),
      };
    },
    response: engineSetup,
  },
  'engine.startSandbox': { section: 'engine', request: empty, response: engineSetup },
  'login.get': { section: 'login', request: empty, response: loginState },
  'login.set': { section: 'login', request: loginState, response: loginState },
  // A closed process for a program on one file at a time (docs/adr/2215-a-program-that-ask-wrote-may-run-in-a-closed-box-in-the-mac.md). `choose` answers a person's click on the
  // setting only (docs/adr/2213-the-new-ask-has-a-setting-in-the-mac-app.md). Frames are opaque here: `programBox.ts` checks everything a program gives back.
  'programBox.status': {
    section: 'programBox',
    request: empty,
    response: newAskState,
  },
  'programBox.choose': {
    section: 'programBox',
    request: (input: unknown): { readonly on: boolean } | undefined => (
      hasExactKeys(input, ['on']) && typeof input.on === 'boolean' ? { on: input.on } : undefined
    ),
    response: newAskState,
  },
  'programBox.known': { section: 'programBox', request: empty, response: newAskState },
  'programBox.start': { section: 'programBox', request: boxFrame, response: boxAnswer },
  'programBox.step': { section: 'programBox', request: boxFrame, response: boxAnswer },
  'programBox.end': { section: 'programBox', request: boxEnd, response: nothing },
  // A job of the Python desk. What is handed in and taken out lies in the job's own folder; no path of the Mac crosses. `start`, `goOn` and `answer` answer a person's click only.
  'desk.status': { section: 'desk', request: empty, response: deskStatus },
  'desk.start': { section: 'desk', request: (input: unknown): { readonly job: DeskJob } | undefined => (hasExactKeys(input, ['job']) && isDeskJob(input.job) ? { job: input.job } : undefined), response: nothing },
  // A job that broke off. Nothing else starts one again.
  'desk.goOn': { section: 'desk', request: jobOnly, response: nothing },
  'desk.stop': { section: 'desk', request: jobOnly, response: nothing },
  // The person kept what came of it or threw it away, or it was never started: nothing of it stays. Until then what came of a job lies there, however often it is read.
  'desk.letGo': { section: 'desk', request: jobOnly, response: nothing },
  'desk.answer': {
    section: 'desk',
    request: (input: unknown): { readonly id: string; readonly question: number; readonly answer: string } | undefined => (
      hasExactKeys(input, ['id', 'question', 'answer']) && isGrantId(input.id) && isCount(input.question, Number.MAX_SAFE_INTEGER) && deskText(input.answer, DESKTOP_MOST_DESK_ANSWER_LENGTH)
        ? { id: input.id, question: input.question, answer: input.answer } : undefined
    ),
    response: nothing,
  },
  'desk.rows': {
    section: 'desk',
    // `from` counts rows from 0. With `waitMs` the answer comes as soon as there is a row from there on or the job is over, and else, empty, after that time.
    request: (input: unknown): { readonly id: string; readonly from: number; readonly waitMs?: number } | undefined => (
      hasExactKeys(input, ['id', 'from'], ['waitMs']) && isGrantId(input.id) && isCount(input.from, Number.MAX_SAFE_INTEGER) && (!Object.hasOwn(input, 'waitMs') || isPositiveCount(input.waitMs, DESKTOP_MOST_DESK_WAIT_MS))
        ? { id: input.id, from: input.from, ...(isPositiveCount(input.waitMs, DESKTOP_MOST_DESK_WAIT_MS) ? { waitMs: input.waitMs } : {}) } : undefined
    ),
    response: (input: unknown): DesktopDeskRows | undefined => (
      hasExactKeys(input, ['rows', 'next', 'isOver']) && arrayOf(input.rows, DESKTOP_MOST_DESK_ROWS, (_row): _row is unknown => true) && isCount(input.next, Number.MAX_SAFE_INTEGER) && typeof input.isOver === 'boolean'
        ? { rows: input.rows.map(row => (isAnyDeskRow(row) ? row : UNREAD_ROW)), next: input.next, isOver: input.isOver } : undefined
    ),
  },
  'desk.give': { section: 'desk', request: deskGive, response: nothing },
  // Only a `file` that one of the job's rows named.
  'desk.take': {
    section: 'desk',
    request: (input: unknown): { readonly id: string; readonly file: string } | undefined => (hasExactKeys(input, ['id', 'file']) && isGrantId(input.id) && isDeskFileName(input.file) ? { id: input.id, file: input.file } : undefined),
    response: deskTaken,
  },
} as const);

export type DesktopChannelTable = typeof DESKTOP_CHANNELS;
export type DesktopChannel = keyof DesktopChannelTable;
export type DesktopRequest<C extends DesktopChannel> = Exclude<ReturnType<DesktopChannelTable[C]['request']>, undefined>;
export type DesktopResponse<C extends DesktopChannel> = Exclude<ReturnType<DesktopChannelTable[C]['response']>, undefined>;

export function isDesktopChannel(value: unknown): value is DesktopChannel {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DESKTOP_CHANNELS, value);
}

/** Main's gate: a renderer payload becomes a typed request, or `bad-request`. */
export function parseRequest<C extends DesktopChannel>(channel: C, input: unknown): DesktopReply<DesktopRequest<C>> {
  if (!isDesktopChannel(channel)) return { ok: false, code: 'bad-request' };
  try {
    const parsed = (DESKTOP_CHANNELS[channel].request as Parse<DesktopRequest<C>>)(input);
    return parsed === undefined ? { ok: false, code: 'bad-request' } : { ok: true, value: parsed };
  } catch {
    return { ok: false, code: 'bad-request' };
  }
}

/** The renderer's gate: a bridge reply becomes a typed reply, a known error, or `bad-reply`. */
export function parseResponse<C extends DesktopChannel>(channel: C, input: unknown): DesktopReply<DesktopResponse<C>> {
  if (!isDesktopChannel(channel)) return { ok: false, code: 'bad-reply' };
  try {
    if (hasExactKeys(input, ['ok', 'code', 'until']) && input.ok === false && input.code === 'plan-used-up' && Number.isSafeInteger(input.until)) return { ok: false, code: input.code, until: input.until as number };
    if (hasExactKeys(input, ['ok', 'code']) && input.ok === false) {
      return isOneOf(DESKTOP_ERROR_CODES, input.code) ? { ok: false, code: input.code } : { ok: false, code: 'bad-reply' };
    }
    if (!hasExactKeys(input, ['ok', 'value']) || input.ok !== true) return { ok: false, code: 'bad-reply' };
    const parsed = (DESKTOP_CHANNELS[channel].response as Parse<DesktopResponse<C>>)(input.value);
    return parsed === undefined ? { ok: false, code: 'bad-reply' } : { ok: true, value: parsed };
  } catch {
    return { ok: false, code: 'bad-reply' };
  }
}

// --- Events ----------------------------------------------------------------------------------

export interface DesktopEventTable {
  /** A person chose a row of the system menu. The page runs it only if its own command list has that id, switched on. */
  readonly 'window.menuCommand': { readonly id: string };
  readonly 'folders.changed': { readonly grantId: string; readonly paths: readonly string[] };
  readonly 'engine.changed': DesktopEngineStatus;
  readonly 'notify.clicked': { readonly tag: string };
  readonly 'files.opened': { readonly count: number };
  readonly 'accounts.changed': DesktopAccountList;
  /** A piece of an answer, as it arrives; only for an `ai.run` that asked for `pieces`. The whole answer still comes at the end, and only that one counts. */
  readonly 'ai.wrote': { readonly runId: string; readonly text: string };
  /** The same for `askWay.ask`. */
  readonly 'askWay.wrote': { readonly runId: string; readonly text: string };
}
export type DesktopEvent = keyof DesktopEventTable;

export const DESKTOP_EVENTS = Object.freeze({
  'window.menuCommand': {
    section: 'window',
    parse: (input: unknown): DesktopEventTable['window.menuCommand'] | undefined => (
      hasExactKeys(input, ['id']) && typeof input.id === 'string' && input.id.length <= 128 && MENU_COMMAND_ID.test(input.id) ? { id: input.id } : undefined
    ),
  },
  'folders.changed': {
    section: 'folders',
    parse: (input: unknown): DesktopEventTable['folders.changed'] | undefined => (
      hasExactKeys(input, ['grantId', 'paths']) && isGrantId(input.grantId)
        && arrayOf(input.paths, DESKTOP_MAX_CHANGED_PATHS, isSafeRelativePath)
        ? { grantId: input.grantId, paths: [...input.paths] }
        : undefined
    ),
  },
  'engine.changed': { section: 'engine', parse: engineStatus },
  'notify.clicked': {
    section: 'notify',
    parse: (input: unknown): DesktopEventTable['notify.clicked'] | undefined => (
      hasExactKeys(input, ['tag']) && isNoticeTag(input.tag) ? { tag: input.tag } : undefined
    ),
  },
  'accounts.changed': { section: 'accounts', parse: accountList },
  'ai.wrote': {
    section: 'ai',
    parse: (input: unknown): DesktopEventTable['ai.wrote'] | undefined => (
      hasExactKeys(input, ['runId', 'text']) && isGrantId(input.runId) && typeof input.text === 'string' && input.text.length > 0 && input.text.length <= DESKTOP_MAX_AI_REPLY_LENGTH
        ? { runId: input.runId, text: input.text }
        : undefined
    ),
  },
  'askWay.wrote': {
    section: 'keys',
    parse: (input: unknown): DesktopEventTable['askWay.wrote'] | undefined => (
      hasExactKeys(input, ['runId', 'text']) && isGrantId(input.runId) && typeof input.text === 'string' && input.text.length > 0 && input.text.length <= DESKTOP_MAX_AI_REPLY_LENGTH
        ? { runId: input.runId, text: input.text }
        : undefined
    ),
  },
  'files.opened': {
    section: 'files',
    parse: (input: unknown): DesktopEventTable['files.opened'] | undefined => (
      hasExactKeys(input, ['count']) && isPositiveCount(input.count, DESKTOP_MAX_OPENED_FILES) ? { count: input.count } : undefined
    ),
  },
} as const satisfies { readonly [E in DesktopEvent]: { readonly section: DesktopSection; readonly parse: Parse<DesktopEventTable[E]> } });

/** An event payload becomes a typed payload, or `undefined` (dropped). */
export function parseEvent<E extends DesktopEvent>(event: E, input: unknown): DesktopEventTable[E] | undefined {
  if (!Object.prototype.hasOwnProperty.call(DESKTOP_EVENTS, event)) return undefined;
  try {
    return (DESKTOP_EVENTS[event].parse as Parse<DesktopEventTable[E]>)(input);
  } catch {
    return undefined;
  }
}
