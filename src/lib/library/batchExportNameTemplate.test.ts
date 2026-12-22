import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  nameTemplateIsConstant,
  parseNameTemplate,
  renderNameTemplate,
  type NameTemplateError, NAME_TEMPLATE_TOKENS,
} from './batchExportNameTemplate';
import type { NamedExportSubject } from './batchExportNames';
import { planConfiguredBatchExportNames, type BatchExportNamingPlan, type BatchExportNameTokenValues, batchExportTemplateValueGap } from './batchExportNamePlanner';
import {
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  type BatchExportNamingPattern, type BatchExportSettings,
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

describe('batchExportNameTemplate.position', () => {
  // Two SKUs with CSV positions (one with a gap at 2), one SKU without positions, two photos without a SKU.
  const mixed: NamedExportSubject[] = [
    { id: 'a3', title: 'Mug side.png', product: { sku: 'MUG-01', imagePosition: 3 } },
    { id: 'n1', title: 'Loose one.jpg' },
    { id: 'a1', title: 'Mug front.png', product: { sku: 'MUG-01', imagePosition: 1 } },
    { id: 'b2', title: 'Tee back.png', product: { sku: 'TEE-02', imagePosition: 2 } },
    { id: 'c1', title: 'Lamp one.jpg', product: { handle: 'desk-lamp' } },
    { id: 'b1', title: 'Tee front.png', product: { sku: 'TEE-02', imagePosition: 1 } },
    { id: 'c2', title: 'Lamp two.jpg', product: { handle: 'desk-lamp' } },
    { id: 'b3', title: 'Tee tag.png', product: { sku: 'TEE-02', imagePosition: 3 } },
    { id: 'n2', title: 'Loose two.jpg' },
    { id: 'ax', title: 'Mug extra.png', product: { sku: 'MUG-01' } },
  ];

  const width: BatchExportNameTokenValues = {
    outputSizes: new Map(mixed.map(subject => [subject.id, { width: 1600, height: 1200 }])),
  };

  function templateSettings(nameTemplate: string): BatchExportSettings {
    const settings = normalizeBatchExportSettings({ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'template', nameTemplate });
    expect(settings.nameTemplate).toBe(nameTemplate);
    return settings;
  }

  function names(nameTemplate: string, subjects = mixed, context?: readonly NamedExportSubject[]) {
    return planConfiguredBatchExportNames(subjects, 'Spring', templateSettings(nameTemplate), undefined, context, width)
      .map(entry => `${entry.id}=${entry.fileName}`);
  }

  describe('{position} token', () => {
    it('numbers each SKU\'s photos in the order the sku pattern uses', () => {
      expect(names('{sku}-{position:2}-{width}')).toStrictEqual([
        'a3=MUG-01-03-1600.jpg', // CSV position 3 kept, so the gap at 2 stays
        'n1=Loose one-01-1600.jpg', // no SKU: its own group
        'a1=MUG-01-01-1600.jpg',
        'b2=TEE-02-02-1600.jpg',
        'c1=desk-lamp-01-1600.jpg', // no CSV positions: export order
        'b1=TEE-02-01-1600.jpg',
        'c2=desk-lamp-02-1600.jpg',
        'b3=TEE-02-03-1600.jpg',
        'n2=Loose two-01-1600.jpg',
        'ax=MUG-01-04-1600.jpg', // no CSV position: after the positioned ones
      ]);
    });

    it('bare {position} is not padded; a duplicate CSV position takes the next free number', () => {
      const dupes: NamedExportSubject[] = [
        { id: 'p', title: 'p.png', product: { sku: 'S', imagePosition: 1 } },
        { id: 'q', title: 'q.png', product: { sku: 'S', imagePosition: 1 } },
        { id: 'r', title: 'r.png', product: { sku: 'S', imagePosition: 2 } },
      ];
      expect(names('{sku}_{position}', dupes)).toStrictEqual(['p=S_1.jpg', 'q=S_2.jpg', 'r=S_3.jpg']);
    });

    it('a subset names photos as the whole catalogue does', () => {
      expect(names('{sku}-{position:2}', [mixed[0]!, mixed[9]!], mixed)).toStrictEqual(['a3=MUG-01-03.jpg', 'ax=MUG-01-04.jpg']);
    });

    it('a subset keeps catalogue positions when {seq} makes the plan per-export', () => {
      const lampTwo = mixed[6]!;
      expect(names('{sku}-{position}-{seq}', [lampTwo], mixed)).toStrictEqual(['c2=desk-lamp-2-001.jpg']);
      expect(names('{sku}-{position}-{seq}', [mixed[9]!, mixed[3]!], mixed)).toStrictEqual(['ax=MUG-01-4-001.jpg', 'b2=TEE-02-2-002.jpg']);
    });

    it('parses {position:N} for N in 1..6 and refuses bad padding as an unknown part', () => {
      expect(parseNameTemplate('{POSITION:6}').ok).toBe(true);
      expect(parseNameTemplate('{position:7}')).toStrictEqual({ ok: false, error: { kind: 'unknown-token', token: '{position:7}' } });
      expect(parseNameTemplate('{position:0}')).toStrictEqual({ ok: false, error: { kind: 'unknown-token', token: '{position:0}' } });
      expect(parseNameTemplate('{title:2}')).toStrictEqual({ ok: false, error: { kind: 'unknown-token', token: '{title:2}' } });
    });

    it('renders empty when a caller gives no position', () => {
      const parsed = parseNameTemplate('x{position:3}y');
      if (!parsed.ok) throw new Error('parse');
      expect(renderNameTemplate(parsed.parts, { title: 't', sku: 's', project: 'p', seq: 1, seqDigits: 3 })).toBe('xy');
      expect(renderNameTemplate(parsed.parts, { title: 't', sku: 's', project: 'p', seq: 1, seqDigits: 3, position: 4 })).toBe('x004y');
    });
  });

  describe('plans without {position} are unchanged', () => {
    const SIX: readonly BatchExportNamingPattern[] = ['title', 'sku', 'project-seq', 'title-seq', 'prefix-title', 'prefix-seq'];
    const TEMPLATES = ['{sku}-{seq:2}-{width}', '{sku}-{width}', '{title}', 'position', '{sku}_{seq}'];

    it('the six fixed patterns and templates without {position} plan byte-identical names to main', () => {
      const settingsList: BatchExportSettings[] = [
        ...SIX.map(namingPattern => ({ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern, customPrefix: 'shop', customSuffix: 'web' })),
        ...TEMPLATES.map(nameTemplate => templateSettings(nameTemplate)),
      ];
      const plans = settingsList.flatMap(settings => [
        planConfiguredBatchExportNames(mixed, 'Spring', settings, undefined, undefined, width),
        planConfiguredBatchExportNames(mixed.slice(2, 6), 'Spring', settings, undefined, mixed, width),
      ]);
      // Pinned from main at e4ca1ededd.
      expect(createHash('sha256').update(JSON.stringify(plans)).digest('hex')).toBe('5454f286c92e7cf3a07986b72a449cfef359845914079bf740378ca2eac65af4');
    });
  });
});

describe('batchExportNameTemplate.sizeTokens', () => {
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
});
