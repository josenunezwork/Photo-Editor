import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { load } from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildPhotosPicker, findSwiftc, pickerCompileArgs, PICKER_NAME } from './buildPhotosPicker.mjs';

type Run = (command: string, args: readonly string[]) => { status: number | null; stdout: string };

let dir = '';
beforeEach(() => { dir = mkdtempSync(nodePath.join(tmpdir(), 'photos-picker-build-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function recorder(answers: Record<string, { status: number | null; stdout: string }>) {
  const calls = [] as Array<{ command: string; args: readonly string[] }>;
  const run: Run = (command, args) => {
    calls.push({ command, args });
    const answer = answers[command] ?? { status: 0, stdout: '' };
    if (answer.status === 0 && args.includes('-o')) writeFileSync(args[args.indexOf('-o') + 1]!, 'binary');
    return answer;
  };
  return { calls, run };
}

const TOOLS = {
  '/usr/bin/xcode-select': { status: 0, stdout: '/Library/Developer/CommandLineTools\n' },
  '/usr/bin/xcrun': { status: 0, stdout: '/Library/Developer/CommandLineTools/usr/bin/swiftc\n' },
};

describe('buildPhotosPicker', () => {
  it('skips without swiftc: no compile, no helper, the output folder still exists', () => {
    const outDir = nodePath.join(dir, 'out');
    const { calls, run } = recorder({ '/usr/bin/xcode-select': { status: 2, stdout: '' } });
    const outcome = buildPhotosPicker({ desktopDir: dir, outDir, run, platform: 'darwin' });
    expect(outcome).toEqual({ built: false, reason: 'no-swiftc' });
    expect(calls.map(c => c.command)).toEqual(['/usr/bin/xcode-select']);
    expect(existsSync(outDir)).toBe(true);
    expect(existsSync(nodePath.join(outDir, PICKER_NAME))).toBe(false);
  });

  it('never calls the swiftc shim before xcode-select says the tools are there', () => {
    const { calls, run } = recorder({ '/usr/bin/xcode-select': { status: 0, stdout: '' } });
    expect(findSwiftc(run, 'darwin')).toBeNull();
    expect(calls.some(c => c.command.endsWith('swiftc'))).toBe(false);
    expect(findSwiftc(recorder(TOOLS).run, 'linux')).toBeNull();
  });

  it('compiles with the pinned argument array into the output folder', () => {
    const outDir = nodePath.join(dir, 'out');
    const { calls, run } = recorder(TOOLS);
    const outcome = buildPhotosPicker({ desktopDir: '/d', outDir, run, platform: 'darwin' });
    const output = nodePath.join(outDir, PICKER_NAME);
    expect(outcome).toEqual({ built: true, output });
    expect(calls.at(-1)).toEqual({
      command: '/Library/Developer/CommandLineTools/usr/bin/swiftc',
      args: ['-O', '-target', 'arm64-apple-macos13.0', '-framework', 'AppKit', '-framework', 'PhotosUI', '-o', output, '/d/native/photosPicker.swift'],
    });
    expect(pickerCompileArgs('/s', '/o')).toContain('PhotosUI');
  });

  it('a compile failure removes a stale helper and skips, or fails under strict', () => {
    const outDir = nodePath.join(dir, 'out');
    const swiftc = TOOLS['/usr/bin/xcrun'].stdout.trim();
    const failing = { ...TOOLS, [swiftc]: { status: 1, stdout: '' } };
    buildPhotosPicker({ desktopDir: '/d', outDir, run: recorder(TOOLS).run, platform: 'darwin' });
    expect(existsSync(nodePath.join(outDir, PICKER_NAME))).toBe(true);
    expect(buildPhotosPicker({ desktopDir: '/d', outDir, run: recorder(failing).run, platform: 'darwin' })).toEqual({ built: false, reason: 'compile-failed' });
    expect(existsSync(nodePath.join(outDir, PICKER_NAME))).toBe(false);
    expect(buildPhotosPicker({ desktopDir: '/d', outDir, run: recorder(failing).run, platform: 'darwin', strict: true }).fatal).toBe(true);
  });
});

describe('photosPicker.swift stays read-only', () => {
  const source = readFileSync(nodePath.resolve(import.meta.dirname, '../native/photosPicker.swift'), 'utf8');

  it('uses the system picker and no PhotoKit write API', () => {
    expect(source).toContain('PHPickerViewController');
    expect(source).toContain('preferredAssetRepresentationMode = .current');
    for (const write of ['performChanges', 'PHAssetChangeRequest', 'PHAssetCreationRequest', 'PHAssetCollectionChangeRequest', 'removeItem', 'PHPhotoLibrary.shared']) {
      expect(source).not.toContain(write);
    }
  });
});

describe('electron-builder.yml carries the helper and the usage sentence', () => {
  const config = load(readFileSync(nodePath.resolve(import.meta.dirname, '../electron-builder.yml'), 'utf8')) as {
    extraResources: Array<{ from: string; to: string }>;
    mac: { extendInfo?: Record<string, unknown> };
  };

  it('copies the built helper folder to Resources/native', () => {
    expect(config.extraResources).toContainEqual({ from: '../.tmp/desktop-native', to: 'native' });
  });

  it('declares one plain NSPhotoLibraryUsageDescription sentence', () => {
    const sentence = config.mac.extendInfo?.NSPhotoLibraryUsageDescription;
    expect(typeof sentence).toBe('string');
    expect(String(sentence)).toMatch(/^[A-Z][^.]*\.$/);
  });
});
