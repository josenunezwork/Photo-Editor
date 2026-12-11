import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { nameTemplateIsConstant, NAME_TEMPLATE_TOKENS, parseNameTemplate } from './batchExportNameTemplate';
import type { NamedExportSubject } from './batchExportNames';
import {
  batchExportTemplateValueGap,
  planConfiguredBatchExportNames,
  type BatchExportNameTokenValues,
} from './batchExportNamePlanner';
import {
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  type BatchExportNamingPattern,
  type BatchExportSettings,
} from './batchExportSettings';

const shop: NamedExportSubject[] = [
  { id: 'a', title: 'Front shot.png', product: { sku: 'SKU-01', imagePosition: 1 } },
  { id: 'b', title: 'Back shot.png', product: { sku: 'SKU-01', imagePosition: 2 } },
  { id: 'c', title: 'Lamp.jpg', product: { handle: 'desk-lamp' } },
  { id: 'd', title: 'No code.jpg' },
];

const sizes = new Map([
  ['a', { width: 1600, height: 1200 }],
  ['b', { width: 1600, height: 1200 }],
  ['c', { width: 900, height: 1600 }],
  ['d', { width: 640, height: 480 }],
]);
const values: BatchExportNameTokenValues = { look: 'Clean White', outputSizes: sizes };

function templateSettings(nameTemplate: string, extra: Partial<BatchExportSettings> = {}): BatchExportSettings {
  const settings = normalizeBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, ...extra, namingPattern: 'template', nameTemplate });
  expect(settings.nameTemplate).toBe(nameTemplate);
  return settings;
}

function plan(nameTemplate: string, tokenValues: BatchExportNameTokenValues | undefined = values, subjects = shop) {
  return planConfiguredBatchExportNames(subjects, 'Spring', templateSettings(nameTemplate), undefined, undefined, tokenValues)
    .map(entry => entry.fileName);
}

