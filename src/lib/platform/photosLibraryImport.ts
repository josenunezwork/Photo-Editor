// "Import from Photos" on the desktop app: the system Photos picker, then the editor's existing open path.
//
// `host.photos.pick` (the shell's native picker helper) answers names and bytes only; each becomes a `File`
// and the list goes to the editor as one synthetic drop, the same path Finder-opened files take
// (desktopFileOpen.ts), so HEIC goes through the editor's existing HEIC route. The action is shown only
// where `host.photos` exists; on the web it is null and nothing is offered.
//
// `photos.pick` answers a person's click only (ADR 0263, rule 3): `importFromPhotos` refuses unless it is
// handed the trusted user event that started it, so automation, an agent or an MCP tool cannot open it.

import { dispatchFileDrop, mimeForName, OPEN_MAX_ATTEMPTS, OPEN_RETRY_MS } from '@/lib/platform/desktopFileOpen';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

/** Most photos one import asks the picker for (the contract's own ceiling). */
export const PHOTOS_IMPORT_MAX = 100;

export type PhotosImportResult =
  /** `missing` names the picked pictures that did not come in, `unnamed` counts more of them. */
  | { readonly status: 'imported'; readonly count: number; readonly missing: readonly string[]; readonly unnamed: number }
  /** Not one picked picture could be handed over. */
  | { readonly status: 'none'; readonly missing: readonly string[] }
  /** The editor did not take the drop, even after the retries (or the caller's target is gone). */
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
  /**
   * Keep the picks and send the drop again (every OPEN_RETRY_MS, up to OPEN_MAX_ATTEMPTS, as the Finder-open
   * path does) while the editor has not taken it. Default: on for the editor's window drop, whose refusal
   * means "still loading"; off for a caller-supplied `drop`, whose refusal means its target is gone.
   */
  readonly retry: boolean;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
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
    const files: File[] = [];
    const missing: string[] = [];
    let unnamed = 0;
    // One reply is capped, so a large pick comes in several; the editor still gets it as one drop.
    for (let part = reply.value; ;) {
      for (const item of part.items) files.push(new File([item.bytes as BlobPart], item.name, { type: mimeForName(item.name) }));
      missing.push(...part.left ?? []);
      unnamed = part.waiting ?? 0;
      if (unnamed === 0) break;
      const next = await photos.next({});
      // A shell that hands over nothing more is not asked for ever.
      if (!next.ok || (next.value.waiting ?? 0) >= unnamed) break;
      part = next.value;
    }
    if (files.length === 0) return missing.length === 0 ? { status: 'cancelled' } : { status: 'none', missing };
    const retry = deps.retry ?? deps.drop === undefined;
    const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    let taken = false;
    for (let attempt = 0; attempt < (retry ? OPEN_MAX_ATTEMPTS : 1); attempt++) {
      if (attempt > 0) await new Promise<void>((resolve) => { setTimer(resolve, OPEN_RETRY_MS); });
      try { taken = drop(files); } catch { taken = false; }
      if (taken) break;
    }
    return taken ? { status: 'imported', count: files.length, missing, unnamed } : { status: 'not-taken', count: files.length };
  } catch {
    return { status: 'failed' };
  }
}
