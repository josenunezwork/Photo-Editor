// Compiles the helper that runs the two networks of the fine edge (`desktop/native/edgeNetworks/edgeNetworks.swift`)
// with `swiftc` from the Command Line Tools. Where the tools are missing it says so and builds nothing; it never
// opens the dialog that installs them (buildPhotosPicker.mjs, `findSwiftc`).

import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import * as nodePath from 'node:path';

import { findSwiftc } from './buildPhotosPicker.mjs';

/** The networks' programs ask for Core ML as it came with macOS 15. */
export const HELPER_TARGET = 'arm64-apple-macos15.0';
const SOURCE = nodePath.resolve(import.meta.dirname, '../native/edgeNetworks/edgeNetworks.swift');

function realRun(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 300_000 });
  return { status: result.error ? -1 : result.status, stdout: result.stdout ?? '' };
}

/** Null where it was built, else why not. `output`: the whole path of the helper. */
export function buildEdgeNetworks(output, run = realRun, platform = process.platform) {
  if (findSwiftc(run, platform) === null) return 'The developer tools of this Mac are missing: `xcode-select --install` brings them.';
  mkdirSync(nodePath.dirname(output), { recursive: true });
  // Through xcrun, which also says where the system's own libraries lie: started by its path, swiftc did not find them.
  const { status } = run('/usr/bin/xcrun', ['swiftc', '-O', '-target', HELPER_TARGET, '-framework', 'CoreML', '-o', output, SOURCE]);
  return status === 0 ? null : 'The helper for the networks could not be built.';
}
