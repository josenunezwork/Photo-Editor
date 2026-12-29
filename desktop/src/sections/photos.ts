// The `photos` section: import from the Mac's Photos library through the system picker, on a person's click.
//
// `photos.pick {max}` makes a private `mkdtemp` folder (mode 0700), starts the native helper
// (`desktop/native/photosPicker.swift`, built by scripts/buildPhotosPicker.mjs) with a fixed argument array
// (`--out <folder> --max <n>`), no shell and a minimal environment, and waits for its one JSON line. The
// helper shows PHPickerViewController, which needs no library permission, and copies the picked originals
// into the folder under names it builds itself. This section then reads only regular, safely named files
// it finds inside that folder (lstat, `O_NOFOLLOW`, size-capped), answers `{items: [{name, bytes}], left}`, where
// `left` names every picked picture that cannot be handed over. One reply holds at most 512 MB: `waiting` counts
// the rest, which stays in the folder for `photos.next`. The folder goes on every path: all handed over, cancel, denial,
// a crash, a timeout, a page that is gone.
//
// It never writes into the Photos library or any source folder, and nothing leaves the device. No helper
// (not macOS, or swiftc was missing at build time) answers `unavailable`.

import { spawn } from 'node:child_process';
import { constants as fsConstants, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import {
  DESKTOP_MAX_PHOTOS,
  DESKTOP_MAX_TRANSFER_BYTES,
  isSafeFileName,
  type DesktopErrorCode,
  type DesktopPhotoItem,
  type DesktopPhotosReply,
} from '../../../src/lib/platform/host/desktopBridgeContract';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

export const PHOTOS_TEMP_PREFIX = 'gimpshop-photos-';
/** A person may browse the picker for a while; past this the helper is killed and the pick answers `timeout`. */
export const PICK_TIMEOUT_MS = 10 * 60_000;
/** The helper prints one short line; anything past this is a broken helper. */
export const MAX_HELPER_OUTPUT = 64 * 1024;
const STALE_MS = 60 * 60_000;
const CHILD_ENV = Object.freeze({ PATH: '/usr/bin:/bin', LANG: 'C' });

/** Extensions the helper writes (`storedTypes` there) and this section reads back. */
export const PHOTO_EXTENSIONS: readonly string[] = Object.freeze([
  'heic', 'jpg', 'png', 'tiff', 'heif', 'webp', 'gif', 'avif', 'bmp', 'psd', 'dng', 'nef', 'arw',
]);

/** The slice of a child process this section uses. */
export interface PickerChild {
  readonly stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: unknown) => void): unknown;
  kill(signal: NodeJS.Signals): boolean;
}

export interface PhotosDeps {
  /** The helper's absolute path, or null when there is none. */
  readonly helperPath: () => string | null;
  readonly spawn: (command: string, args: readonly string[], env: Readonly<Record<string, string>>) => PickerChild;
  readonly tempRoot: () => string;
  readonly timeoutMs: number;
  readonly maxFileBytes: number;
  readonly maxReplyBytes: number;
}

type HelperStatus = 'ok' | 'cancelled' | 'denied' | 'unavailable' | 'failed';

interface HelperAnswer {
  readonly status: HelperStatus | 'timeout';
  readonly files: readonly string[];
  /** What Photos calls each of `files`. */
  readonly names?: Readonly<Record<string, unknown>>;
  /** Picks the helper could not copy, by the names Photos has for them. */
  readonly left?: readonly string[];
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((f): f is string => typeof f === 'string') : []);

/** Reads the helper's last stdout line. Unknown or malformed answers are `failed`. */
export function parseHelperLine(text: string): HelperAnswer {
  const line = text.trim().split('\n').at(-1) ?? '';
  let value: unknown;
  try { value = JSON.parse(line); } catch { return { status: 'failed', files: [] }; }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { status: 'failed', files: [] };
  const record = value as Record<string, unknown>;
  const status = record.status;
  if (status === 'ok') {
    const names = typeof record.names === 'object' && record.names !== null ? record.names as Record<string, unknown> : {};
    return { status: 'ok', files: strings(record.files), names, left: strings(record.left) };
  }
  if (status === 'cancelled' || status === 'denied' || status === 'unavailable') return { status, files: [] };
  return { status: 'failed', files: [] };
}

