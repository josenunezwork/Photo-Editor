// Drift check for the platform seam. Features are built once in `src/` against capabilities; only
// `src/lib/platform/host/` and `desktop/` know which platform they run on. This walks the tracked
// files of `src` and `desktop` (which may not exist yet) and fails on a platform test in feature
// code, a `desktop/` import of anything in `src/` but the bridge contract and the shared part of the program box, or UI
// files in `desktop/`. (A channel without both parsers fails typecheck.) The check is name-based: a computed name such as
// `window['gimpshop' + 'Desktop']` evades it, as it would any lint rule.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';
import { DESKTOP_CHANNELS, DESKTOP_EVENTS, DESKTOP_SECTIONS } from './desktopBridgeContract';
import { webPlatformHost } from './platformHost';

export interface SeamFile {
  readonly path: string;
  readonly text: string;
}

const HOST_DIR = 'src/lib/platform/host/';
const CONTRACT = 'src/lib/platform/host/desktopBridgeContract';
/** What both sides of the program box read: its contract and its kit. `place.test.ts` in it proves that it reaches nothing impure. */
const PROGRAM_BOX_PLACE = 'src/lib/automation/programBox/';
/** They run from the source in a shell (`npm run ask`, measuring models, attacking the box), use the app's own loop for it, and are in no build. */
const SHELL_SCRIPTS = ['desktop/scripts/ask/', 'desktop/scripts/askHarness/', 'desktop/scripts/codeBoxAttacks/'];
/**
 * The Python desk's runner: it runs from the source in a shell, too, so it may use pure code of `src/`. Three of its files go into the app. For them the
 * rule stays as it is, and nothing else of the desk may be imported by the app.
 */
const DESK_SCRIPTS = 'desktop/scripts/pydesk/', DESK_IN_THE_APP = ['frames', 'lockedPython', 'lockTried', 'macSandbox'].map(name => `${DESK_SCRIPTS}${name}`);
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/u;
// The seam guards production code; a unit test or Vitest-only test fixture may install a host to exercise a capability.
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;
const TEST_HELPER_PATH = /(?:^src\/test\/|(?:[Tt]estFixtures?|[Tt]estHelpers?)\.[cm]?[jt]sx?$)/u;
const VITEST_IMPORT = /\bimport\s+(?!type\b)[^'";]*?\bfrom\s+['"]vitest['"]/u;

const PLATFORM_NAMES: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'the bridge global', pattern: /\bgimpshopDesktop\b/u },
  { label: 'electron', pattern: /\belectron\b/iu },
  { label: 'ipcRenderer', pattern: /\bipcRenderer\b/u },
  { label: 'a platform flag', pattern: /\bis(?:Desktop|Electron)\b/u },
  { label: 'the web host object', pattern: /\bwebPlatformHost\b/u },
  { label: 'the host installer', pattern: /\binstallPlatformHost\b/u },
  { label: 'the bridge reader', pattern: /\breadDesktopBridge\b/u },
  // `'gimpshop:'` alone is also a storage-key prefix, so only a protocol test or a `gimpshop://` URL counts.
  {
    label: 'the desktop app origin',
    pattern: /\bDESKTOP_APP_ORIGIN\b|gimpshop:\/\/|\bprotocol\b[^;\n]{0,60}['"`]gimpshop:['"`]|['"`]gimpshop:['"`][^;\n]{0,60}\bprotocol\b/u,
  },
];
const KIND_COMPARISON = /\.kind\s*[!=]==?\s*['"`](?:web|desktop)['"`]|['"`](?:web|desktop)['"`]\s*[!=]==?\s*[\w$.]*\.kind\b/u;
const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gmu;
// Each match is one import or re-export: group 1 is `type` for a type-only statement, group 2 the specifier.
const SRC_IMPORT = /\b(?:import|export)\s+(type\s+)?(?:[^'";]*?\bfrom\s*)?['"]([^'"]+)['"]|\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]/gu;
// Feature code reaches the host only through platformHost; the desktop host and the contract's runtime
// are host internals (types from the contract are fine: they erase at build time).
const HOST_INTERNALS = ['src/lib/platform/host/desktopPlatformHost', CONTRACT];

function resolveSrcSpecifier(fromPath: string, specifier: string): string {
  const target = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
    : specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(fromPath), specifier))
      : specifier;
  return target.replace(/\.(?:[cm]?[jt]sx?)$/u, '').replace(/\/index$/u, '');
}

