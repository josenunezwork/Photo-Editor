/**
 * The driver contract: a small, test-only page surface that lets an agent drive the
 * real UI (with real mouse and keyboard), know when the app is settled, seed a known
 * state and take clean frames. It is not an editing API — that is the
 * automation command bridge — and no method on it applies an edit.
 *
 * Present on `window` only in a development server or a build made with
 * `VITE_GIMPSHOP_DRIVER=true`, and never when hosted access is enabled. A default
 * production build contains no driver code at all (see `installDriver.ts`).
 *
 * This file holds the whole contract so every part type-checks against it. Core
 * (`installDriver.ts`) provides the keys in {@link DRIVER_CORE_KEYS}; every other
 * key comes from a part module under `./parts/` (see `parts/README.md`).
 */

import type { Guide } from '@/model/Guide';
import type { Layer } from '@/model/Layer';
import type { SelectionBounds } from '@/model/Selection';

/** The `window` property the driver is installed on. A property name, so no minifier renames it. */
export const DRIVER_GLOBAL = '__gimpshopDriver';

/** The contract version. Bumped only for a breaking change to {@link GimpshopDriver}. */
export const DRIVER_VERSION = 1;

/** Written on the document root, last, once the driver object is on `window`. */
export const DRIVER_READY_ATTRIBUTE = 'data-gimpshop-driver';

/** The keys core provides. A part that returns one of them is refused. */
export const DRIVER_CORE_KEYS = ['version', 'build', 'ready', 'errors'] as const;
export type DriverCoreKey = (typeof DRIVER_CORE_KEYS)[number];

export interface DriverBuild {
  /** `dev` on a development server; `driver-build` in a build made with `VITE_GIMPSHOP_DRIVER=true`. */
  readonly mode: 'dev' | 'driver-build';
  /** True in a `VITE_AGENTIC_BUILD=true` artifact. */
  readonly agentic: boolean;
  /** The build's commit, when it was stamped with one. */
  readonly sha: string | null;
}

export interface ReadyReport {
  /** The React root has children. */
  readonly root: boolean;
  /** `document.fonts.ready` resolved (true where the Font Loading API is absent). */
  readonly fonts: boolean;
  /** The automation root marker reads `ready`. */
  readonly automation: boolean;
  /** Milliseconds from the call to the report. */
  readonly elapsedMs: number;
}

export interface DriverError {
  readonly kind: 'error' | 'unhandledrejection';
  readonly message: string;
  /** The first lines of the stack, when there was one. */
  readonly stack: string | null;
  /** `Date.now()` when it was seen. */
  readonly at: number;
}

/** A model the app may use locally. Named by the idle part; core keeps it open. */
export type ModelId = string;
/** `unknown`: the app keeps no page-side state that says this without a cache read or a load, so the driver does not guess. */
export type ModelState = 'absent' | 'downloading' | 'ready' | 'failed' | 'unknown';

export interface PendingSnapshot {
  readonly jobs: number;
  readonly photoPrep: number;
  readonly thumbnails: number;
  readonly lazySurfaces: number;
  readonly draws: { readonly count: number; readonly lastAt: number | null };
  readonly toasts: number;
  readonly models: Readonly<Record<ModelId, ModelState>>;
}

export interface IdleReport {
  readonly elapsedMs: number;
  readonly snapshot: PendingSnapshot;
}

export type ColorLabelId = 'none' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'gray';

/** Image bytes the caller supplies. The driver never fetches or reads files itself. */
export interface DriverFile {
  readonly name: string;
  readonly type: 'image/png' | 'image/jpeg' | 'image/webp';
  /** Raw bytes, or the same bytes as base64 (no `data:` prefix). */
  readonly bytes: Uint8Array | string;
}

export type DriverScreen = 'hub' | 'projects' | 'project' | 'editor';

export interface DriverGotoOptions {
  readonly projectId?: string;
  readonly documentId?: string;
  readonly workspace?: 'simple' | 'pro';
  readonly ask?: 'open' | 'closed';
}

