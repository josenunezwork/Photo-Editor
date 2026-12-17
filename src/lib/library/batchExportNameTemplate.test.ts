import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  nameTemplateIsConstant,
  parseNameTemplate,
  renderNameTemplate,
  type NameTemplateError,
} from './batchExportNameTemplate';
import type { NamedExportSubject } from './batchExportNames';
import { planConfiguredBatchExportNames, type BatchExportNamingPlan } from './batchExportNamePlanner';
import {
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  type BatchExportNamingPattern,
} from './batchExportSettings';

function fortyPhotos(): NamedExportSubject[] {
  const titles = ['Front.png', 'front.PNG', 'Back view.jpg', 'con', 'a/b:c*?.tif', '  .hidden.  ', 'Side', 'Ünïcode é.webp'];
  return Array.from({ length: 40 }, (_, index) => {
    const title = `${titles[index % titles.length]!}${index % 3 === 0 ? '' : ` ${Math.floor(index / 8).toString()}`}`;
    const kind = index % 5;
    const product = kind === 0 ? { sku: `SKU-${(index % 7).toString()}`, imagePosition: (index % 4) + 1 }
      : kind === 1 ? { handle: `shop-handle-${(index % 3).toString()}` }
        : kind === 2 ? { sku: ' AUX ' }
          : kind === 3 ? { sku: `SKU-${(index % 7).toString()}` }
            : undefined;
    return { id: `p${index.toString()}`, title, ...(product ? { product } : {}) };
  });
}

const SIX_PATTERNS: readonly BatchExportNamingPattern[] = ['title', 'sku', 'project-seq', 'title-seq', 'prefix-title', 'prefix-seq'];

function sixPatternPlans() {
  const all = fortyPhotos();
  const subset = all.filter((_, index) => index % 2 === 0);
  return SIX_PATTERNS.flatMap(namingPattern => (['', ' -web '] as const).flatMap(customSuffix => (['jpeg', 'png'] as const).flatMap(format => {
    const settings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern, customSuffix, format, customPrefix: 'shop' };
    return [
      planConfiguredBatchExportNames(all, 'My Project', settings),
      planConfiguredBatchExportNames(subset, 'My Project', settings, undefined, all),
    ];
  })));
}

describe('six existing patterns', () => {
  it('plan byte-identical names to main on a 40-photo fixture', () => {
    const json = JSON.stringify(sixPatternPlans());
    expect(createHash('sha256').update(json).digest('hex')).toBe('64d6e4971df02016f9b42ce6bbc195a58161b4882650c61f5a88d695a0154ffa');
  });
});

const shop: NamedExportSubject[] = [
  { id: 'a', title: 'Front shot.png', product: { sku: 'SKU-7', imagePosition: 1 } },
  { id: 'b', title: 'Back shot.png', product: { sku: 'SKU-7', imagePosition: 2 } },
  { id: 'c', title: 'Lamp.jpg', product: { handle: 'desk-lamp' } },
  { id: 'd', title: 'No code.jpg' },
];

function planTemplate(nameTemplate: string, subjects = shop, extra: Partial<typeof DEFAULT_BATCH_EXPORT_SETTINGS> = {}) {
  const settings = normalizeBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, ...extra, namingPattern: 'template', nameTemplate });
  expect(settings.namingPattern).toBe('template');
  return planConfiguredBatchExportNames(subjects, 'Spring/Range', settings).map(entry => entry.fileName);
}

