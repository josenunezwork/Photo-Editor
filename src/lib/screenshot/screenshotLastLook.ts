import {
  DEFAULT_SCREENSHOT_LOOK,
  SCREENSHOT_MAGNIFY_ZOOMS,
  type ScreenshotBackgroundMode,
  type ScreenshotChromeTone,
  type ScreenshotFrameKind,
  type ScreenshotHideStyle,
  type ScreenshotLook,
  type ScreenshotShadowStrength,
  type ScreenshotSizePreset,
} from './screenshotTypes';

const STORAGE_KEY = 'gimpshop.screenshot.lastLook.v1';
const PHOTO_DB_NAME = 'gimpshop-screenshot-backdrop-v1';
const PHOTO_STORE = 'backdrop';
const PHOTO_KEY = 'last';

const BACKGROUND_MODES = new Set<ScreenshotBackgroundMode>(['softened', 'plain', 'photo']);
const SHADOW_MODES = new Set<ScreenshotShadowStrength>(['none', 'soft', 'deep']);
const FRAME_KINDS = new Set<ScreenshotFrameKind>(['none', 'browser', 'window', 'phone', 'laptop']);
const CHROME_TONES = new Set<ScreenshotChromeTone>(['auto', 'light', 'dark']);
const SIZE_PRESETS = new Set<ScreenshotSizePreset>(['auto', 'post', 'slide', 'page']);
const HIDE_STYLES = new Set<ScreenshotHideStyle>(['solid', 'blur']);
const MAGNIFY_ZOOMS = new Set<number>(SCREENSHOT_MAGNIFY_ZOOMS);

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

/** Normalizes any untrusted stored record into a valid ScreenshotLook. */
export function normalizeScreenshotLook(raw: unknown): ScreenshotLook {
  if (!raw || typeof raw !== 'object') return DEFAULT_SCREENSHOT_LOOK;
  const r = raw as Record<string, unknown>;
  return {
    trimEmptyRim: typeof r.trimEmptyRim === 'boolean' ? r.trimEmptyRim : DEFAULT_SCREENSHOT_LOOK.trimEmptyRim,
    backgroundMode: BACKGROUND_MODES.has(r.backgroundMode as ScreenshotBackgroundMode)
      ? (r.backgroundMode as ScreenshotBackgroundMode) : DEFAULT_SCREENSHOT_LOOK.backgroundMode,
    softenedIndex: clampNumber(r.softenedIndex, 0, 2, DEFAULT_SCREENSHOT_LOOK.softenedIndex),
    plainColor: typeof r.plainColor === 'string' && HEX_COLOR.test(r.plainColor) ? r.plainColor.toLowerCase() : DEFAULT_SCREENSHOT_LOOK.plainColor,
    photoBlur: clampNumber(r.photoBlur, 0, 120, DEFAULT_SCREENSHOT_LOOK.photoBlur),
    padding: clampNumber(r.padding, 0, 180, DEFAULT_SCREENSHOT_LOOK.padding),
    cornerRadius: clampNumber(r.cornerRadius, 0, 44, DEFAULT_SCREENSHOT_LOOK.cornerRadius),
    shadow: SHADOW_MODES.has(r.shadow as ScreenshotShadowStrength)
      ? (r.shadow as ScreenshotShadowStrength) : DEFAULT_SCREENSHOT_LOOK.shadow,
    frame: FRAME_KINDS.has(r.frame as ScreenshotFrameKind)
      ? (r.frame as ScreenshotFrameKind) : DEFAULT_SCREENSHOT_LOOK.frame,
    browserAddress: typeof r.browserAddress === 'string' ? r.browserAddress.slice(0, 140) : DEFAULT_SCREENSHOT_LOOK.browserAddress,
    chromeTone: CHROME_TONES.has(r.chromeTone as ScreenshotChromeTone)
      ? (r.chromeTone as ScreenshotChromeTone) : DEFAULT_SCREENSHOT_LOOK.chromeTone,
    sizePreset: SIZE_PRESETS.has(r.sizePreset as ScreenshotSizePreset)
      ? (r.sizePreset as ScreenshotSizePreset) : DEFAULT_SCREENSHOT_LOOK.sizePreset,
    // Map older saved bright coral to the calibrated light/dark coral swatch.
    accentColor: typeof r.accentColor === 'string' && HEX_COLOR.test(r.accentColor)
      ? (r.accentColor.toLowerCase() === '#ff6a5c' ? DEFAULT_SCREENSHOT_LOOK.accentColor : r.accentColor.toLowerCase())
      : DEFAULT_SCREENSHOT_LOOK.accentColor,
    hideStyle: HIDE_STYLES.has(r.hideStyle as ScreenshotHideStyle)
      ? (r.hideStyle as ScreenshotHideStyle) : DEFAULT_SCREENSHOT_LOOK.hideStyle,
    magnifyZoom: typeof r.magnifyZoom === 'number' && MAGNIFY_ZOOMS.has(r.magnifyZoom)
      ? r.magnifyZoom : DEFAULT_SCREENSHOT_LOOK.magnifyZoom,
  };
}

/** Reads "the last look" from local storage; falls back to the calm default. */
export function loadScreenshotLastLook(): ScreenshotLook {
  try {
    if (typeof globalThis.localStorage === 'undefined') return DEFAULT_SCREENSHOT_LOOK;
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SCREENSHOT_LOOK;
    return normalizeScreenshotLook(JSON.parse(raw));
  } catch {
    return DEFAULT_SCREENSHOT_LOOK;
  }
}

/** Saves "the last look" locally so the next screenshot starts ready in one press. */
export function saveScreenshotLastLook(look: ScreenshotLook): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') return;
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeScreenshotLook(look)));
  } catch {
    // Private browsing or full storage must never interrupt presenting a screenshot.
  }
}

export interface StoredBackdropPhoto {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly name: string;
}

function openBackdropDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PHOTO_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PHOTO_STORE)) db.createObjectStore(PHOTO_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Stores a local-only copy of the user's blurred backdrop photo for "the last look". */
export async function saveScreenshotBackdropPhoto(photo: StoredBackdropPhoto): Promise<void> {
  const db = await openBackdropDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PHOTO_STORE, 'readwrite');
      tx.objectStore(PHOTO_STORE).put({
        width: photo.width,
        height: photo.height,
        data: new Uint8Array(photo.data),
        name: photo.name,
      }, PHOTO_KEY);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    } catch {
      db.close();
      resolve();
    }
  });
}

/** Loads the previously chosen local backdrop photo if one was saved. */
export async function loadScreenshotBackdropPhoto(): Promise<StoredBackdropPhoto | null> {
  const db = await openBackdropDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PHOTO_STORE, 'readonly');
      const req = tx.objectStore(PHOTO_STORE).get(PHOTO_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as Partial<StoredBackdropPhoto> | undefined;
        if (
          val
          && typeof val.width === 'number' && val.width > 0
          && typeof val.height === 'number' && val.height > 0
          && val.data instanceof Uint8Array
          && val.data.length === val.width * val.height * 4
        ) {
          resolve({ width: val.width, height: val.height, data: val.data, name: typeof val.name === 'string' ? val.name : 'Backdrop photo' });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => { db.close(); resolve(null); };
    } catch {
      db.close();
      resolve(null);
    }
  });
}