/** A stable on-screen anchor name from the anchors catalogue. Named by the anchors part. */
export type DriverAnchorId = string;

export interface DriverSeed {
  /** The built-in "Sample project", through the same path as Start's tile. */
  sampleProject(): Promise<{ projectId: string }>;
  project(p: { name: string; files: readonly DriverFile[] | 'sample'; colorLabel?: ColorLabelId }): Promise<{ projectId: string }>;
  openImage(f: DriverFile, o?: { as?: 'document' | 'layer' }): Promise<{ documentId: string }>;
}

/** The open document as plain data. Layers stand bottom to top, as in the document. */
export interface DriverDocument {
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
  readonly activeTool: string;
  readonly activeLayerId: string | null;
  readonly guides: readonly Guide[];
  readonly layers: readonly Layer[];
  /** `fields`: how much is selected in each of 16 by 16 fields, row by row from the top left. */
  readonly selection: { readonly bounds: SelectionBounds | null; readonly feather: number; readonly fields: readonly number[] } | null;
  /** The labels in History, oldest first. */
  readonly undo: readonly string[];
  readonly redo: readonly string[];
}

/** 8-bit sRGB with alpha, as base64. */
export interface DriverPhotoPixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: string;
}

export interface GimpshopDriver {
  readonly version: typeof DRIVER_VERSION;
  readonly build: DriverBuild;
  /** Root mounted, fonts loaded, automation root ready. Rejects on timeout (default 15 s). */
  ready(o?: { timeoutMs?: number }): Promise<ReadyReport>;
  /** Window `error` and `unhandledrejection` events since install, oldest first, at most 200. */
  errors(): readonly DriverError[];

  pending(): PendingSnapshot;
  /** Resolves when nothing is pending and no workspace draw for `quietMs`; on timeout rejects with the snapshot. */
  idle(o?: { quietMs?: number; timeoutMs?: number; models?: readonly ModelId[] }): Promise<IdleReport>;
  /** Read-only; never starts a download. */
  models(): Readonly<Record<ModelId, ModelState>>;

  readonly seed: DriverSeed;
  goto(screen: DriverScreen, o?: DriverGotoOptions): Promise<void>;
  /** On-screen rect of the open document from the view transform, in CSS pixels. */
  photoRect(): DOMRect | null;
  /** Client point for a fraction of the photo. */
  photoPoint(fx: number, fy: number): { x: number; y: number } | null;
  /** The open document, or null. Read-only. */
  openDocument(): DriverDocument | null;
  /** The photo as it looks now, at most `maxEdge` pixels long, or null when it cannot be read. */
  photoPixels(maxEdge: number): DriverPhotoPixels | null;
  /** CSS-only freeze of transitions, animations and the caret for stills; returns the undo. */
  still(o?: { caret?: boolean; scrollbars?: boolean }): () => void;
  /** Dismiss transient toasts through their own dismiss path. */
  clearToasts(): void;

  locate(anchor: DriverAnchorId): Element | null;
  rect(anchor: DriverAnchorId): DOMRect | null;
  anchors(): readonly DriverAnchorId[];
}

/** The non-core part of the contract: what parts may provide. */
export type DriverPartKeys = Exclude<keyof GimpshopDriver, DriverCoreKey>;

/** What core hands a part when it installs. */
export interface DriverContext {
  readonly window: Window;
  readonly document: Document;
  readonly build: DriverBuild;
}

/**
 * One part module, the default export of `./parts/<name>.part.ts`. `install` runs once,
 * synchronously, before the object is frozen and published; it returns only the keys it owns.
 */
export interface DriverPart {
  readonly name: string;
  install(ctx: DriverContext): Partial<Pick<GimpshopDriver, DriverPartKeys>>;
}

declare global {
  interface Window {
    /** Test-only. Present only in a development server or a `VITE_GIMPSHOP_DRIVER=true` build. */
    __gimpshopDriver?: Partial<GimpshopDriver>;
  }
}
