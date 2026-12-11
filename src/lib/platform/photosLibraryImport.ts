// "Import from Photos" on the desktop app: the system Photos picker, then the editor's existing open path.
//
// `host.photos.pick` (the shell's native picker helper) answers names and bytes only; each becomes a `File`
// and the list goes to the editor as one synthetic drop, the same path Finder-opened files take
// (desktopFileOpen.ts), so HEIC goes through the editor's existing HEIC route. The action is shown only
// where `host.photos` exists; on the web it is null and nothing is offered.
//
// `photos.pick` answers a person's click only (ADR 0263, rule 3): `importFromPhotos` refuses unless it is
// handed the trusted user event that started it, so automation, an agent or an MCP tool cannot open it.

import { dispatchFileDrop, mimeForName } from '@/lib/platform/desktopFileOpen';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

/** Most photos one import asks the picker for (the contract's own ceiling). */
export const PHOTOS_IMPORT_MAX = 100;

export type PhotosImportResult =
  | { readonly status: 'imported'; readonly count: number }
  /** The editor did not take the drop (still loading). */
  | { readonly status: 'not-taken'; readonly count: number }
  | { readonly status: 'cancelled' | 'denied' | 'unavailable' | 'too-large' | 'timeout' | 'failed' | 'refused' };

/** True where the shell offers the Photos picker: show the action only then. */
export function canImportFromPhotos(host: PlatformHost = getPlatformHost()): boolean {
  return host.photos !== null;
}

export interface PhotosImportDeps {
  readonly host: PlatformHost;
  /** Sends a drop; true when the editor took it. */
  readonly drop: (files: readonly File[]) => boolean;
  readonly max: number;
}

/** The event a person's click or key press produced; `isTrusted` is false for script-made events. */
export interface PersonEvent { readonly isTrusted: boolean }

/** Opens the Photos picker for a person's click and hands the picks to the editor. Never throws. */
export async function importFromPhotos(trigger: PersonEvent, deps: Partial<PhotosImportDeps> = {}): Promise<PhotosImportResult> {
  if (trigger?.isTrusted !== true) return { status: 'refused' };
  const host = deps.host ?? getPlatformHost();
  const photos = host.photos;
  if (photos === null) return { status: 'unavailable' };
  const drop = deps.drop ?? ((files: readonly File[]) => dispatchFileDrop(files));
  const max = Math.max(1, Math.min(PHOTOS_IMPORT_MAX, Math.floor(deps.max ?? PHOTOS_IMPORT_MAX)));
  try {
    const reply = await photos.pick({ max });
    if (!reply.ok) {
      switch (reply.code) {
        case 'cancelled': case 'denied': case 'unavailable': case 'too-large': case 'timeout':
          return { status: reply.code };
        default:
          return { status: 'failed' };
      }
    }
    const files = reply.value.items.map(item => new File([item.bytes as BlobPart], item.name, { type: mimeForName(item.name) }));
    if (files.length === 0) return { status: 'cancelled' };
    const taken = drop(files);
    return { status: taken ? 'imported' : 'not-taken', count: files.length };
  } catch {
    return { status: 'failed' };
  }
}
