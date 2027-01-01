// The install step of the Mac app's packages. Electron has none of its own any more: it fetches its program when it is first
// started, and the command line looks for that program before it starts anything. ELECTRON_SKIP_BINARY_DOWNLOAD leaves it out.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const install = process.argv[2] ?? fileURLToPath(new URL('../node_modules/electron/install.js', import.meta.url));
if (!process.env.ELECTRON_SKIP_BINARY_DOWNLOAD && existsSync(install)) process.exitCode = spawnSync(process.execPath, [install], { stdio: 'inherit' }).status ?? 1;
