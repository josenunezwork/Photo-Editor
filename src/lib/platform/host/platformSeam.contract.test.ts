// Drift check for the platform seam. Features are built once in `src/` against capabilities; only
// `src/lib/platform/host/` and `desktop/` know which platform they run on. This walks the tracked
// files of `src` and `desktop` (which may not exist yet) and fails on a platform test in feature
// code, a `desktop/` import of anything in `src/` but the bridge contract, UI files in `desktop/`,
// or a channel without both parsers.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DESKTOP_CHANNELS } from './desktopBridgeContract';

export interface SeamFile {
  readonly path: string;
  readonly text: string;
}

const HOST_DIR = 'src/lib/platform/host/';
const CONTRACT = 'src/lib/platform/host/desktopBridgeContract';
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/u;

const PLATFORM_NAMES: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'the bridge global', pattern: /\bgimpshopDesktop\b/u },
  { label: 'electron', pattern: /\belectron\b/iu },
  { label: 'ipcRenderer', pattern: /\bipcRenderer\b/u },
  { label: 'a platform flag', pattern: /\bis(?:Desktop|Electron)\b/u },
];
const KIND_COMPARISON = /\.kind\s*[!=]==?\s*['"`](?:web|desktop)['"`]|['"`](?:web|desktop)['"`]\s*[!=]==?\s*[\w$.]*\.kind\b/u;
const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gmu;

/** Returns one line per violation; an empty list is a clean tree. */
export function scanPlatformSeam(files: readonly SeamFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    if (file.path.startsWith('src/')) {
      if (file.path.startsWith(HOST_DIR) || !CODE_FILE.test(file.path)) continue;
      for (const { label, pattern } of PLATFORM_NAMES) {
        if (pattern.test(file.text)) violations.push(`${file.path}: names ${label} outside the platform host`);
      }
      if (KIND_COMPARISON.test(file.text)) violations.push(`${file.path}: compares a host kind; test the capability instead`);
    } else if (file.path.startsWith('desktop/')) {
      if (/\.(?:tsx|jsx|html|css)$/u.test(file.path)) violations.push(`${file.path}: UI belongs in src/, not desktop/`);
      if (!CODE_FILE.test(file.path)) continue;
      for (const match of file.text.matchAll(IMPORT_SPECIFIER)) {
        const specifier = match[1]!;
        const target = specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(file.path), specifier)) : specifier;
        const reachesSrc = target.startsWith('src/') || specifier.startsWith('@/');
        if (reachesSrc && target.replace(/\.(?:ts|js)$/u, '') !== CONTRACT) {
          violations.push(`${file.path}: imports ${specifier}; desktop/ may import only the bridge contract from src/`);
        }
      }
    }
  }
  return violations;
}

function trackedFiles(): SeamFile[] {
  const listed = execFileSync('git', ['ls-files', '-z', '--', 'src', 'desktop'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(path => path !== '');
  return listed.map(path => ({ path, text: CODE_FILE.test(path) ? readFileSync(path, 'utf8') : '' }));
}

describe('platform seam drift check', () => {
  it('the tracked tree is clean', () => {
    const files = trackedFiles();
    expect(files.some(file => file.path === 'src/main.tsx')).toBe(true);
    expect(scanPlatformSeam(files)).toEqual([]);
  });

  it('every channel has a request and a response parser', () => {
    for (const [channel, entry] of Object.entries(DESKTOP_CHANNELS)) {
      expect(typeof entry.request, channel).toBe('function');
      expect(typeof entry.response, channel).toBe('function');
    }
  });

  const clean: SeamFile[] = [
    { path: 'src/main.tsx', text: "import { bootPlatformHost } from './lib/platform/host/platformHost';\nvoid bootPlatformHost(mount);" },
    { path: 'src/lib/platform/host/platformHost.ts', text: "const BRIDGE_GLOBAL = 'gimpshopDesktop';" },
    { path: 'src/ui/FolderButton.tsx', text: 'const folders = getPlatformHost().folders;\nif (folders) folders.pick({});' },
    { path: 'src/assets/LICENSE.txt', text: 'any form of electronic communication' },
    { path: 'desktop/src/ipcRouter.ts', text: "import { parseRequest } from '../../src/lib/platform/host/desktopBridgeContract';\nimport { app } from 'electron';" },
    { path: 'desktop/src/sections/folders.ts', text: "import { DESKTOP_MAX_FILES } from '../../../src/lib/platform/host/desktopBridgeContract.ts';" },
  ];

  it('passes a clean synthetic list', () => {
    expect(scanPlatformSeam(clean)).toEqual([]);
  });

  it.each([
    ['a feature file naming the bridge global', { path: 'src/ui/Export.tsx', text: 'if (window.gimpshopDesktop) save();' }],
    ['a feature file testing electron', { path: 'src/lib/export/encode.ts', text: 'const x = navigator.userAgent.includes("Electron");' }],
    ['a platform flag', { path: 'src/lib/shell/mode.ts', text: 'export const isDesktop = true;' }],
    ['a kind comparison', { path: 'src/ui/Menu.tsx', text: "if (getPlatformHost().kind === 'desktop') return null;" }],
    ['a reversed kind comparison', { path: 'src/ui/Menu.tsx', text: "if ('web' !== host.kind) return null;" }],
    ['a desktop import of src/ui', { path: 'desktop/src/main.ts', text: "import { App } from '../../src/ui/App';" }],
    ['a desktop alias import of src', { path: 'desktop/src/main.ts', text: "import { x } from '@/lib/platform/fsAccess';" }],
    ['a desktop tsx file', { path: 'desktop/x.tsx', text: '' }],
    ['a desktop css file', { path: 'desktop/src/window.css', text: '' }],
  ])('fails on %s', (_label, bad) => {
    expect(scanPlatformSeam([...clean, bad])).toHaveLength(1);
  });
});
