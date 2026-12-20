import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { createMethodFile } from './methodCreate';
import { STALE_METHOD_FILE } from './methodSubjectAdmission';
import { upgradeMethodFile } from './methodUpgrade';

const exec = promisify(execFile);
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'method-upgrade-'));
  roots.push(root);
  return root;
}

function opaqueProductPng() {
  const width = 1200;
  const height = 1000;
  const data = new Uint8Array(width * height * 4).fill(250);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (x >= 200 && x < 1000 && y >= 100 && y < 900) {
        data.fill(170, o, o + 3);
      }
      data[o + 3] = 255;
    }
  }
  return encodeRgba8Png({ width, height, data });
}

it('refreshes stale helper and check digests into a runnable look while preserving settings', async () => {
  const root = await makeRoot();
  const original = join(root, 'original.look.json');
  const stale = join(root, 'stale.look.json');
  const upgraded = join(root, 'upgraded.look.json');

  await createMethodFile({
    file: original,
    name: 'Shop studio',
    size: '1000x1000',
    margin: '0.12',
    background: '#f4f2ee',
    shadow: 'remove',
    maxEnlargement: '1.5',
    whenTooSmall: 'keep-size',
    keepSizeMinFill: '0.65',
    removeLogo: true,
  });

  const parsed = JSON.parse(await readFile(original, 'utf8'));
  parsed.artifact.helpers[0].digest = '0'.repeat(64);
  parsed.artifact.checks[0].digest = 'f'.repeat(64);
  parsed.artifact.helpers.find((h: { op: string }) => h.op === 'frame-subject').edgeClipped = 'anchor-flush';
  await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

  await expect(resolveLocalMethodInvocation(JSON.parse(await readFile(stale, 'utf8')))).rejects.toThrow('local-capability-mismatch');

  const result = await upgradeMethodFile({ input: stale, out: upgraded });
  expect(result.changed).toBe(true);
  expect(result.file).toBe(upgraded);
  expect(result.previousDigest).not.toBe(result.methodDigest);

  const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(upgraded, 'utf8')));
  expect(invocation.methodDigest).toBe(result.methodDigest);
  expect(invocation.parameters).toEqual({ margin: 0.12 });
  expect(invocation.method.artifact).toMatchObject({
    targetProfile: { width: 1000, height: 1000, background: '#f4f2ee', shadow: 'remove' },
    maxEnlargement: 1.5,
    whenTooSmall: 'keep-size',
    keepSizeMinFill: 0.65,
    logos: { policy: 'remove' },
  });
  expect(invocation.method.artifact.helpers.find(h => h.op === 'frame-subject')).toMatchObject({
    edgeClipped: 'anchor-flush',
  });
});

it('reports changed: false when upgrading an already-current look', async () => {
  const root = await makeRoot();
  const current = join(root, 'current.look.json');
  const out = join(root, 'copy.look.json');
  await createMethodFile({ file: current, name: 'Current', size: '1000x1000', removeLogo: false });
  const result = await upgradeMethodFile({ input: current, out });
  expect(result.changed).toBe(false);
  expect(result.previousDigest).toBe(result.methodDigest);
});

