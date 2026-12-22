import { expect, it } from 'vitest';
import { mapProjectBriefRules, projectBriefGraphBlock } from './projectBriefRules';
import { creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';

const brief = (keep: readonly string[], avoid: readonly string[] = []): LibraryProjectBriefV1 => ({ objective: '', keep, avoid, successChecks: [], updatedAt: 1 });
it('maps label/text colour protection and white-background protection, retaining uncheckable wording', () => {
  expect(mapProjectBriefRules(brief(['Never change label colours', 'Keep backgrounds pure white', 'Look premium']))).toEqual({ protectLabelColours: true, protectWhiteBackground: true, asksForWhiteBackground: true, noted: ['Look premium'] });
  expect(mapProjectBriefRules(brief([], ['changing text colors']))).toMatchObject({ protectLabelColours: true });
  expect(mapProjectBriefRules(undefined)).toEqual({ protectLabelColours: false, protectWhiteBackground: false, asksForWhiteBackground: false, noted: [] });
});
it('refuses colour drafts without pretending to detect labels, including region drafts', () => {
  const graph = creativeAssignmentGraphFixtureV1();
  const rules = mapProjectBriefRules(brief(['Preserve label colors']));
  expect(projectBriefGraphBlock(rules, graph)).toBe('labels');
  expect(projectBriefGraphBlock(rules, { ...graph, operations: [] })).toBeNull();
});
it('requires the private white-background subject mask for every pixel treatment', () => {
  const graph = creativeAssignmentGraphFixtureV1();
  const rules = mapProjectBriefRules(brief(['Keep the background white']));
  expect(projectBriefGraphBlock(rules, graph)).toBe('white');
  const scoped = { ...graph, operations: graph.operations.map(operation => ({ ...operation, scope: { kind: 'region' as const, regionId: 'subject' } })) };
  expect(projectBriefGraphBlock(rules, scoped, { subjectRegionId: 'subject' })).toBeNull();
  expect(projectBriefGraphBlock(rules, scoped, { subjectRegionId: 'other' })).toBe('white');
});

it.each([
  'Keep the background white', 'Keep backgrounds pure white', 'Keep background pure white.', 'Background must stay white',
  'Backgrounds must always be pure white', 'Always keep a white background', 'Preserve the white background', 'Keep the background white on all photos',
])('reads “%s” as asking for a white background', line => {
  expect(mapProjectBriefRules(brief([line]))).toMatchObject({ protectWhiteBackground: true, asksForWhiteBackground: true });
});
it.each([
  'Background must never be white', 'Background must not be white', 'Keep the background off white', 'Keep the background off-white', 'Keep the background warm white',
  'Keep the background grey, not white', 'Keep the background as it is, white or not', 'Keep the background white unless it is a lifestyle photo',
  'Never use a background that must be white', 'Don’t keep the background white', 'Must have no white background',
  'Keep the background white except for lifestyle photos', 'Keep the background white. Never touch it', 'Keep the background white or cream', 'Keep the background blue and the product white',
  'Keep all white backgrounds', 'Keep the background as it is: white', 'Keep the background white?', 'Keep the background white but leave the shadows', 'Keep the background off‑white',
  'Keep the white product on its background', 'Keep the background in all white product photos', 'Keep the background white with its natural shadows',
])('keeps the protection for “%s” without letting whitening through', line => {
  expect(mapProjectBriefRules(brief([line]))).toMatchObject({ protectWhiteBackground: true, asksForWhiteBackground: false });
});
it('lets nothing through once another line also speaks about the background', () => {
  expect(mapProjectBriefRules(brief(['Keep the background white', 'Never replace the background'])).asksForWhiteBackground).toBe(false);
  expect(mapProjectBriefRules(brief(['Keep the background white'], ['touching the backdrop'])).asksForWhiteBackground).toBe(false);
  expect(mapProjectBriefRules(brief([], ['keeping the background white'])).asksForWhiteBackground).toBe(false);
  for (const line of ['Never use pure white', 'Keep natural shadows', 'Never brighten a photo', 'Leave the back drop alone', 'Keep the scene behind the product', 'Never touch it',
    'Never change colours', 'Keep the original photo', 'Never edit the product photos', 'Leave everything as shot']) {
    expect(mapProjectBriefRules(brief(['Keep the background white', line])).asksForWhiteBackground, line).toBe(false);
  }
  expect(mapProjectBriefRules(brief(['Keep the background white'], ['whitening', 'overexposed photos'])).asksForWhiteBackground).toBe(false);
  for (const line of ['Look premium', 'Never change the product', 'Keep product colours accurate', 'Natural light']) {
    expect(mapProjectBriefRules(brief(['Keep the background white', line])).asksForWhiteBackground, line).toBe(true);
  }
  expect(mapProjectBriefRules(brief(['Look premium'])).asksForWhiteBackground).toBe(false);
});

const at = (regionId: string | null, ...values: CreativeAssignmentOperationValueV1[]): CreativeAssignmentGraphV1 => ({ ...creativeAssignmentGraphFixtureV1(),
  operations: values.map((value, index) => ({ ...value, instanceId: `op-${index}`, scope: regionId ? { kind: 'region' as const, regionId } : { kind: 'whole-photo' as const } })) });
const fill = (rgb: readonly [number, number, number], opacityPermille = 1000, transparentPermille = 0) =>
  ({ kind: 'color-fill' as const, redByte: rgb[0], greenByte: rgb[1], blueByte: rgb[2], opacityPermille, transparentPermille });
const expose = (exposureMilliEv: number) => ({ kind: 'exposure' as const, exposureMilliEv });
const colour = (saturationPermille: number, vibrancePermille = 0) => ({ kind: 'vibrance' as const, vibrancePermille, saturationPermille });
const areas = { subjectRegionId: null, backgroundRegionIds: new Set(['backdrop', 'strong']), paleBackgroundRegionIds: new Set(['backdrop']) };
it.each<[string, CreativeAssignmentGraphV1, 'white' | null]>([
  ['an opaque white fill', at('backdrop', fill([255, 255, 255])), null],
  ['a lift with less colour', at('backdrop', expose(350), colour(-600)), null],
  ['a lift with less colour on a backdrop not measured as pale', at('strong', expose(350), colour(-600)), 'white'],
  ['a tiny lift with all colour removed', at('backdrop', expose(10), colour(-1000)), 'white'],
  ['a lift undone by a second exposure', at('backdrop', expose(350), expose(-900)), 'white'],
  ['a lift with one colour setting raised', at('backdrop', expose(350), colour(-600, 100)), 'white'],
  ['a lift and a tint', at('backdrop', expose(350), { kind: 'temperature', temperaturePermille: 0, tintPermille: 200 }), 'white'],
  ['a white fill then a blur', at('backdrop', fill([255, 255, 255]), { kind: 'gaussian-blur', stdDevMilliPixels: 4000 }), 'white'],
  ['a white fill with the product changed too', { ...at('backdrop', fill([255, 255, 255])), operations: [...at('backdrop', fill([255, 255, 255])).operations, ...at('product', expose(100)).operations] }, 'white'],
  ['a white fill with the whole photo lifted', { ...at('backdrop', fill([255, 255, 255])), operations: [...at('backdrop', fill([255, 255, 255])).operations, ...at(null, expose(100)).operations] }, 'white'],
  ['a lift', at('backdrop', expose(350)), null],
  ['a white fill of some other area', at('marked', fill([255, 255, 255])), 'white'],
  ['a white fill of the whole photo', at(null, fill([255, 255, 255])), 'white'],
  ['a part-strength white fill', at('backdrop', fill([255, 255, 255], 800)), 'white'],
  ['a transparent background', at('backdrop', fill([255, 255, 255], 1000, 1000)), 'white'],
  ['an off-white fill', at('backdrop', fill([247, 244, 237])), 'white'],
  ['a darker background', at('backdrop', expose(-120)), 'white'],
  ['less colour alone', at('backdrop', colour(-1000)), 'white'],
  ['a lift with more colour', at('backdrop', expose(350), colour(200)), 'white'],
  ['a white fill warmed afterwards', at('backdrop', fill([255, 255, 255]), { kind: 'temperature', temperaturePermille: 280, tintPermille: 0 }), 'white'],
])('judges %s against “Keep the background white”', (_name, graph, block) => {
  expect(projectBriefGraphBlock(mapProjectBriefRules(brief(['Keep the background white'])), graph, areas)).toBe(block);
  expect(projectBriefGraphBlock(mapProjectBriefRules(brief(['Background must never be white'])), graph, areas)).toBe('white');
  expect(projectBriefGraphBlock(mapProjectBriefRules(brief(['Never change label colours'])), graph, areas)).toBe('labels');
  expect(projectBriefGraphBlock(mapProjectBriefRules(brief(['Keep the background white', 'Never change label colours'])), graph, areas)).toBe('labels');
});
it('refuses a lift that weakens or replaces the whitening a Keep left on the photo', () => {
  const rules = mapProjectBriefRules(brief(['Keep the background white']));
  const after = (kept: CreativeAssignmentGraphV1, next: CreativeAssignmentGraphV1) => projectBriefGraphBlock(rules, next, { ...areas, kept });
  expect(after(at('backdrop', expose(350)), at('backdrop', expose(200)))).toBe('white');
  expect(after(at('backdrop', fill([255, 255, 255])), at('backdrop', expose(350)))).toBe('white');
  expect(after(at(null, expose(1000)), at('backdrop', expose(350)))).toBe('white');
  expect(after(at('product', expose(1000)), at('backdrop', expose(350)))).toBeNull();
  expect(after(at('backdrop', expose(350)), at('backdrop', expose(350)))).toBeNull();
  expect(after(at('backdrop', expose(350)), at('backdrop', fill([255, 255, 255])))).toBeNull();
});
