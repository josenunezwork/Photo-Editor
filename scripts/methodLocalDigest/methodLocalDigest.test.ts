import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET } from '@/lib/automation/generalImage/methodJsonBudgets';
import type * as Catalog from '@/lib/automation/generalImage/methodLocalCatalog';
import type * as Compatibility from '@/lib/automation/generalImage/methodLocalCompatibility';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { baselineManifest, fingerprintText, FINGERPRINTS_FILE, settleImplementationDigest } from './methodLocalDigest';

/** The single digest every saved Look, proof and prepared photo carried before the split. */
const BEFORE_SPLIT = 'ef0ef382e9a6c59a230786efa11e31ea5629392a9b73bf16d8e96340a84e7ad7';
const CUTOUT = 'src/lib/marketplace/plainBackgroundCutout.ts';
const TONE = 'src/lib/automation/agent/creativePartner/treatmentMapping.ts';
const RAW = 'src/lib/image/rawImageDecode.ts';
const RENDERER = 'src/lib/automation/generalImage/roleProgram.ts';
const COMMAND_LINE = 'scripts/catalogue/localMethod.ts';
const ROLE = 'src/lib/automation/generalImage/catalogueLayerRunner.ts';
const FILES = [CUTOUT, TONE, RAW, RENDERER, COMMAND_LINE, ROLE];
const GENERAL_IMAGE = 'src/lib/automation/generalImage';
const CATALOG = `${GENERAL_IMAGE}/methodLocalCatalog.ts`;

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function put(root: string, file: string, text: string) {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}
const declare = (root: string, kind: string, files: readonly string[], lane = 'lane') =>
  put(root, `scripts/methodLocalDigest/entries/declare/${lane}.json`, JSON.stringify({ lane, files, kind, reason: 'test' }));

