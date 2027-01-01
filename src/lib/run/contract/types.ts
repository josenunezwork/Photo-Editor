/**
 * `run-v1`: what happened in one run, photo by photo. The page for callers is docs/run-contract.md.
 *
 * This folder imports nothing outside itself, so the app, the command line and another project can all use it. Within v1
 * fields are only added, and always as optional ones: renaming, removing or re-meaning a field here breaks callers that
 * cannot be updated with us, and needs `run-v2` in a folder of its own.
 */

export const RUN_CONTRACT = 'run-v1';
/** The files live in `<out>/run-v1/`, not in `<out>`: `method run` already keeps a different `run.json` there. */
export const RUN_FOLDER = 'run-v1';
export const RUN_FILE = 'run.json';
export const PHOTOS_FILE = 'photos.ndjson';

/**
 * The computer's answer for one photo. Closed for all of v1. None of them is a person's decision: `pass` is not Keep.
 * - `pass`: use it. - `look`: made, but a person should see it first. - `held`: judged unfit; do not use it.
 * - `failed`: the tool could not judge this photo.
 */
export const RUN_VERDICTS = ['pass', 'look', 'held', 'failed'] as const;
export type RunVerdict = typeof RUN_VERDICTS[number];

/** 0 all pass; 2 finished, some need a person; 1 did not finish; 64 bad arguments, nothing was started. */
export const RUN_EXIT = { allPass: 0, needsYou: 2, didNotFinish: 1, badArguments: 64 } as const;
export type RunExitCode = typeof RUN_EXIT[keyof typeof RUN_EXIT];

export interface RunCost {
  /** Millionths of a US dollar, charged for certain. */
  readonly usdMicros: number;
  readonly requests: number;
  /** Money that may have been charged: sent, with no clear answer. Not part of `usdMicros`. */
  readonly unsureUsdMicros?: number;
}

export interface RunSize { readonly width: number; readonly height: number }

/** In the pixels of the upright original: the photo as it is shown, after the turn its file asks for. */
export interface RunBox extends RunSize { readonly x: number; readonly y: number }

export interface RunOutput {
  /** Relative to the output folder (the parent of `run-v1/`), with `/`. */
  readonly path: string;
  readonly sha256: string;
  readonly width?: number;
  readonly height?: number;
  /** What the file is when a photo has several, such as a size or profile name. */
  readonly role?: string;
  /**
   * How the original sits in this picture: its point (px, py) is at (px * scale + x, py * scale + y). On the output and not
   * on the photo, because two sizes of one photo are placed differently. Left out when no such move describes the picture.
   */
  readonly placed?: { readonly scale: number; readonly x: number; readonly y: number };
}

export interface RunNote { readonly code: string; readonly reason: string }

/** What was found for one code of the line: where on the photo, and the number that was too much or too little. */
export interface RunPlace {
  /** The line's own `code`, or the one of a note. */
  readonly code: string;
  readonly box?: RunBox;
  /** What was measured, in the tool's own unit; `photo-too-small` and `enlarged` count times larger, `stands-smaller` shares of the frame. */
  readonly value?: number;
  /** What `value` was held against. */
  readonly limit?: number;
}

/** Something the tool moved, joined or took away on purpose, so that no check calls it damage. */
export interface RunCleared {
  /** Where it was in the original. */
  readonly box: RunBox;
  /** `logo`, `words` or `piece`. A reader must allow words it does not know, here and in `how`. */
  readonly what: string;
  /** `erased`, `left-out`, `moved` (put back somewhere else) or `kept-together` (counted with the product). */
  readonly how: string;
}

export interface RunQuestion {
  /** The run answer that settles it for every photo (a name in `RunRecord.answers`), or `engine` for a question of the image engine. */
  readonly about: string;
  /** The question in words, when it is one of the engine's own. */
  readonly text?: string;
}

export interface RunStep {
  readonly step: string;
  readonly verdict: RunVerdict;
  readonly code: string | null;
  readonly reason: string | null;
  readonly ms?: number;
  /** `none`, `files`, `sends` (something left this computer) or `spends`. A reader must allow words it does not know. */
  readonly effect?: string;
  readonly cost?: RunCost;
}

