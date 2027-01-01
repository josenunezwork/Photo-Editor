/** Compiles the helper that runs the two networks (desktop/native/edgeNetworks/edgeNetworks.swift) with the developer tools of this Mac. Where they are missing it says so, and never opens the dialog that installs them. */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { findSwiftc } from '../../buildPhotosPicker.mjs';
import { EDGE_SOURCES } from './edgeNetworks';

/** The programs of the networks ask for Core ML as it came with macOS 15. */
const TARGET = 'arm64-apple-macos15.0';
const run = (command: string, args: readonly string[]): { readonly status: number; readonly stdout: string } => {
  const { error, status, stdout } = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 300_000 });
  return { status: error ? -1 : status ?? -1, stdout: stdout ?? '' };
};

/** Null where it was built, else why not. `output`: the whole path of the helper. */
export function buildHelper(output: string): string | null {
  if (findSwiftc(run) === null) return 'The developer tools of this Mac are missing: `xcode-select --install` brings them.';
  mkdirSync(dirname(output), { recursive: true });
  // Through xcrun, which also says where the system's own libraries lie: started by its path, swiftc did not find them.
  const { status } = run('/usr/bin/xcrun', ['swiftc', '-O', '-target', TARGET, '-framework', 'CoreML', '-o', output, join(EDGE_SOURCES, 'edgeNetworks.swift')]);
  return status === 0 ? null : 'The helper for the networks could not be built.';
}