/** A picture's name in Photos as a plain file name: it may hold a colon or a slash there. */
function shownName(name: unknown): string {
  const plain = typeof name === 'string' ? name.replace(/[/\\:\p{C}]/gu, ' ').trim() : '';
  return isSafeFileName(plain) ? plain : 'Photo';
}

function hasPhotoExtension(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && PHOTO_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}

/** Reads one file the helper wrote: a plain name directly inside `folder`, a regular file, size-capped, and with room for it in this reply. */
async function readPickedFile(folder: string, name: string, maxBytes: number, room: number): Promise<DesktopPhotoItem | 'too-large' | 'next-reply' | null> {
  if (!isSafeFileName(name) || name !== nodePath.basename(name) || !hasPhotoExtension(name)) return null;
  const path = nodePath.join(folder, name);
  let handle = null as Awaited<ReturnType<typeof nodeFs.open>> | null;
  try {
    if (!(await nodeFs.lstat(path)).isFile()) return null;
    handle = await nodeFs.open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1) return null;
    if (stat.size > maxBytes) return 'too-large';
    if (stat.size > room) return 'next-reply';
    const bytes = new Uint8Array(stat.size);
    let read = 0;
    while (read < bytes.length) {
      const { bytesRead } = await handle.read(bytes, read, bytes.length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    return read === bytes.length ? { name, bytes } : null;
  } catch {
    return null;
  } finally {
    try { await handle?.close(); } catch { /* Already closed. */ }
  }
}

function defaultHelperPath(context: SectionContext): string | null {
  if (process.platform !== 'darwin') return null;
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? '';
  if (context.isPackaged && !nodePath.isAbsolute(resources)) return null;
  const path = context.isPackaged
    ? nodePath.join(resources, 'native', 'photosPicker')
    // The bundle is `.tmp/desktop-build/sections/photos.js`; the dev helper is `.tmp/desktop-native/photosPicker`.
    : nodePath.join(__dirname, '..', '..', 'desktop-native', 'photosPicker');
  try { return statSync(path).isFile() ? path : null; } catch { return null; }
}

function realDeps(context: SectionContext): PhotosDeps {
  return {
    helperPath: () => defaultHelperPath(context),
    spawn: (command, args, env) => spawn(command, [...args], { env: { ...env }, stdio: ['ignore', 'pipe', 'ignore'], shell: false }),
    tempRoot: () => tmpdir(),
    timeoutMs: PICK_TIMEOUT_MS,
    maxFileBytes: DESKTOP_MAX_TRANSFER_BYTES,
    maxReplyBytes: DESKTOP_MAX_TRANSFER_BYTES,
  };
}

export function createSection(context: SectionContext, injected?: Partial<PhotosDeps>): DesktopSection {
  const deps: PhotosDeps = { ...realDeps(context), ...injected };
  let running = null as { child: PickerChild; folder: string } | null;
  /** A pick being handed over: its folder, and the files in it that the page does not have yet. */
  let handing = null as { readonly folder: string; readonly names: HelperAnswer['names']; readonly files: string[] } | null;

  const removeFolder = (folder: string): void => {
    try { rmSync(folder, { recursive: true, force: true }); } catch { /* A leftover private temp folder; swept at next start. */ }
  };
  const endHanding = (): void => {
    if (handing !== null) removeFolder(handing.folder);
    handing = null;
  };

  /** The next pictures of the pick, as many as one reply holds; the last reply removes the folder. */
  const handOver = async (left: string[] = []): Promise<DesktopPhotosReply> => {
    const current = handing;
    if (current === null) throw new DesktopSectionError('not-found');
    const items: DesktopPhotoItem[] = [];
    let total = 0;
    for (let name = current.files.shift(); name !== undefined; name = current.files.shift()) {
      const item = await readPickedFile(current.folder, name, deps.maxFileBytes, deps.maxReplyBytes - total);
      if (item === 'next-reply') { current.files.unshift(name); break; }
      if (item === null || item === 'too-large') { left.push(shownName(current.names?.[name] ?? name)); continue; }
      total += item.bytes.byteLength;
      items.push(item);
    }
    const waiting = current.files.length;
    if (waiting === 0 && handing === current) endHanding();
    return { items, left, ...(waiting > 0 ? { waiting } : {}) };
  };

  const runHelper = (helper: string, folder: string, max: number): Promise<HelperAnswer> => new Promise((resolve) => {
    const decoder = new StringDecoder('utf8');
    let output = '';
    let settled = false;
    let child = null as PickerChild | null;
    const finish = (run: HelperAnswer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(run);
    };
    const timer = setTimeout(() => {
      try { child?.kill('SIGKILL'); } catch { /* Already gone. */ }
      finish({ status: 'timeout', files: [] });
    }, deps.timeoutMs);
    try {
      child = deps.spawn(helper, ['--out', folder, '--max', String(max)], CHILD_ENV);
    } catch {
      finish({ status: 'failed', files: [] });
      return;
    }
    running = { child, folder };
    child.stdout?.on('data', (chunk) => {
      output += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      if (output.length > MAX_HELPER_OUTPUT) {
        try { child?.kill('SIGKILL'); } catch { /* Already gone. */ }
        finish({ status: 'failed', files: [] });
      }
    });
    child.on('error', () => { finish({ status: 'failed', files: [] }); });
    child.on('exit', (code) => { finish(code === 0 ? parseHelperLine(output) : { status: 'failed', files: [] }); });
  });

  const pick = async (max: number): Promise<DesktopPhotosReply> => {
    if (running !== null) throw new DesktopSectionError('unavailable');
    const helper = deps.helperPath();
    if (helper === null) throw new DesktopSectionError('unavailable');
    endHanding();
    let folder = null as string | null;
    try {
      folder = mkdtempSync(nodePath.join(deps.tempRoot(), PHOTOS_TEMP_PREFIX));
      const run = await runHelper(helper, folder, Math.min(max, DESKTOP_MAX_PHOTOS));
      if (run.status !== 'ok') {
        const code: DesktopErrorCode = run.status;
        throw new DesktopSectionError(code);
      }
      const files = [...new Set(run.files)];
      const left = [...(run.left ?? []), ...files.splice(max)].slice(0, DESKTOP_MAX_PHOTOS).map(shownName);
      if (files.length + left.length === 0) throw new DesktopSectionError('failed');
      handing = { folder, names: run.names, files };
      folder = null;
      return await handOver(left);
    } catch (error) {
      if (error instanceof DesktopSectionError) throw error;
      throw new DesktopSectionError('failed');
    } finally {
      running = null;
      if (folder !== null) removeFolder(folder);
    }
  };

  const end = (): void => {
    endHanding();
    const current = running;
    running = null;
    if (current === null) return;
    try { current.child.kill('SIGKILL'); } catch { /* Already gone. */ }
    removeFolder(current.folder);
  };

  const sweepStale = (): void => {
    try {
      const root = deps.tempRoot();
      for (const name of readdirSync(root)) {
        if (!name.startsWith(PHOTOS_TEMP_PREFIX)) continue;
        const path = nodePath.join(root, name);
        if (Date.now() - statSync(path).mtimeMs > STALE_MS) rmSync(path, { recursive: true, force: true });
      }
    } catch { /* A failed sweep leaves a few files in the temp folder. */ }
  };

  return {
    handlers: {
      'photos.pick': ({ max }) => pick(max),
      'photos.next': () => handOver(),
    },
    start: () => { sweepStale(); },
    stop: end,
    pageGone: end,
  };
}
