// Compiles the Photos picker helper (`desktop/native/photosPicker.swift`) with `swiftc` from the Command Line
// Tools into `.tmp/desktop-native/photosPicker`, which electron-builder copies to `Resources/native/`.
//
// When the developer tools are missing it skips: the output folder still exists (electron-builder's
// extraResources entry needs a source), no helper is built, and the shell's `photos.pick` answers
// `unavailable`. It asks `xcode-select -p` first, because `/usr/bin/swiftc` on a Mac without the tools is a
// shim that opens the "install developer tools" dialog. A compile failure also skips (with a warning) so a
// broken toolchain never stops the shell build; `--strict` makes it exit 1 instead.
// It never signs beyond the linker's own ad hoc signature, never notarises and never publishes.

import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PICKER_NAME = 'photosPicker';
export const PICKER_TARGET = 'arm64-apple-macos13.0';

/** The swiftc arguments for one build, pure. */
export function pickerCompileArgs(source, output) {
  return ['-O', '-target', PICKER_TARGET, '-framework', 'AppKit', '-framework', 'PhotosUI', '-o', output, source];
}

/** The absolute swiftc path, or null when the developer tools are not installed. Never opens an install dialog. */
export function findSwiftc(run, platform = process.platform) {
  if (platform !== 'darwin') return null;
  const selected = run('/usr/bin/xcode-select', ['-p']);
  if (selected.status !== 0 || String(selected.stdout ?? '').trim() === '') return null;
  const found = run('/usr/bin/xcrun', ['--find', 'swiftc']);
  const path = String(found.stdout ?? '').trim();
  return found.status === 0 && path.startsWith('/') ? path : null;
}

/**
 * Builds the helper. `deps.run(command, args)` returns `{status, stdout}`. Returns
 * `{built: true, output}` or `{built: false, reason}`; `strict` turns a compile failure into `{built: false,
 * reason: 'compile-failed', fatal: true}`.
 */
export function buildPhotosPicker({ desktopDir, outDir, run, platform = process.platform, strict = false, log = () => undefined }) {
  mkdirSync(outDir, { recursive: true });
  const output = nodePath.join(outDir, PICKER_NAME);
  const swiftc = findSwiftc(run, platform);
  if (swiftc === null) {
    rmSync(output, { force: true });
    log('photos-picker: swiftc not found; skipped (photos.pick answers unavailable)');
    return { built: false, reason: 'no-swiftc' };
  }
  const source = nodePath.join(desktopDir, 'native', `${PICKER_NAME}.swift`);
  const result = run(swiftc, pickerCompileArgs(source, output));
  if (result.status !== 0) {
    rmSync(output, { force: true });
    log(`photos-picker: swiftc failed (exit ${String(result.status)}); skipped`);
    return strict ? { built: false, reason: 'compile-failed', fatal: true } : { built: false, reason: 'compile-failed' };
  }
  log(`photos-picker: built ${output}`);
  return { built: true, output };
}

function realRun(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 300_000 });
  return { status: result.error ? -1 : result.status, stdout: result.stdout ?? '' };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(nodePath.resolve(process.argv[1])).href) {
  const desktopDir = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
  const outDir = nodePath.join(nodePath.dirname(desktopDir), '.tmp', 'desktop-native');
  const outcome = buildPhotosPicker({
    desktopDir, outDir, run: realRun, strict: process.argv.includes('--strict'),
    log: (line) => { process.stdout.write(`${line}\n`); },
  });
  process.exit(outcome.fatal === true ? 1 : 0);
}