describe('name template table', () => {
  it.each<[string, string, readonly string[] | NameTemplateError]>([
    ['{title} token', '{title}', ['Front shot.jpg', 'Back shot.jpg', 'Lamp.jpg', 'No code.jpg']],
    // {sku} without a SKU uses the handle, then the photo name, as the 'sku' pattern does.
    ['{sku} token', '{sku}', ['SKU-7.jpg', 'SKU-7 (2).jpg', 'desk-lamp.jpg', 'No code.jpg']],
    ['{seq} token', '{seq}', ['001.jpg', '002.jpg', '003.jpg', '004.jpg']],
    ['{project} token', '{project}', ['Spring_Range.jpg', 'Spring_Range (2).jpg', 'Spring_Range (3).jpg', 'Spring_Range (4).jpg']],
    ['mixed text and padding', '{SKU}-{seq:2}-1600', ['SKU-7-01-1600.jpg', 'SKU-7-02-1600.jpg', 'desk-lamp-03-1600.jpg', 'No code-04-1600.jpg']],
    ['unknown token', '{sku}-{colour}', { kind: 'unknown-token', token: '{colour}' }],
    ['unclosed brace', '{sku', { kind: 'unclosed-brace' }],
    ['empty', '   ', { kind: 'empty' }],
    ['over-long', `{sku}${'x'.repeat(116)}`, { kind: 'too-long' }],
    ['reserved Windows stem', 'con', ['con_.jpg', 'con_ (2).jpg', 'con_ (3).jpg', 'con_ (4).jpg']],
    ['path characters', 'a/../{sku}', ['a_.._SKU-7.jpg', 'a_.._SKU-7 (2).jpg', 'a_.._desk-lamp.jpg', 'a_.._No code.jpg']],
    // Same stem for every photo: allowed, de-collision numbers them.
    ['collision', 'catalogue', ['catalogue.jpg', 'catalogue (2).jpg', 'catalogue (3).jpg', 'catalogue (4).jpg']],
  ])('%s', (_label, template, expected) => {
    const parsed = parseNameTemplate(template);
    if (!Array.isArray(expected)) {
      expect(parsed).toStrictEqual({ ok: false, error: expected });
      return;
    }
    expect(parsed.ok).toBe(true);
    expect(planTemplate(template)).toStrictEqual(expected);
  });

  it('cleans control characters and edge dots from literal text', () => {
    expect(planTemplate('..\u0001{seq}\u007f..', shop.slice(0, 1))).toStrictEqual(['001.jpg']);
    expect(planTemplate('a\u0001\u0002b{seq}', shop.slice(0, 1))).toStrictEqual(['a_b001.jpg']);
    expect(planTemplate('...', shop.slice(0, 1))).toStrictEqual(['document.jpg']);
  });

  it('accepts only a 1-6 digit width on {seq}', () => {
    expect(parseNameTemplate('{seq:7}')).toStrictEqual({ ok: false, error: { kind: 'unknown-token', token: '{seq:7}' } });
    expect(parseNameTemplate('{sku:2}')).toStrictEqual({ ok: false, error: { kind: 'unknown-token', token: '{sku:2}' } });
    expect(parseNameTemplate('a}b')).toStrictEqual({ ok: false, error: { kind: 'unclosed-brace' } });
    expect(parseNameTemplate('{a{b}')).toStrictEqual({ ok: false, error: { kind: 'unclosed-brace' } });
  });

  it('renders parts without cleaning, and says when every photo gets one stem', () => {
    const parsed = parseNameTemplate('{project}-x');
    if (!parsed.ok) throw new Error('parse');
    expect(renderNameTemplate(parsed.parts, { title: 't', sku: 's', project: 'p/q', seq: 3, seqDigits: 3 })).toBe('p/q-x');
    expect(nameTemplateIsConstant(parsed.parts)).toBe(true);
    const varying = parseNameTemplate('{title}');
    expect(varying.ok && nameTemplateIsConstant(varying.parts)).toBe(false);
  });

  it('keeps the suffix and the format extension', () => {
    expect(planTemplate('{sku}', shop.slice(2, 3), { customSuffix: 'web', format: 'png' })).toStrictEqual(['desk-lamp_web.png']);
  });

  it('names a subset as in the whole catalogue when the template has no {seq}', () => {
    const settings = normalizeBatchExportSettings({ namingPattern: 'template', nameTemplate: '{sku}' });
    expect(planConfiguredBatchExportNames(shop.slice(1, 2), 'P', settings, undefined, shop).map(entry => entry.fileName))
      .toStrictEqual(['SKU-7 (2).jpg']);
    const withSeq = normalizeBatchExportSettings({ namingPattern: 'template', nameTemplate: '{sku}-{seq}' });
    expect(planConfiguredBatchExportNames(shop.slice(1, 2), 'P', withSeq, undefined, shop).map(entry => entry.fileName))
      .toStrictEqual(['SKU-7-001.jpg']);
  });

  it('resumes onto old names only when the template is unchanged', () => {
    const settings = normalizeBatchExportSettings({ namingPattern: 'template', nameTemplate: '{seq}' });
    const names = planConfiguredBatchExportNames(shop, 'P', settings);
    const previous: BatchExportNamingPlan = { settings, names };
    expect(planConfiguredBatchExportNames(shop.slice(2), 'P', settings, previous).map(entry => entry.fileName))
      .toStrictEqual(['003.jpg', '004.jpg']);
    const changed = normalizeBatchExportSettings({ namingPattern: 'template', nameTemplate: 'x{seq}' });
    expect(planConfiguredBatchExportNames(shop.slice(2), 'P', changed, previous).map(entry => entry.fileName))
      .toStrictEqual(['x001.jpg', 'x002.jpg']);
  });
});
