import type { PromptBox } from '@/lib/segmentation/sam2BoxPrompt';
import type { ThingPrint } from '@/lib/segmentation/sameThing';

// Messages between the page and the prompt-segmentation worker. Types only: nothing here is emitted into a chunk.

/** One point the person marked, in the pixel space of the requested output (which covers the whole encoded photo). */
export interface PromptPoint { readonly x: number; readonly y: number }

/** `click` decodes the one point for the whole thing it lies on, `part` only for what lies right there, `surface` also admits full walls/tables covering >65% of the frame, and `stroke` merges sampled stroke points. */
export type PromptMode = 'click' | 'part' | 'surface' | 'stroke';

export interface PromptFrame { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

export interface PromptDownloadProgress { readonly loaded: number; readonly total: number }

export interface PromptMask {
  readonly width: number;
  readonly height: number;
  /** 0 or 255 per pixel. */
  readonly alpha: Uint8Array;
  /** Decoder runs behind this mask (one per sampled point). */
  readonly decodes: number;
  readonly decodeMs: number;
}

/** A mark's outline read again up close: soft 0..255 coverage at the size of the photo copy it was read from. */
export interface PromptRefinedMask {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
  /** Tiles read along the edge, and how many agreed with the mark. */
  readonly tiles: number;
  readonly accepted: number;
  readonly refineMs: number;
}

/** One of the things the photo shows, found without anybody pointing (photoThingsLook.ts). Places are shares of the photo, 0 to 1. */
export interface PromptThing {
  /** Deep inside the thing. */
  readonly x: number;
  readonly y: number;
  readonly box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
  /** A person or a pet, as far as the bundled people model can tell. */
  readonly person: boolean;
  /** 0 or 255 per pixel, at the encoded photo's size. */
  readonly alpha: Uint8Array;
  /** What it was put together from, outlined like `alpha`: the shade and the foot of a lamp. */
  readonly parts?: readonly Uint8Array[];
  /** The thing cut out on nothing, square, straight alpha. */
  readonly picture: { readonly size: number; readonly rgba: Uint8ClampedArray };
}

/** One reading of what lies in a box: 0 or 255 per pixel of the picture that was sent, and the finder's own score. */
export interface PromptBoxOutline { readonly alpha: Uint8Array; readonly score: number }

/** Where a photo shows what looks the same as a marked thing (sameThingLook.ts); the outline is one bit per cell of `THING_PLANE`. */
export interface SameThingFound {
  readonly bits: Uint32Array;
  /** Nobody has to look: it is the same beyond doubt, and nothing else in the photo comes near. */
  readonly isSure: boolean;
}

/** The photo's things, the likeliest first, and the encoded photo's size. */
export interface PromptThings { readonly width: number; readonly height: number; readonly things: readonly PromptThing[] }

/**
 * Why the on-device selector gave no answer. None is an error the caller shows; each means "use the classical pick".
 * - `cpu-only`: no WebGPU, or the model would not run fully on it (the CPU path takes ~15 s per photo, measured).
 * - `offline`: the model files are not on this device and the network is unreachable.
 * - `not-allowed`: the model files are not on this device and the person has not said yes to the download.
 * - `download-failed`: the server refused, or the bytes failed their pinned length or SHA-256.
 * - `not-encoded`: the photo is not the one resident in the worker (evicted or never encoded); encode it, then retry.
 * - `no-object`: the model ran but no candidate was an object at the marked point (a background click).
 * - `cancelled`: the caller aborted.
 * - `invalid-output`: the GPU answered with non-finite values; the selector stays off for this session.
 * - `failed`: anything else, including a crashed worker.
 */
export type PromptUnavailableReason = 'cpu-only' | 'offline' | 'not-allowed' | 'download-failed' | 'not-encoded' | 'no-object' | 'cancelled' | 'invalid-output' | 'failed';

export type PromptOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: PromptUnavailableReason };