describe('{look}, {width} and {height} tokens', () => {
  it('are offered and parse, with {seq:N} and {position:N} the only padded tokens', () => {
    expect(NAME_TEMPLATE_TOKENS).toStrictEqual(['title', 'sku', 'seq', 'position', 'project', 'look', 'width', 'height']);
    expect(parseNameTemplate('{LOOK}-{Width}x{height}').ok).toBe(true);
    expect(parseNameTemplate('{width:4}')).toStrictEqual({ ok: false, error: { kind: 'unknown-token', token: '{width:4}' } });
    const look = parseNameTemplate('{project}-{look}');
    const size = parseNameTemplate('{look}-{width}');
    if (!look.ok || !size.ok) throw new Error('parse');
    expect(nameTemplateIsConstant(look.parts)).toBe(true);
    expect(nameTemplateIsConstant(size.parts)).toBe(false);
  });

  it.each<[string, string, readonly string[]]>([
    ['{width}', '{sku}-{width}', ['SKU-01-1600.jpg', 'SKU-01-1600 (2).jpg', 'desk-lamp-900.jpg', 'No code-640.jpg']],
    ['{height}', '{title}_{height}', ['Front shot_1200.jpg', 'Back shot_1200.jpg', 'Lamp_1600.jpg', 'No code_480.jpg']],
    ['{look}', '{look}-{seq}', ['Clean White-001.jpg', 'Clean White-002.jpg', 'Clean White-003.jpg', 'Clean White-004.jpg']],
    ['all three with {seq:N}', '{sku}-{seq:2}-{width}x{height}-{look}',
      ['SKU-01-01-1600x1200-Clean White.jpg', 'SKU-01-02-1600x1200-Clean White.jpg', 'desk-lamp-03-900x1600-Clean White.jpg', 'No code-04-640x480-Clean White.jpg']],
    // A look name with path characters is cleaned like any other part.
    ['collision after sanitising', '{look}', ['Clean White.jpg', 'Clean White (2).jpg', 'Clean White (3).jpg', 'Clean White (4).jpg']],
  ])('%s', (_label, template, expected) => {
    expect(plan(template)).toStrictEqual(expected);
  });

  it('cleans a look name with path characters and de-collides after cleaning', () => {
    expect(plan('{look}-{width}', { look: ' a/b:c ', outputSizes: sizes }))
      .toStrictEqual(['a_b_c-1600.jpg', 'a_b_c-1600 (2).jpg', 'a_b_c-900.jpg', 'a_b_c-640.jpg']);
  });

  it('with SKU grouping across the catalogue, a template without {seq} names a subset as the whole project does', () => {
    const settings = templateSettings('{sku}-{width}');
    const whole = planConfiguredBatchExportNames(shop, 'P', settings, undefined, undefined, values);
    const subset = planConfiguredBatchExportNames(shop.slice(1, 2), 'P', settings, undefined, shop, values);
    expect(subset.map(entry => entry.fileName)).toStrictEqual([whole[1]!.fileName]);
    expect(subset[0]!.fileName).toBe('SKU-01-1600 (2).jpg');
    // A catalogue photo without a size: only the exported photos are planned, never an empty part.
    const partial: BatchExportNameTokenValues = { outputSizes: new Map([['b', sizes.get('b')!]]) };
    expect(planConfiguredBatchExportNames(shop.slice(1, 2), 'P', settings, undefined, shop, partial).map(entry => entry.fileName))
      .toStrictEqual(['SKU-01-1600.jpg']);
  });

  it('refuses an unknown value: no look, or photos without a planned size', () => {
    expect(batchExportTemplateValueGap(shop, templateSettings('{look}-{seq}'), { outputSizes: sizes })).toStrictEqual({ kind: 'look' });
    expect(batchExportTemplateValueGap(shop, templateSettings('{look}-{seq}'), { look: '   ', outputSizes: sizes })).toStrictEqual({ kind: 'look' });
    expect(batchExportTemplateValueGap(shop, templateSettings('{sku}-{height}'), { look: 'L', outputSizes: new Map([['a', sizes.get('a')!]]) }))
      .toStrictEqual({ kind: 'size', count: 3 });
    expect(batchExportTemplateValueGap(shop, templateSettings('{sku}-{width}'))).toStrictEqual({ kind: 'size', count: 4 });
    expect(batchExportTemplateValueGap(shop, templateSettings('{sku}-{width}-{look}'), values)).toBeNull();
    // Templates without the new tokens and the fixed patterns never have a gap.
    expect(batchExportTemplateValueGap(shop, templateSettings('{title}-{seq}'))).toBeNull();
    expect(batchExportTemplateValueGap(shop, { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku' })).toBeNull();
  });

  it('a changed size plans afresh instead of reusing earlier names', () => {
    const settings = templateSettings('{sku}-{width}', { longEdgePreset: '1600' });
    const names = planConfiguredBatchExportNames(shop, 'P', settings, undefined, undefined, values);
    const smaller = templateSettings('{sku}-{width}', { longEdgePreset: '1080' });
    const resized = new Map([...sizes].map(([id, size]) => [id, { width: Math.round(size.width * 0.675), height: size.height }]));
    expect(planConfiguredBatchExportNames(shop.slice(2), 'P', smaller, { settings, names }, undefined, { outputSizes: resized })
      .map(entry => entry.fileName)).toStrictEqual(['desk-lamp-608.jpg', 'No code-432.jpg']);
    // Same size: the earlier names are reused as before.
    expect(planConfiguredBatchExportNames(shop.slice(2), 'P', settings, { settings, names }, undefined, { outputSizes: resized }))
      .toStrictEqual(names.slice(2));
  });
});

describe('names without the new tokens are unchanged', () => {
  const SIX: readonly BatchExportNamingPattern[] = ['title', 'sku', 'project-seq', 'title-seq', 'prefix-title', 'prefix-seq'];
  const OLD_TEMPLATES = ['{title}-{seq}', '{sku}-{seq:2}-1600', '{project}', 'con', 'catalogue'];

  function plans(tokenValues: BatchExportNameTokenValues | undefined) {
    const settingsList: BatchExportSettings[] = [
      ...SIX.map(namingPattern => ({ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern, customPrefix: 'shop', customSuffix: 'web' })),
      ...OLD_TEMPLATES.map(nameTemplate => templateSettings(nameTemplate)),
    ];
    return settingsList.flatMap(settings => [
      planConfiguredBatchExportNames(shop, 'Spring', settings, undefined, undefined, tokenValues),
      planConfiguredBatchExportNames(shop.slice(1, 3), 'Spring', settings, undefined, shop, tokenValues),
    ]);
  }

  it('plan byte-identical names with or without look and size values', () => {
    const without = JSON.stringify(plans(undefined));
    expect(JSON.stringify(plans(values))).toBe(without);
    // Pinned from main at 93bff371a5 (planner called with five arguments).
    expect(createHash('sha256').update(without).digest('hex')).toBe('2fdda0ca3c7c02561d64bc29bfcb21ae04b5096a2ae6322d63c14bab2750880d');
  });
});