/** One line of `photos.ndjson`. The last line for a key is the truth for that photo. */
export interface RunPhoto {
  /** Names the photo inside the run and again in the next one; opaque to callers. A folder tool uses the relative path. */
  readonly key: string;
  readonly source: {
    /** Relative to the input folder. In the app, the photo's name. */
    readonly path: string;
    /** Of the original file's bytes; null when they could not be read. */
    readonly sha256: string | null;
  };
  /** Digest of everything but the photo that decides its result: options, recipe, tool code. May differ per photo. */
  readonly settings: string;
  /** Of the upright original. */
  readonly size?: RunSize;
  /**
   * Set when the photo was made from another run's result instead of from the original's bytes: that run, and the digest of
   * the file it took. `source` stays the original, so the photo can still be found by it.
   */
  readonly from?: { readonly runId: string; readonly sha256: string };
  readonly verdict: RunVerdict;
  /** From RUN_REASONS; null exactly when the verdict is `pass`. */
  readonly code: string | null;
  /** One plain sentence for a person. The wording may change at any time; the code may not. */
  readonly reason: string | null;
  /** Files made for this photo. A `held` photo's files are for inspection only; a `failed` one has none. */
  readonly outputs: readonly RunOutput[];
  /** Earlier files made for this photo that a newer result took the place of. They are kept, and are not the answer. */
  readonly replaced?: readonly RunOutput[];
  /** Working time, or null when it was not measured. */
  readonly ms: number | null;
  /** Everything else worth knowing, most important first. Never changes the verdict; a `pass` may carry notes. */
  readonly notes?: readonly RunNote[];
  /** Places and numbers for `code` and `notes`, the deciding ones first. A photo kept from an earlier run may lack them. */
  readonly at?: readonly RunPlace[];
  readonly cleared?: readonly RunCleared[];
  /** What a person has to answer before this photo can go on. */
  readonly question?: RunQuestion;
  /** The tool's own words, for support. Not stable. */
  readonly detail?: string;
  /** In the order they ran, when the tool knows them. A photo sent on to the engine is one more step here. */
  readonly steps?: readonly RunStep[];
  readonly timings?: Readonly<Record<string, number>>;
  /** All attempts on this photo together, so that replacing its line never loses a charge. */
  readonly cost?: RunCost;
}

export type RunTotals = Readonly<Record<RunVerdict, number>>;

export interface RunRecord {
  readonly contract: typeof RUN_CONTRACT;
  readonly runId: string;
  /** The command, such as `catalogue:fix`. */
  readonly tool: string;
  readonly toolVersion: string;
  /** `make` writes a file for every `pass`; `check` only judges. */
  readonly kind: string;
  /** `running`, `finished` or `stopped`. Only `finished` means finished, whatever other word a later tool writes. */
  readonly state: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly settings: { readonly sha256: string };
  /** `sha256` is over `runInputText`; `photos` is how many the run set out to do. */
  readonly inputs: { readonly sha256: string; readonly photos: number };
  /** Counts of the lines in `photos.ndjson`, one per photo. Final only when the state is `finished`. */
  readonly totals: RunTotals;
  readonly cost?: RunCost;
  readonly exit: { readonly code: number; readonly meaning: string } | null;
  /** Why it stopped. */
  readonly problem?: string;
  /** The tool's own reports, relative to the output folder. Their format is outside this contract. */
  readonly details?: readonly string[];
  /**
   * What is in the input folder and was no photo of this run, relative to that folder, with one word for why. It is not in
   * `totals` and never changes the exit code: a photo that could not be read is a `failed` line instead.
   */
  readonly leftOut?: readonly { readonly path: string; readonly why: string }[];
  /** What a person answered once for the whole run, by the name of the question. */
  readonly answers?: Readonly<Record<string, string>>;
}

/**
 * Names kept for later parts of v1, with their meaning in docs/run-contract.md. A writer may not use them for anything
 * else yet. `decision` stays refused in tools for good: it is a person's act, and a tool that could write it could Keep.
 */
export const RESERVED_PHOTO_FIELDS = ['decision', 'approval', 'attempts', 'product', 'shot'] as const;
export const RESERVED_RUN_FIELDS = ['project', 'plan', 'limits', 'startedBy', 'continues'] as const;
