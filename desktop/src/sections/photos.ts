// The `photos` section: import from the Mac's Photos library through the system picker, on a person's click.
//
// `photos.pick {max}` makes a private `mkdtemp` folder (mode 0700), starts the native helper
// (`desktop/native/photosPicker.swift`, built by scripts/buildPhotosPicker.mjs) with a fixed argument array
// (`--out <folder> --max <n>`), no shell and a minimal environment, and waits for its one JSON line. The
// helper shows PHPickerViewController, which needs no library permission, and copies the picked originals
// into the folder under names it builds itself. This section then reads only regular, safely named files
// it finds inside that folder (lstat, `O_NOFOLLOW`, size-capped), answers `{items: [{name, bytes}]}`, and
// removes the folder on every path: success, cancel, denial, a crash, a timeout or an oversized pick.
//
// It never writes into the Photos library or any source folder, and nothing leaves the device. No helper
// (not macOS, or swiftc was missing at build time) answers `unavailable`.

import { spawn } from 'node:child_process';
import { constants as fsConstants, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import {
  DESKTOP_MAX_PHOTOS,
  DESKTOP_MAX_TRANSFER_BYTES,
  isSafeFileName,
  type DesktopErrorCode,
  type DesktopPhotoItem,
} from '../../../src/lib/platform/host/desktopBridgeContract';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

export const PHOTOS_TEMP_PREFIX = 'gimpshop-photos-';
/** A person may browse the picker for a while; past this the helper is killed and the pick answers `timeout`. */
export const PICK_TIMEOUT_MS = 10 * 60_000;
/** The helper prints one short line; anything past this is a broken helper. */
export const MAX_HELPER_OUTPUT = 64 * 1024;
const STALE_MS = 60 * 60_000;
const CHILD_ENV = Object.freeze({ PATH: '/usr/bin:/bin', LANG: 'C' });

/** Extensions the helper writes and this section reads back. */
export const PHOTO_EXTENSIONS: readonly string[] = Object.freeze(['heic', 'jpg', 'png', 'tiff']);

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
}

type HelperStatus = 'ok' | 'cancelled' | 'denied' | 'unavailable' | 'failed';

/** Reads the helper's last stdout line. Unknown or malformed answers are `failed`. */
export function parseHelperLine(text: string): { status: HelperStatus; files: readonly string[] } {
  const line = text.trim().split('\n').at(-1) ?? '';
  let value: unknown;
  try { value = JSON.parse(line); } catch { return { status: 'failed', files: [] }; }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { status: 'failed', files: [] };
  const record = value as Record<string, unknown>;
  const status = record.status;
  if (status === 'ok') {
    const files = Array.isArray(record.files) ? record.files.filter((f): f is string => typeof f === 'string') : [];
    return { status: 'ok', files };
  }
  if (status === 'cancelled' || status === 'denied' || status === 'unavailable') return { status, files: [] };
  return { status: 'failed', files: [] };
}

function hasPhotoExtension(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && PHOTO_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}

/** Reads one file the helper wrote: a plain name directly inside `folder`, a regular file, size-capped. */
export async function readPickedFile(folder: string, name: string, maxBytes: number): Promise<DesktopPhotoItem | 'too-large' | null> {
  if (!isSafeFileName(name) || name !== nodePath.basename(name) || !hasPhotoExtension(name)) return null;
  const path = nodePath.join(folder, name);
  let handle = null as Awaited<ReturnType<typeof nodeFs.open>> | null;
  try {
    if (!(await nodeFs.lstat(path)).isFile()) return null;
    handle = await nodeFs.open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1) return null;
    if (stat.size > maxBytes) return 'too-large';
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
  };
}

interface HelperRun { readonly status: HelperStatus | 'timeout'; readonly files: readonly string[] }

export function createSection(context: SectionContext, injected?: Partial<PhotosDeps>): DesktopSection {
  const deps: PhotosDeps = { ...realDeps(context), ...injected };
  let running = null as { child: PickerChild; folder: string } | null;

  const runHelper = (helper: string, folder: string, max: number): Promise<HelperRun> => new Promise((resolve) => {
    let output = '';
    let settled = false;
    let child = null as PickerChild | null;
    const finish = (run: HelperRun): void => {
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
      output += String(chunk);
      if (output.length > MAX_HELPER_OUTPUT) {
        try { child?.kill('SIGKILL'); } catch { /* Already gone. */ }
        finish({ status: 'failed', files: [] });
      }
    });
    child.on('error', () => { finish({ status: 'failed', files: [] }); });
    child.on('exit', (code) => { finish(code === 0 ? parseHelperLine(output) : { status: 'failed', files: [] }); });
  });

  const pick = async (max: number): Promise<{ items: DesktopPhotoItem[] }> => {
    if (running !== null) throw new DesktopSectionError('unavailable');
    const helper = deps.helperPath();
    if (helper === null) throw new DesktopSectionError('unavailable');
    let folder = null as string | null;
    try {
      folder = mkdtempSync(nodePath.join(deps.tempRoot(), PHOTOS_TEMP_PREFIX));
      const run = await runHelper(helper, folder, Math.min(max, DESKTOP_MAX_PHOTOS));
      if (run.status !== 'ok') {
        const code: DesktopErrorCode = run.status;
        throw new DesktopSectionError(code);
      }
      const items: DesktopPhotoItem[] = [];
      let total = 0;
      let oversize = false;
      for (const name of [...new Set(run.files)].slice(0, max)) {
        const item = await readPickedFile(folder, name, deps.maxFileBytes);
        if (item === 'too-large') { oversize = true; continue; }
        if (item === null) continue;
        if (total + item.bytes.byteLength > DESKTOP_MAX_TRANSFER_BYTES) { oversize = true; continue; }
        total += item.bytes.byteLength;
        items.push(item);
      }
      if (items.length === 0) throw new DesktopSectionError(oversize ? 'too-large' : 'failed');
      return { items };
    } catch (error) {
      if (error instanceof DesktopSectionError) throw error;
      throw new DesktopSectionError('failed');
    } finally {
      running = null;
      if (folder !== null) {
        try { rmSync(folder, { recursive: true, force: true }); } catch { /* A leftover private temp folder; swept at next start. */ }
      }
    }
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
    },
    start: () => { sweepStale(); },
    stop: () => {
      const current = running;
      running = null;
      if (current === null) return;
      try { current.child.kill('SIGKILL'); } catch { /* Already gone. */ }
      try { rmSync(current.folder, { recursive: true, force: true }); } catch { /* Swept at next start. */ }
    },
  };
}
