import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { parseNameTemplate, renderNameTemplate } from './batchExportNameTemplate';
import type { NamedExportSubject } from './batchExportNames';
import { planConfiguredBatchExportNames, type BatchExportNameTokenValues } from './batchExportNamePlanner';
import {
  DEFAULT_BATCH_EXPORT_SETTINGS,
  normalizeBatchExportSettings,
  type BatchExportNamingPattern,
  type BatchExportSettings,
} from './batchExportSettings';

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