/** A tree at the split: covered files with stand-in contents, and the editor's own catalog code. */
async function tree() {
  // Inside the repository, so the test runner can load the copied editor code.
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/look-fingerprints-'));
  roots.push(root);
  for (const file of FILES) await put(root, file, `${file} v1`);
  await put(root, FINGERPRINTS_FILE, fingerprintText(await baselineManifest(root, FILES, BEFORE_SPLIT)));
  for (const name of ['methodLocalCatalog.ts', 'methodLocalCompatibility.ts']) {
    // The real digests may have moved since the split; this tree starts at it. Imports of unchanged modules stay the real ones.
    const source = (await readFile(join(GENERAL_IMAGE, name), 'utf8'))
      .replace(/(const LOCAL_METHOD_\w+_DIGEST: string = ')[0-9a-f]{64}/g, `$1${BEFORE_SPLIT}`)
      .replace(/from '\.\/(?!methodLocalCatalog')/g, `from '@/lib/automation/generalImage/`);
    await put(root, `${GENERAL_IMAGE}/${name}`, source);
  }
  return root;
}

async function land(root: string) {
  const result = await settleImplementationDigest(root, FILES, { write: true });
  if (result.status === 'refused') throw new Error(result.reason);
  return result;
}

/** Edits a covered file, declares the change and lands it. */
async function edit(root: string, file: string, text: string, kind = 'identity-change') {
  await put(root, file, text);
  await declare(root, kind, [file]);
  return land(root);
}

let copies = 0;
/** The editor built from this tree: whether it still accepts a Look, and the digest a proof of that Look must carry. */
async function editor(root: string) {
  // A module is loaded once per path, so each build of the tree gets its own.
  const build = join(root, `build-${copies++}`);
  await cp(join(root, GENERAL_IMAGE), build, { recursive: true });
  const compatibility = await import(/* @vite-ignore */ join(build, 'methodLocalCompatibility.ts')) as typeof Compatibility;
  const catalog = await import(/* @vite-ignore */ join(build, 'methodLocalCatalog.ts')) as typeof Catalog;
  const installed = await compatibility.installedLocalMethodCatalog();
  return {
    catalog,
    accepts: (artifact: unknown) => compatibility.localMethodCapabilitiesMatch(artifact, installed),
    proofDigest: async (artifact: unknown) => {
      const bound = await compatibility.localMethodCatalogForArtifact(artifact);
      return bound && sha256Text(json(bound));
    },
  };
}
const json = (value: unknown) => canonicalStableJson(value, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET);

/** A Look as the editor stored it before the split, and the catalog digest its proof recorded then. */
async function storedLook(implementationDigest = BEFORE_SPLIT) {
  const { definition } = await sampleTestVersion();
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  const { localMethodCatalog, LOCAL_METHOD_HELPER_DESCRIPTIONS, LOCAL_METHOD_CHECK_DESCRIPTIONS } = await import('@/lib/automation/generalImage/methodLocalCatalog');
  const descriptions: Record<string, string> = { ...LOCAL_METHOD_HELPER_DESCRIPTIONS, ...LOCAL_METHOD_CHECK_DESCRIPTIONS };
  const bind = async <T extends { op: string } | { metric: string }>(step: T) => {
    const name = 'op' in step ? step.op : step.metric;
    return { ...step, revision: `${name}-v1`, digest: await sha256Text(json({ revision: `${name}-v1`, semantics: descriptions[name], implementationDigest, runner: 'local-method-runner-v1' })) };
  };
  const { artifact } = definition;
  const catalog = await localMethodCatalog();
  const whole = { ...catalog, helpers: await Promise.all(catalog.helpers.map(bind)), checks: await Promise.all(catalog.checks.map(bind)) };
  const helpers = await Promise.all(artifact.helpers.map(bind)), checks = await Promise.all(artifact.checks.map(bind));
  const referenceTone = whole.helpers.find(step => step.op === 'reference-tone')!;
  return {
    look: { ...artifact, helpers, checks },
    toneLook: { ...artifact, helpers: [...helpers, referenceTone], checks },
    proofDigest: await sha256Text(json(whole)),
  };
}

it('keeps a Look saved before the split, and its proof, valid through edits to code it does not run', async () => {
  const root = await tree();
  const { look, toneLook, proofDigest } = await storedLook();
  const before = await editor(root);
  expect(before.accepts(look)).toBe(true);
  expect(await before.proofDigest(look)).toBe(proofDigest);

  await edit(root, ROLE, 'role v2');
  await edit(root, TONE, 'tone v2');
  const after = await editor(root);
  expect(after.accepts(look)).toBe(true);
  expect(await after.proofDigest(look)).toBe(proofDigest);
  // The Look with a reference-tone step does run the edited tone code.
  expect(after.accepts(toneLook)).toBe(false);
  expect(await after.proofDigest(toneLook)).toBeNull();
});

it('stales a Look when photo reading or its command-line host changes, and accepts it again after a revert', async () => {
  const root = await tree();
  const { look } = await storedLook();
  // A Look file does not say which photo formats or host it is for, so a change to any of them must reach it.
  for (const file of [RAW, RENDERER, COMMAND_LINE]) {
    await edit(root, file, 'v2');
    expect((await editor(root)).accepts(look), file).toBe(false);
    await put(root, file, `${file} v1`);
    await land(root);
    expect((await editor(root)).accepts(look), file).toBe(true);
  }
});

it('stales a Look when code it runs changes, and an exact revert accepts it again without a declaration', async () => {
  const root = await tree();
  const { look, proofDigest } = await storedLook();
  await edit(root, CUTOUT, 'cutout v2');
  const changed = await editor(root);
  expect(changed.accepts(look)).toBe(false);
  expect(await changed.proofDigest(look)).toBeNull();

  await put(root, CUTOUT, `${CUTOUT} v1`);
  await land(root);
  const reverted = await editor(root);
  expect(reverted.accepts(look)).toBe(true);
  expect(await reverted.proofDigest(look)).toBe(proofDigest);

  // The same content again is the same code: a Look proven on it is accepted too.
  await put(root, CUTOUT, 'cutout v2');
  await land(root);
  expect((await (await editor(root)).catalog.localMethodIdentity('frame-subject')).digest)
    .toBe((await changed.catalog.localMethodIdentity('frame-subject')).digest);
});

it('keeps the proof of a Look made after the split valid when code it does not run changes', async () => {
  const root = await tree();
  await edit(root, CUTOUT, 'cutout v2');
  const made = await editor(root);
  const { look: old } = await storedLook();
  const look = { ...old,
    helpers: await Promise.all(old.helpers.map(async step => ({ ...step, ...await made.catalog.localMethodIdentity(step.op) }))),
    checks: await Promise.all(old.checks.map(async step => ({ ...step, ...await made.catalog.localMethodIdentity(step.metric) }))) };
  const proofDigest = await made.proofDigest(look);
  expect(proofDigest).not.toBeNull();
  await edit(root, TONE, 'tone v2');
  const after = await editor(root);
  expect(after.accepts(look)).toBe(true);
  expect(await after.proofDigest(look)).toBe(proofDigest);
});

it('moves nothing for content declared equivalent, and remembers it across a revert', async () => {
  const root = await tree();
  const { look } = await storedLook();
  expect(await edit(root, CUTOUT, 'cutout tidied', 'equivalent')).toMatchObject({ movedParts: [] });
  await edit(root, CUTOUT, 'cutout v2');
  await put(root, CUTOUT, 'cutout tidied');
  await land(root);
  expect((await editor(root)).accepts(look)).toBe(true);
});

it('refuses a covered change nobody declared, and a manifest that landing did not write', async () => {
  const root = await tree();
  const base = await readFile(join(root, FINGERPRINTS_FILE), 'utf8');
  await put(root, CUTOUT, 'cutout v2');
  // maingate reads this line to declare the files of an automatic revert.
  expect(await settleImplementationDigest(root, FILES, { write: false })).toMatchObject({
    status: 'refused', reason: expect.stringContaining(`covered files changed without a declaration in scripts/methodLocalDigest/entries/declare/: ${CUTOUT} (edited)`),
  });
  // A lane that writes its own bytes in as known content.
  const forged = await baselineManifest(root, FILES, BEFORE_SPLIT);
  await put(root, FINGERPRINTS_FILE, fingerprintText(forged));
  expect(await settleImplementationDigest(root, FILES, { write: false, bases: [base] })).toMatchObject({ status: 'refused', reason: expect.stringContaining('merge-base') });

  await put(root, FINGERPRINTS_FILE, base);
  await declare(root, 'identity-change', [CUTOUT]);
  await land(root);
  expect(await settleImplementationDigest(root, FILES, { write: false, bases: [base] })).toEqual({ status: 'unchanged' });
  expect(await readFile(join(root, CATALOG), 'utf8')).toContain(`SPLIT_BASELINE_DIGEST = '${BEFORE_SPLIT}'`);
});
