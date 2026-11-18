/**
 * Several photos dropped on the open Project Hub become one new project instead of one editor tab each.
 * `useDocumentIO` decides the route and hands the files over here; the Projects section creates the
 * project, imports the photos with the ordinary project import and opens Ask on the set.
 */

/** Fewer photos than this keep the editor path: one dropped photo opens in the editor as before. */
export const DROP_PROJECT_MIN_PHOTOS = 2;

const PHOTO_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const;

/**
 * A flat photo the project import reads as a raster. Layered documents (PSD, OpenRaster, GIMPshop
 * projects) are not photos here: a drop that holds one keeps today's open-in-tabs behaviour.
 */
export function isDropProjectPhotoName(name: string): boolean {
  const lower = name.toLowerCase();
  return PHOTO_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * Whether a drop becomes a new project. The decision reads the hub's visibility at the moment of the
 * drop and the names of the files the editor could open; unsupported files in the same drop are
 * reported and left out either way, as they are for a drop into tabs.
 */
export function hubDropRoutesToProject(hubOpenAtDrop: boolean, openableNames: readonly string[]): boolean {
  return hubOpenAtDrop
    && openableNames.length >= DROP_PROJECT_MIN_PHOTOS
    && openableNames.every(isDropProjectPhotoName);
}

/**
 * The new project's name: the dropped folder's name when there was exactly one folder, otherwise the
 * day's date. A name already used on this device gets the next free ` (n)` suffix, so two drops on the
 * same day stay distinguishable on the project grid.
 */
export function dropProjectName(input: Readonly<{
  folderName?: string | null;
  now: Date;
  existingNames: readonly string[];
  locale?: string;
}>): string {
  const folder = input.folderName?.trim() ?? '';
  const base = folder || new Intl.DateTimeFormat(input.locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(input.now);
  const taken = new Set(input.existingNames);
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base} (${suffix.toString()})`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Stands in for the project id while a drop's photos are read: the project is saved only once they are,
 * so the import writes into a list in memory and never into a stored project.
 */
export const DROP_STAGING_PROJECT_ID = 'hub-drop-staging';

// Names chosen by drops whose project is not saved yet. The photos are read before the project is
// written, so two drops close together would otherwise both see the same name as free.
const reservedNames = new Set<string>();

/**
 * Chooses the new project's name as {@link dropProjectName} does and holds it until `release`, which the
 * caller runs once the project is saved (the Library then lists the name) or the drop ends without one.
 */
export function reserveDropProjectName(input: Parameters<typeof dropProjectName>[0]): Readonly<{ name: string; release: () => void }> {
  const name = dropProjectName({ ...input, existingNames: [...input.existingNames, ...reservedNames] });
  reservedNames.add(name);
  let held = true;
  return {
    name,
    release: () => {
      if (!held) return;
      held = false;
      reservedNames.delete(name);
    },
  };
}

/** The dropped photos, already filtered to what the project import reads, and the way back to tabs. */
export interface DropProjectRequest {
  readonly files: readonly File[];
  /** Index-aligned with `files`; a handle makes the import a linked one that copies no pixels. */
  readonly handles: readonly (FileSystemFileHandle | null)[];
  readonly folderName: string | null;
  /** Opens the same files as editor tabs, exactly as a multi-file drop did before this route existed. */
  readonly openInTabs: () => void;
}

// One pending request at a time: the Projects section may still be loading when the drop lands, so the
// request waits here until the section takes it. A newer drop replaces one nobody has taken yet.
let pending: DropProjectRequest | null = null;
const listeners = new Set<() => void>();

export function requestDropProject(request: DropProjectRequest): void {
  pending = request;
  listeners.forEach((listener) => listener());
}

export function takeDropProjectRequest(): DropProjectRequest | null {
  const request = pending;
  pending = null;
  return request;
}

export function subscribeDropProjectRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
