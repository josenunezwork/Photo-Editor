import { expect, it } from 'vitest';
import { buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng } from '@/lib/automation/generalImage/methodBrandMarks';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { KEEP_SIZE_MIN_FILL } from '@/lib/automation/generalImage/methodRecipeTypes';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_SIZES, handBuiltMethodVersion, handBuiltSettingsOf } from './projectMethodHandBuilt';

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