it('refuses reference-tone looks, stale capability bindings, older schemas, and existing outputs without writing', async () => {
  const root = await makeRoot();
  const refPhoto = join(root, 'ref.png');
  const refLook = join(root, 'ref.look.json');
  await writeFile(refPhoto, opaqueProductPng());
  await createMethodFile({ file: refLook, name: 'Ref', size: '1000x1000', removeLogo: false, referencePhoto: refPhoto });

  const refOut = join(root, 'ref-out.look.json');
  await expect(upgradeMethodFile({ input: refLook, out: refOut })).rejects.toThrow(/reference tone.*--reference-photo/i);
  await expect(access(refOut)).rejects.toMatchObject({ code: 'ENOENT' });

  const oldLook = join(root, 'old.look.json');
  const oldOut = join(root, 'old-out.look.json');
  await writeFile(oldLook, JSON.stringify({ schema: 'general-image-method-v5' }));
  await expect(upgradeMethodFile({ input: oldLook, out: oldOut })).rejects.toThrow(/older look \(general-image-method-v5\)/i);
  await expect(access(oldOut)).rejects.toMatchObject({ code: 'ENOENT' });

  const recorded = join(root, 'rec.json');
  const recOut = join(root, 'rec-out.look.json');
  await writeFile(recorded, JSON.stringify({ schema: 'recorded-automation-v1' }));
  await expect(upgradeMethodFile({ input: recorded, out: recOut })).rejects.toThrow(/recorded automation/i);
  await expect(access(recOut)).rejects.toMatchObject({ code: 'ENOENT' });

  // Stale custom capability binding cannot be silently dropped or refreshed.
  const base = join(root, 'base.look.json');
  await createMethodFile({ file: base, name: 'Cap', size: '1000x1000', removeLogo: false });
  const withStaleCap = JSON.parse(await readFile(base, 'utf8'));
  withStaleCap.artifact.capabilities = [{
    capabilityId: 'cap-verdict',
    name: 'Verdict check',
    sentence: 'Check corner.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: '0'.repeat(64),
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits: { maxCodeBytes: 4096, maxMemoryBytes: 4 * 1024 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
    source: 'return { ok: true };',
    sourceDigest: 'a'.repeat(64),
    proofDigest: 'b'.repeat(64),
    contentDigest: 'c'.repeat(64),
  }];
  const capFile = join(root, 'cap.look.json');
  const capOut = join(root, 'cap-out.look.json');
  await writeFile(capFile, JSON.stringify(withStaleCap, null, 2) + '\n');
  await expect(upgradeMethodFile({ input: capFile, out: capOut })).rejects.toThrow(/cannot be upgraded automatically/i);
  await expect(access(capOut)).rejects.toMatchObject({ code: 'ENOENT' });

  // Refuses existing output, non-.look.json extension, symlinks, and held-out paths.
  await expect(upgradeMethodFile({ input: base, out: base })).rejects.toThrow(/existing files are not overwritten/i);
  await expect(upgradeMethodFile({ input: base, out: join(root, 'out.json') })).rejects.toThrow(/\.look\.json/);
  await expect(upgradeMethodFile({ input: base, out: join(root, 'heldout.look.json') })).rejects.toThrow(/held-out/i);
  const link = join(root, 'alias.look.json');
  await symlink(base, link);
  await expect(upgradeMethodFile({ input: link, out: join(root, 'link-out.look.json') })).rejects.toThrow();
});

it('exposes method upgrade on the CLI and names it in STALE_METHOD_FILE', async () => {
  expect(STALE_METHOD_FILE).toContain('npm --silent run method -- upgrade --in OLD.look.json --out NEW.look.json');
  const root = await makeRoot();
  const base = join(root, 'base.look.json');
  const stale = join(root, 'stale.look.json');
  const upgraded = join(root, 'upgraded.look.json');
  await createMethodFile({ file: base, name: 'CLI upgrade', size: '1000x1000', removeLogo: false });
  const parsed = JSON.parse(await readFile(base, 'utf8'));
  parsed.artifact.helpers[0].digest = '0'.repeat(64);
  await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

  const { stdout, stderr } = await exec(process.execPath, [
    'node_modules/vite-node/vite-node.mjs', 'scripts/method.ts',
    'upgrade', '--in', stale, '--out', upgraded,
  ]);
  expect(stderr).toBe('');
  const summary = JSON.parse(stdout);
  expect(summary).toMatchObject({ type: 'upgraded-look', file: upgraded, changed: true });
  const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(upgraded, 'utf8')));
  expect(invocation.methodDigest).toBe(summary.methodDigest);
}, 60_000);

it('rebuilds a hand-built look when a helper revision changes', async () => {
  const root = await makeRoot();
  const original = join(root, 'original.look.json');
  const stale = join(root, 'stale-rev.look.json');
  const upgraded = join(root, 'rebuilt.look.json');
  await createMethodFile({
    file: original,
    name: 'Revision rebuild',
    size: '1200x1200',
    margin: '0.1',
    background: '#ffffff',
    shadow: 'keep',
    removeLogo: true,
  });
  const parsed = JSON.parse(await readFile(original, 'utf8'));
  parsed.artifact.helpers[0].revision = 'subject-evidence-v0';
  await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

  const result = await upgradeMethodFile({ input: stale, out: upgraded });
  expect(result.changed).toBe(true);
  const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(upgraded, 'utf8')));
  expect(invocation.methodDigest).toBe(result.methodDigest);
  expect(invocation.method.artifact.logos).toEqual({ policy: 'remove' });
});

it('refuses a rebuild that would change a setting the hand-built form cannot carry', async () => {
  const root = await makeRoot();
  const original = join(root, 'original.look.json');
  const stale = join(root, 'stale-tuned.look.json');
  const out = join(root, 'tuned-out.look.json');
  await createMethodFile({ file: original, name: 'Tuned', size: '1200x1200', removeLogo: false });
  const parsed = JSON.parse(await readFile(original, 'utf8'));
  parsed.artifact.helpers[0].revision = 'subject-evidence-v0';
  const fill = parsed.artifact.checks.find((c: { metric: string }) => c.metric === 'subject-fill');
  fill.tolerance = 0.06;
  await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

  await expect(upgradeMethodFile({ input: stale, out })).rejects.toThrow(/cannot be upgraded automatically/i);
  await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
});