/** Returns one line per violation; an empty list is a clean tree. */
export function scanPlatformSeam(files: readonly SeamFile[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    if (file.path.startsWith('src/')) {
      if (file.path.startsWith(HOST_DIR) || !CODE_FILE.test(file.path) || TEST_FILE.test(file.path)) continue;
      // Scan code only so prose comments explaining why a capability exists (e.g. avoiding double prompts)
      // do not masquerade as platform checks, while identifiers, imports and string/template literals still fire.
      const code = codeOnly(file.text);
      if (TEST_HELPER_PATH.test(file.path) && VITEST_IMPORT.test(code)) continue;
      for (const { label, pattern } of PLATFORM_NAMES) {
        if (pattern.test(code)) violations.push(`${file.path}: names ${label} outside the platform host`);
      }
      if (KIND_COMPARISON.test(code)) violations.push(`${file.path}: compares a host kind; test the capability instead`);
      for (const match of code.matchAll(SRC_IMPORT)) {
        const typeOnly = match[1] !== undefined;
        const specifier = (match[2] ?? match[3])!;
        const target = resolveSrcSpecifier(file.path, specifier);
        if (target === HOST_INTERNALS[0] || (target === CONTRACT && !typeOnly)) {
          violations.push(`${file.path}: imports ${specifier}; feature code reaches the host only through platformHost`);
        }
      }
    } else if (file.path.startsWith('desktop/')) {
      if (/\.(?:tsx|jsx|html|css)$/u.test(file.path)) violations.push(`${file.path}: UI belongs in src/, not desktop/`);
      if (!CODE_FILE.test(file.path)) continue;
      const code = codeOnly(file.text), isShellScript = SHELL_SCRIPTS.some(folder => file.path.startsWith(folder));
      const isInApp = (path: string): boolean => DESK_IN_THE_APP.includes(path.replace(/\.(?:ts|js)$/u, '')), isDeskScript = file.path.startsWith(DESK_SCRIPTS) && !isInApp(file.path);
      for (const match of code.matchAll(IMPORT_SPECIFIER)) {
        const specifier = match[1]!;
        const target = specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(file.path), specifier)) : specifier.replace(/^@\//u, 'src/');
        if (!isShellScript && SHELL_SCRIPTS.some(folder => target.startsWith(folder))) violations.push(`${file.path}: imports ${specifier}; the scripts for the shell are in no build`);
        if (!isShellScript && !isDeskScript && target.startsWith(DESK_SCRIPTS) && !isInApp(target)) violations.push(`${file.path}: imports ${specifier}; of the desk's scripts only ${DESK_IN_THE_APP.join(' and ')} are in the app`);
        if (isShellScript || isDeskScript || target.startsWith(PROGRAM_BOX_PLACE)) continue;
        const reachesSrc = target.startsWith('src/') || specifier.startsWith('@/');
        if (reachesSrc && target.replace(/\.(?:ts|js)$/u, '') !== CONTRACT) {
          violations.push(`${file.path}: imports ${specifier}; desktop/ may import only the bridge contract and ${PROGRAM_BOX_PLACE} from src/`);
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

  it('every section has channels, every channel and event names a section, and the web host offers none of them', () => {
    const sections = new Set<string>(DESKTOP_SECTIONS), hostParts = Object.keys(webPlatformHost);
    const withChannels = new Set<string>();
    for (const [channel, entry] of Object.entries(DESKTOP_CHANNELS)) {
      if (entry.section === null) continue;
      expect(sections.has(entry.section), channel).toBe(true);
      // One section may serve several parts of the host: the key store also answers for `askWay`.
      expect([entry.section, ...hostParts], channel).toContain(channel.split('.')[0]);
      withChannels.add(entry.section);
    }
    expect([...withChannels].sort()).toEqual([...DESKTOP_SECTIONS].sort());
    for (const [event, entry] of Object.entries(DESKTOP_EVENTS)) expect(sections.has(entry.section), event).toBe(true);
    const offered = Object.entries(webPlatformHost).filter(([name, value]) => name !== 'window' && value !== null);
    expect(offered).toEqual([]);
  });

  const clean: SeamFile[] = [
    { path: 'src/main.tsx', text: "import { bootPlatformHost } from './lib/platform/host/platformHost';\nvoid bootPlatformHost(mount);" },
    { path: 'src/lib/platform/host/platformHost.ts', text: "const BRIDGE_GLOBAL = 'gimpshopDesktop';" },
    { path: 'src/ui/FolderButton.tsx', text: 'const folders = getPlatformHost().folders;\nif (folders) folders.pick({});' },
    { path: 'src/assets/LICENSE.txt', text: 'any form of electronic communication' },
    { path: 'src/lib/platform/runFinishNotice.ts', text: "import { getPlatformHost } from '@/lib/platform/host/platformHost';" },
    { path: 'src/ui/FolderList.tsx', text: "import type { DesktopFolderEntry } from '@/lib/platform/host/desktopBridgeContract';" },
    { path: 'src/engine/presets.ts', text: "const KEY = 'gimpshop:customPresets';\nwindow.dispatchEvent(new CustomEvent('gimpshop:open-automation-jobs'));" },
    { path: 'src/lib/platform/runWakeLock.host.test.ts', text: "import { installPlatformHost, webPlatformHost } from './host/platformHost';\ninstallPlatformHost(webPlatformHost);" },
    { path: 'src/lib/platform/unloadGuard.ts', text: '/** Honour quit-sheet events so Electron never double-prompts. */\nexport const ok = true;' },
    { path: 'src/lib/automation/project/jobs/projectMethodTestFixtures.ts', text: "import { vi } from 'vitest';\nimport { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';\nvi.fn(); installPlatformHost(webPlatformHost);" },
    { path: 'desktop/src/ipcRouter.ts', text: "import { parseRequest } from '../../src/lib/platform/host/desktopBridgeContract';\nimport { app } from 'electron';" },
    { path: 'desktop/src/sections/folders.ts', text: "import { DESKTOP_MAX_FILES } from '../../../src/lib/platform/host/desktopBridgeContract.ts';" },
    { path: 'desktop/src/codeBox/worker.ts', text: "import { makeCommands } from '../../../src/lib/automation/programBox/kit/commands';" },
    { path: 'desktop/scripts/askHarness/runWishes.ts', text: "import { writeProgram } from '@/lib/automation/program/writeProgram';" },
    { path: 'desktop/scripts/pydesk/ladder.ts', text: "import { isHard } from '@/lib/automation/askDesk/hardOrEasy';" },
    { path: 'desktop/src/warmPython.ts', text: "import { lockedPython } from '../scripts/pydesk/lockedPython';" },
  ];

  it('passes a clean synthetic list', () => {
    expect(scanPlatformSeam(clean)).toEqual([]);
  });

  it.each([
    ['a feature file naming the bridge global', { path: 'src/ui/Export.tsx', text: 'if (window.gimpshopDesktop) save();' }],
    ['a feature file testing electron', { path: 'src/lib/export/exportFormats.ts', text: 'const x = navigator.userAgent.includes("Electron");' }],
    ['a platform flag', { path: 'src/lib/shell/mode.ts', text: 'export const isDesktop = true;' }],
    ['a kind comparison', { path: 'src/ui/Menu.tsx', text: "if (getPlatformHost().kind === 'desktop') return null;" }],
    ['a reversed kind comparison', { path: 'src/ui/Menu.tsx', text: "if ('web' !== host.kind) return null;" }],
    ['a web host identity test', { path: 'src/ui/Menu.tsx', text: 'if (getPlatformHost() !== webPlatformHost) showDesktopMenu();' }],
    ['a host install outside boot', { path: 'src/ui/Menu.tsx', text: 'installPlatformHost(fakeHost);' }],
    ['a bridge read in feature code', { path: 'src/ui/Menu.tsx', text: 'const bridge = readDesktopBridge();' }],
    ['a desktop origin test', { path: 'src/ui/Menu.tsx', text: "if (location.protocol === 'gimpshop:') showDesktopMenu();" }],
    ['a reversed desktop origin test', { path: 'src/ui/Menu.tsx', text: "const desk = 'gimpshop:' === window.location.protocol;" }],
    ['a desktop origin URL', { path: 'src/ui/Menu.tsx', text: 'const home = `gimpshop://app/`;' }],
    ['the desktop origin constant', { path: 'src/ui/Menu.tsx', text: 'if (location.origin === DESKTOP_APP_ORIGIN) x();' }],
    ['a feature import of the desktop host', { path: 'src/ui/Menu.tsx', text: "import { callDesktop } from '@/lib/platform/host/desktopPlatformHost';" }],
    ['a relative import of the desktop host', { path: 'src/lib/platform/x.ts', text: "import { createDesktopPlatformHost } from './host/desktopPlatformHost.ts';" }],
    ['a lazy import of the desktop host', { path: 'src/ui/Menu.tsx', text: "const m = await import('@/lib/platform/host/desktopPlatformHost');" }],
    ['a runtime import of the contract', { path: 'src/ui/Menu.tsx', text: "import { parseRequest } from '@/lib/platform/host/desktopBridgeContract';" }],
    ['a multi-line runtime import of the contract', { path: 'src/ui/Menu.tsx', text: "import {\n  parseRequest,\n} from '../lib/platform/host/desktopBridgeContract';" }],
    ['a re-export of the contract', { path: 'src/lib/x.ts', text: "export { parseRequest } from './platform/host/desktopBridgeContract';" }],
    ['a production file naming installPlatformHost beside a test', { path: 'src/lib/platform/runWakeLock.ts', text: 'installPlatformHost(fakeHost);' }],
    ['a non-vitest fixture file naming installPlatformHost', { path: 'src/lib/automation/project/jobs/projectMethodTestFixtures.ts', text: 'installPlatformHost(fakeHost);' }],
    ['a type-only vitest fixture file naming installPlatformHost', { path: 'src/lib/automation/project/jobs/projectMethodTestFixtures.ts', text: "import type { Mock } from 'vitest';\ninstallPlatformHost(fakeHost);" }],
    ['a desktop import of src/ui', { path: 'desktop/src/main.ts', text: "import { App } from '../../src/ui/App';" }],
    ['a desktop alias import of src', { path: 'desktop/src/main.ts', text: "import { x } from '@/lib/platform/fsAccess';" }],
    ['a desktop import beside the shared part of the program box', { path: 'desktop/src/codeBox/host.ts', text: "import { writeProgram } from '../../../src/lib/automation/program/writeProgram';" }],
    ['a desktop import that only passes through the shared part', { path: 'desktop/src/codeBox/host.ts', text: "import { x } from '../../../src/lib/automation/programBox/../program/writeProgram';" }],
    ['an import from the app by a build script', { path: 'desktop/scripts/buildBatch.ts', text: "import { x } from '@/lib/automation/program/writeProgram';" }],
    ['the desk\'s runner in the app', { path: 'desktop/src/main.ts', text: "import { goInOneGo } from '../scripts/pydesk/oneGo';" }],
    ['a file of the desk that the app has, and that reaches src', { path: 'desktop/scripts/pydesk/lockedPython.ts', text: "import { x } from '@/lib/export/tiff';" }],
    ['a measuring script in the app', { path: 'desktop/src/main.ts', text: "import { x } from '../scripts/askHarness/runWishes';" }],
    ['a desktop tsx file', { path: 'desktop/x.tsx', text: '' }],
    ['a desktop css file', { path: 'desktop/src/window.css', text: '' }],
  ])('fails on %s', (_label, bad) => {
    expect(scanPlatformSeam([...clean, bad])).toHaveLength(1);
  });
});
