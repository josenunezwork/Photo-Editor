import { expect, it } from 'vitest';
import { loadLegacyLocalMethodCatalog } from '@/lib/automation/generalImage/methodLocalCatalog';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { sampleTestProof } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { verifyMethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng } from '@/lib/automation/generalImage/methodBrandMarks';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { KEEP_SIZE_MIN_FILL } from '@/lib/automation/generalImage/methodRecipeTypes';
import { measureLocalProjectReferenceTone, runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_SIZES, handBuiltMethodVersion, handBuiltSettingsOf, newProjectMethodVersion, withPersonSizeChoice, type HandBuiltMethodSettings } from './projectMethodHandBuilt';

const settings = { name: 'Studio', request: 'Centred product', margin: 0.075, background: '#ffffff', shadow: 'keep' } as const;

function product(): LocalMethodSource {
  const width = 2200, height = 2000;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 130; y < 1870; y++) {
    for (let x = 230; x < 1970; x++) rgba.set([80, 100, 120, 255], (y * width + x) * 4);
  }
  return { width, height, rgba, identity: 'photo', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

it.each([
  ['square-1000', 1000, 1000],
  ['square-1200', 1200, 1200],
  ['square-1600', 1600, 1600],
  ['square-2000', 2000, 2000],
  ['portrait-1600-2000', 1600, 2000],
] as const)('stores %s and runs it at the exact size', async (preset, width, height) => {
  const version = await handBuiltMethodVersion({ ...settings, size: HAND_BUILT_SIZES[preset] });
  const saved = parseStoredGeneralImageMethodVersion(JSON.parse(JSON.stringify(version)))!;
  expect(saved.definition.artifact).toMatchObject({ targetProfile: { width, height } });
  expect(handBuiltSettingsOf(saved)?.size).toEqual({ width, height });
  const result = await runLocalMethod(saved.definition, product());
  expect(result.receipt.failures).toEqual([]);
  expect(result).toMatchObject({ status: 'checks-passed', candidate: { width, height, preview: { width, height } } });
  expect(result.receipt.checks).toEqual(expect.arrayContaining([
    expect.objectContaining({ metric: 'output-size', status: 'pass', value: 0 }),
    expect.objectContaining({ metric: 'subject-fill', status: 'pass' }),
  ]));
}, 20_000);

it('reads a saved version made without a size choice as 1200 × 1200', async () => {
  const version = await handBuiltMethodVersion(settings);
  const saved = parseStoredGeneralImageMethodVersion(JSON.parse(JSON.stringify(version)))!;
  expect(saved.definition.artifact).toMatchObject({ targetProfile: { width: 1200, height: 1200 } });
  expect(handBuiltSettingsOf(saved)?.size).toEqual(HAND_BUILT_DEFAULTS.size);
});

it.each(['keep', 'remove'] as const)('loads old %s looks with the same pixels and catalog-bound proofs', async shadow => {
  const look = await handBuiltMethodVersion({ ...settings, shadow, size: { width: 120, height: 120 } });
  if (look.definition.schema !== 'general-image-method-v6') throw new Error('Expected a project look');
  const { artifact } = look.definition;
  const legacy = await loadLegacyLocalMethodCatalog();
  const legacyArtifact = {
    ...artifact,
    helpers: artifact.helpers.map(helper => ({ ...helper, digest: legacy.helpers.find(identity => identity.op === helper.op)!.digest })),
    checks: artifact.checks.map(check => ({ ...check, digest: legacy.checks.find(identity => identity.metric === check.metric)!.digest })),
  };
  const definition = parseStoredGeneralImageMethodDefinition(JSON.parse(JSON.stringify({ ...look.definition, artifact: legacyArtifact })));
  expect(definition).not.toBeNull();
  expect(await resolveLocalMethodInvocation(definition)).toHaveProperty('method.artifact', legacyArtifact);
  const source = product();
  const currentResult = await runLocalMethod(look.definition, source);
  const legacyResult = await runLocalMethod(definition, source);
  expect(legacyResult.status).toBe('checks-passed');
  expect(legacyResult.receipt.outputPixelDigest).toBe(currentResult.receipt.outputPixelDigest);
  expect(legacyResult.receipt.checks).toEqual(currentResult.receipt.checks);
  const saved = await newProjectMethodVersion(definition!, 'on-device');
  expect(handBuiltSettingsOf(saved)?.shadow).toBe(shadow);
  const { proof, context } = await sampleTestProof(saved, 3, undefined, 3);
  expect(proof.catalogDigest).toBe(legacyResult.receipt.catalogDigest);
  expect(proof.catalogDigest).toBe('0ee48cc351708bfa85d7fff514b05f77bbca8514f27d275f0c93af78d2601a59');
  expect(await verifyMethodSampleProof(saved, proof, context)).toBe(true);
  expect(await resolveLocalMethodInvocation({
    ...definition, artifact: { ...legacyArtifact, targetProfile: { ...legacyArtifact.targetProfile, shadow: 'add' } },
  }).catch(() => null)).toBeNull();
}, 20_000);

it('round-trips a frozen project reference and the add-shadow setting with an identical method digest', async () => {
  const source = product();
  for (let i = 0; i < source.rgba.length; i += 4) source.rgba.set([140, 138, 136], i);
  const referenceTone = await measureLocalProjectReferenceTone('project-ref', source);
  expect(referenceTone).not.toBeNull();
  const original = { ...settings, size: { width: 800, height: 800 }, shadow: 'add' as const, referenceTone: referenceTone! };
  const version = await handBuiltMethodVersion(original);
  const readBack = handBuiltSettingsOf(parseStoredGeneralImageMethodVersion(JSON.parse(JSON.stringify(version)))!)!;
  expect(readBack).toEqual({ ...original, logos: { policy: 'keep' }, maxEnlargement: 1.25 });
  expect((await handBuiltMethodVersion(readBack)).contentDigest).toBe(version.contentDigest);
});

it('checks a padded canvas against its exact custom colour and refuses product enlargement', async () => {
  const source = product();
  const settingsWithColour = { ...settings, background: '#B2C1D0' };
  const padded = await handBuiltMethodVersion({ ...settingsWithColour, size: { width: 2400, height: 800 } });
  expect(handBuiltSettingsOf(padded)).toMatchObject({ background: '#b2c1d0', size: { width: 2400, height: 800 } });
  const result = await runLocalMethod(padded.definition, source);
  expect(result.receipt.failures).toEqual([]);
  expect(result).toMatchObject({ status: 'checks-passed', candidate: { width: 2400, height: 800, background: [178, 193, 208] } });
  if (result.status !== 'checks-passed') throw new Error('Expected a padded result');
  expect(result.candidate.preview.rgba.slice(0, 4)).toEqual(new Uint8Array([178, 193, 208, 255]));
  expect(result.candidate.transform.scale).toBeLessThan(1);
  expect(result.receipt.checks).toContainEqual(expect.objectContaining({ metric: 'background-evenness', status: 'pass' }));

  // Default maxEnlargement is 1.25: 2200x2200 (1.075x) passes, while 2600x2600 (1.27x) is refused.
  // Explicit maxEnlargement: 1 still refuses any enlargement (1.075x).
  const strictTooLarge = await handBuiltMethodVersion({ ...settingsWithColour, size: { width: 2200, height: 2200 }, maxEnlargement: 1 });
  expect(strictTooLarge.definition.artifact).toMatchObject({ maxEnlargement: 1 });
  const strictRefused = await runLocalMethod(strictTooLarge.definition, source);
  expect(strictRefused).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'] } });
  expect(strictRefused).not.toHaveProperty('draft');

  const overCap = await handBuiltMethodVersion({ ...settingsWithColour, size: { width: 2600, height: 2600 } });
  expect(overCap.definition.artifact).toMatchObject({ maxEnlargement: 1.25 });
  const refused = await runLocalMethod(overCap.definition, source);
  expect(refused).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'] } });
  expect(refused).not.toHaveProperty('draft');
}, 20_000);

it('stores keepSizeMinFill in keep-size looks and leaves default looks without it', async () => {
  const defaultLook = await handBuiltMethodVersion(settings);
  expect(defaultLook.definition.schema).toBe('general-image-method-v6');
  if (defaultLook.definition.schema === 'general-image-method-v6') {
    expect(defaultLook.definition.artifact.keepSizeMinFill).toBeUndefined();
  }
  expect(handBuiltSettingsOf(defaultLook)?.keepSizeMinFill).toBeUndefined();

  const keepSizeLook = await handBuiltMethodVersion({ ...settings, whenTooSmall: 'keep-size' });
  expect(keepSizeLook.definition.schema).toBe('general-image-method-v6');
  if (keepSizeLook.definition.schema === 'general-image-method-v6') {
    expect(keepSizeLook.definition.artifact.keepSizeMinFill).toBe(KEEP_SIZE_MIN_FILL);
  }
  expect(handBuiltSettingsOf(keepSizeLook)?.keepSizeMinFill).toBe(KEEP_SIZE_MIN_FILL);

  const customKeepSize = await handBuiltMethodVersion({ ...settings, whenTooSmall: 'keep-size', keepSizeMinFill: 0.65 });
  expect(handBuiltSettingsOf(customKeepSize)?.keepSizeMinFill).toBe(0.65);
});

it('stores approved marginText templates in looks, leaves default looks without them, and rejects legacy leave-out strings', async () => {
  const defaultLook = await handBuiltMethodVersion(settings);
  expect(defaultLook.definition.schema).toBe('general-image-method-v6');
  if (defaultLook.definition.schema === 'general-image-method-v6') {
    expect(defaultLook.definition.artifact.marginText).toBeUndefined();
    expect(parseStoredGeneralImageMethodDefinition({
      ...defaultLook.definition,
      artifact: { ...defaultLook.definition.artifact, marginText: 'leave-out' },
    })).toBeNull();
  }
  expect(handBuiltSettingsOf(defaultLook)?.marginText).toBeUndefined();

  const rgba = new Uint8Array(12 * 10 * 4);
  for (let i = 0; i < 12 * 10; i++) rgba.set([40, 40, 40, 255], i * 4);
  const encoded = await encodeApprovedMarginMarkPng({ width: 12, height: 10, rgba });
  const approved = await buildApprovedMarginTextSetting([encoded]);

  const approvedLook = await handBuiltMethodVersion({ ...settings, marginText: approved });
  expect(approvedLook.definition.schema).toBe('general-image-method-v6');
  if (approvedLook.definition.schema === 'general-image-method-v6') {
    expect(approvedLook.definition.artifact.marginText).toEqual(approved);
  }
  expect(handBuiltSettingsOf(approvedLook)?.marginText).toEqual(approved);
});

it('preserves bound capabilities across handBuiltSettingsOf and handBuiltMethodVersion when editing settings or renaming', async () => {
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const cap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-hold-kits',
    name: 'Hold kits',
    sentence: 'Hold multi-piece hardware kits for review.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }',
    proofDigest: '5'.repeat(64),
  });

  const withCap = await handBuiltMethodVersion({ ...settings, capabilities: [cap] });
  expect(withCap.definition.schema).toBe('general-image-method-v6');
  if (withCap.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  expect(withCap.definition.artifact.capabilities).toEqual([cap]);

  const readBack = handBuiltSettingsOf(withCap);
  expect(readBack?.capabilities).toEqual([cap]);

  // Editing margin / background / name from read-back settings retains the bound capability.
  const edited = await handBuiltMethodVersion({ ...readBack!, name: 'Renamed Studio', margin: 0.12, background: '#f5f5f5' });
  expect(edited.definition.schema).toBe('general-image-method-v6');
  if (edited.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  expect(edited.definition.name).toBe('Renamed Studio');
  expect(edited.definition.artifact.capabilities).toEqual([cap]);
});

/** A 700 px photo whose 640 px product needs about 1.6x to fill a 1200 frame at the default 7.5% margin. */
function smallProduct(): LocalMethodSource {
  const width = 700, height = 700;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 30; y < 670; y++) {
    for (let x = 30; x < 670; x++) rgba.set([80, 100, 120, 255], (y * width + x) * 4);
  }
  return { width, height, rgba, identity: 'small', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

async function engineAuthoredLook() {
  // The engine states its own enlargement limit and leaves the too-small choice to the default (hold).
  const built = await handBuiltMethodVersion({ ...settings, maxEnlargement: 1.25 });
  if (built.definition.schema !== 'general-image-method-v6') throw new Error('expected v6');
  return built.definition;
}

it('leaves an authored Look untouched when the person made no size choice', async () => {
  const authored = await engineAuthoredLook();
  expect(withPersonSizeChoice(authored, {})).toBe(authored);
  const noSizeChoice: HandBuiltMethodSettings = { ...settings };
  expect(withPersonSizeChoice(authored, noSizeChoice)).toBe(authored);
});

it('writes the person’s explicit too-small and enlargement choices over the engine’s own values', async () => {
  const authored = await engineAuthoredLook();
  const chosen = withPersonSizeChoice(authored, { whenTooSmall: 'keep-size', maxEnlargement: 1.5 });
  expect(chosen.artifact).toMatchObject({ whenTooSmall: 'keep-size', maxEnlargement: 1.5, keepSizeMinFill: KEEP_SIZE_MIN_FILL });
  expect(withPersonSizeChoice({ ...authored, artifact: { ...authored.artifact, whenTooSmall: 'keep-size', keepSizeMinFill: 0.7 } },
    { whenTooSmall: 'needs-check' }).artifact).toMatchObject({ whenTooSmall: 'needs-check', maxEnlargement: 1.25 });
  // The saved Look records the choice.
  const version = await newProjectMethodVersion(chosen, 'test-model');
  const saved = parseStoredGeneralImageMethodVersion(JSON.parse(JSON.stringify(version)))!;
  expect(saved.definition.artifact).toMatchObject({ whenTooSmall: 'keep-size', maxEnlargement: 1.5, keepSizeMinFill: KEEP_SIZE_MIN_FILL });
  expect(handBuiltSettingsOf(saved)).toMatchObject({ whenTooSmall: 'keep-size', maxEnlargement: 1.5 });
});

it('holds a too-small sample under the engine’s Look and writes it at its own size once the person allows smaller', async () => {
  const authored = await engineAuthoredLook();
  const held = await runLocalMethod(authored, smallProduct());
  expect(held).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'] } });
  // Raising the limit alone (1.5x) is still short of the ~1.6x this product needs.
  const raised = await runLocalMethod(withPersonSizeChoice(authored, { maxEnlargement: 1.5 }), smallProduct());
  expect(raised.receipt.failures).toEqual(['source-enlargement-required']);
  const written = await runLocalMethod(withPersonSizeChoice(authored, { whenTooSmall: 'keep-size', maxEnlargement: 1.5 }), smallProduct());
  expect(written.receipt.failures).toEqual([]);
  expect(written).toMatchObject({ status: 'checks-passed', candidate: { width: 1200, height: 1200, transform: { scale: 1 } },
    receipt: { derived: { marginAdjusted: true, enlargement: 1 } } });
}, 20_000);