/** `download`: the person's yes is on record. Without it a request that finds no model here ends `not-allowed`. */
export type PromptSegmentationRequest =
  | { readonly kind: 'check-cached'; readonly id: number }
  | { readonly kind: 'prepare'; readonly id: number; readonly wasmUrl: string; readonly download?: true }
  | { readonly kind: 'encode'; readonly id: number; readonly wasmUrl: string; readonly sampleKey: string; readonly frame: PromptFrame; readonly download?: true }
  /**
   * `source` says the page can answer a `source-request` for this decode: the photo above the encoded frame's size,
   * read only when a zoom window is about to be encoded (sam2ZoomSelection.ts).
   */
  | { readonly kind: 'decode'; readonly id: number; readonly sampleKey: string; readonly points: readonly PromptPoint[]; readonly mode: PromptMode; readonly output: { readonly width: number; readonly height: number }; readonly source?: boolean }
  /** Reads the outline of `mask` (0/255, the whole encoded photo at its own size) again up close; `points` are in its pixels. */
  | { readonly kind: 'refine'; readonly id: number; readonly sampleKey: string; readonly mask: { readonly width: number; readonly height: number; readonly alpha: Uint8Array }; readonly points: readonly PromptPoint[]; readonly source?: boolean }
  /** Looks for the things the encoded photo shows, `words` being where words stand on it. A cancelled look goes on where it stopped when asked again. */
  | { readonly kind: 'things'; readonly id: number; readonly wasmUrl: string; readonly sampleKey: string; readonly words: readonly PromptThing['box'][] }
  /** Whether the outline (one bit per cell of `THING_PLANE`) is mostly a person: such a mark is not looked for in other photos. */
  | { readonly kind: 'somebody'; readonly id: number; readonly wasmUrl: string; readonly frame: PromptFrame; readonly outline: Uint32Array }
  /** What to remember of the outlined thing, to look for it in other photos. The resident photo stays. */
  | { readonly kind: 'print'; readonly id: number; readonly wasmUrl: string; readonly frame: PromptFrame; readonly outline: Uint32Array }
  /** Looks for the remembered thing in another photo; with `at` (shares of the photo) somebody pointed it out. */
  | { readonly kind: 'same-thing'; readonly id: number; readonly wasmUrl: string; readonly frame: PromptFrame; readonly print: ThingPrint; readonly at?: PromptPoint }
  /** The three readings of what lies in a box of a picture, the likeliest first. The resident photo stays; nothing is downloaded. */
  | { readonly kind: 'in-box'; readonly id: number; readonly wasmUrl: string; readonly frame: PromptFrame; readonly box: PromptBox }
  /** What may stand behind a hole, for a fill to start from (behindHole.ts). `view` is `VIEW_SIZE` square and clear in the hole; `download` is the yes to that model. */
  | { readonly kind: 'behind-hole'; readonly id: number; readonly wasmUrl: string; readonly view: Uint8Array; readonly download?: true }
  /** Downloads (with `download`) and compiles the fill model on WebGPU without reading a photo. */
  | { readonly kind: 'prepare-fill'; readonly id: number; readonly wasmUrl: string; readonly download?: true }
  /** The answer to a `source-request` of decode or refine `id`: the photo at most `maxEdge` on its long edge, or null. */
  | { readonly kind: 'source'; readonly id: number; readonly frame: PromptFrame | null }
  /** Aborts request `id` only; the worker, its compiled models and the resident photo stay. */
  | { readonly kind: 'cancel'; readonly id: number }
  /** Drops the resident photo's embeddings; the compiled models stay until the idle timeout. */
  | { readonly kind: 'release'; readonly id: number };

export type PromptSegmentationReply =
  | { readonly id: number; readonly kind: 'progress'; readonly progress: PromptDownloadProgress }
  /** Decode `id` asks the page for the photo at most `maxEdge` on its long edge (at most once per resident photo). */
  | { readonly id: number; readonly kind: 'source-request'; readonly maxEdge: number }
  | { readonly id: number; readonly kind: 'cached'; readonly cached: boolean }
  | { readonly id: number; readonly kind: 'ready' }
  | { readonly id: number; readonly kind: 'encoded'; readonly sampleKey: string; readonly encodeMs: number; readonly reused: boolean }
  | { readonly id: number; readonly kind: 'mask'; readonly mask: PromptMask }
  | { readonly id: number; readonly kind: 'refined'; readonly mask: PromptRefinedMask }
  | { readonly id: number; readonly kind: 'things'; readonly found: PromptThings }
  | { readonly id: number; readonly kind: 'somebody'; readonly isSomebody: boolean }
  | { readonly id: number; readonly kind: 'print'; readonly print: ThingPrint | null }
  | { readonly id: number; readonly kind: 'same-thing'; readonly found: SameThingFound | null }
  | { readonly id: number; readonly kind: 'in-box'; readonly outlines: readonly PromptBoxOutline[] }
  /** Null where somebody who stays in the photo stands at the hole. */
  | { readonly id: number; readonly kind: 'behind-hole'; readonly picture: Uint8ClampedArray<ArrayBuffer> | null }
  | { readonly id: number; readonly kind: 'unavailable'; readonly reason: PromptUnavailableReason; readonly detail?: string };
