import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, rm, symlink, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

interface Capture {
  descriptor: { fingerprint: string } | null;
  observed: { fingerprint: string; source: string; dependencies: string };
  reason: string | null;
  unchanged(): Promise<void>;
}
interface Installation {
  SOURCE_DIRECTORIES: string[]; SOURCE_FILES: string[]; PACKAGES: string[];
  captureInstallation(root: string): Promise<Capture>;
}
const modulePath = './installation.mjs';
const evidence = process.env.CAMPAIGN_INSTALL_TEST_ROOT;

describe.skipIf(!evidence || process.platform !== 'darwin' || process.arch !== 'arm64')('real bounded installation capture', () => {
  it('keeps script-only edits stable while binding actual files, resolution and lifecycle effects', async () => {
    const manifest = await import(modulePath) as Installation;
    const root = await mkdtemp(join(evidence!, 'installation-test-'));
    for (const name of [...manifest.SOURCE_DIRECTORIES, ...manifest.SOURCE_FILES, 'package.json', 'package-lock.json',
      ...manifest.PACKAGES.map(name => `node_modules/${name}`)]) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      execFileSync('/bin/cp', ['-Rc', join(process.cwd(), name), join(root, name)]);
    }
    const packagePath = join(root, 'package.json'), originalBytes = await readFile(packagePath);
    const original = JSON.parse(originalBytes.toString()) as { scripts: Record<string, string>; [key: string]: unknown };
    const first = await manifest.captureInstallation(root);
    await writeFile(join(root, 'scripts/campaignEditions/core/installation-lock.json'), JSON.stringify({ version: 1, fingerprint: first.observed.fingerprint }, null, 2) + '\n');
    const initial = await manifest.captureInstallation(root);
    expect(initial.descriptor?.fingerprint).toBe(first.observed.fingerprint);
    const receipts: unknown[] = [{ change: 'baseline', observed: initial.observed }];
    const changed = structuredClone(original);
    for (const [key, command] of [['future:one', 'node one.mjs'], ['future:two', 'node two.mjs'],
      ['future:one', 'echo modified'], ['retail:tickets', null], ['future:two', null]] as const) {
      if (command === null) delete changed.scripts[key]; else changed.scripts[key] = command;
      await writeFile(packagePath, JSON.stringify(changed, null, 2) + '\n');
      const current = await manifest.captureInstallation(root);
      expect(current.descriptor?.fingerprint).toBe(initial.observed.fingerprint);
      await current.unchanged(); receipts.push({ change: [key, command], observed: current.observed });
    }
    await expect(initial.unchanged()).rejects.toThrow('producer-changed');
    for (const [key, value] of [['type', 'commonjs'], ['imports', { '#changed': './changed.mjs' }],
      ['exports', { '.': './changed.mjs' }], ['dependencies', { changed: '1.0.0' }], ['unknownFutureField', 'changed']] as const) {
      await writeFile(packagePath, JSON.stringify({ ...original, [key]: value }));
      const current = await manifest.captureInstallation(root);
      expect(current.descriptor).toBeNull(); expect(current.observed.dependencies).not.toBe(initial.observed.dependencies);
      receipts.push({ change: key, observed: current.observed, reason: current.reason });
    }
    for (const key of ['campaign:editions', 'precampaign:editions', 'postcampaign:editions']) {
      await writeFile(packagePath, JSON.stringify({ ...original, scripts: { ...original.scripts, [key]: 'echo effect' } }));
      await expect(manifest.captureInstallation(root)).rejects.toThrow('producer-dispatch-refused');
    }
    await writeFile(packagePath, originalBytes);
    const orderedDependencies = [];
    for (const conditions of [{ node: './first.mjs', default: './second.mjs' }, { default: './second.mjs', node: './first.mjs' }]) {
      await writeFile(packagePath, JSON.stringify({ ...original, imports: { '#conditional': conditions } }));
      const current = await manifest.captureInstallation(root);
      expect(current.descriptor).toBeNull(); orderedDependencies.push(current.observed.dependencies);
    }
    expect(orderedDependencies[0]).not.toBe(orderedDependencies[1]);
    await writeFile(packagePath, originalBytes);
    for (const [name, content] of [['scripts/package.json', '{"type":"commonjs"}'], ['src/lib/dimensions.js', 'export const changed = true;']]) {
      await writeFile(join(root, name!), content!);
      await expect(manifest.captureInstallation(root)).rejects.toThrow('producer-resolution-override');
      await rm(join(root, name!));
    }
    await mkdir(join(root, 'scripts/node_modules'));
    await expect(manifest.captureInstallation(root)).rejects.toThrow('producer-resolution-override');
    await rm(join(root, 'scripts/node_modules'), { recursive: true });
    for (const name of ['scripts/campaignEditions/core/proof.ts', 'package-lock.json', 'node_modules/pngjs/lib/png.js']) {
      const path = join(root, name), bytes = await readFile(path);
      await writeFile(path, Buffer.concat([bytes, Buffer.from('\n')]));
      const current = await manifest.captureInstallation(root);
      expect(current.descriptor).toBeNull(); receipts.push({ change: name, observed: current.observed });
      await writeFile(path, bytes);
    }
    const beforeScope = await manifest.captureInstallation(root);
    await writeFile(join(root, 'scripts/package.json'), '{}');
    await expect(beforeScope.unchanged()).rejects.toThrow('producer-resolution-changed');
    await rm(join(root, 'scripts/package.json'));
    await rm(packagePath); await symlink(join(process.cwd(), 'package.json'), packagePath);
    await expect(manifest.captureInstallation(root)).rejects.toThrow('producer-file-refused');
    await rm(packagePath); await writeFile(packagePath, originalBytes);
    const scoped = join(root, 'node_modules/@types'), moved = join(root, 'redirected-types');
    const beforeRedirect = await manifest.captureInstallation(root);
    await rename(scoped, moved); await symlink(moved, scoped);
    await expect(beforeRedirect.unchanged()).rejects.toThrow('producer-resolution-link');
    await expect(manifest.captureInstallation(root)).rejects.toThrow('producer-resolution-link');
    await rm(scoped); await rename(moved, scoped);
    await writeFile(packagePath, JSON.stringify({ ...original, scripts: { ...original.scripts,
      'future:alias': original.scripts['campaign:editions'], 'postfuture:alias': 'echo unintended-hook' } }));
    const alias = spawnSync('npm', ['run', 'future:alias', '--', 'prepare'], { cwd: root, encoding: 'utf8',
      env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}` }, timeout: 30000 });
    expect(alias.status).toBe(1); expect(alias.stderr).toContain('producer-npm-dispatch-refused');
    expect(alias.stdout).not.toContain('unintended-hook');
    await writeFile(packagePath, originalBytes);
    await writeFile(join(root, 'capture-evidence.json'), JSON.stringify({ node: process.version, execPath: process.execPath, receipts }, null, 2) + '\n');
  }, 120000);
});
