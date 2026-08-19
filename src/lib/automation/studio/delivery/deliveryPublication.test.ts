import { describe, expect, it } from 'vitest';
import { buildDeliveryPlanV1, type DeliveryPlanV1 } from './deliveryPlan';
import {
  buildDeliveryPublicationRequestV1,
  deliveryDocumentTitleV1,
} from './deliveryPublication';
import { FIXTURE_BRIEF_V2, deliveryContextV2, parsedFixtureSpecV2 } from './__fixtures__/deliveryFixtures';

async function plan(classIds: readonly string[]): Promise<DeliveryPlanV1> {
  const result = await buildDeliveryPlanV1({
    spec: parsedFixtureSpecV2(800, 1_000),
    reflow: null,
    classIds,
    brief: FIXTURE_BRIEF_V2,
    context: deliveryContextV2(),
    hasDocumentSource: true,
  });
  if (result.code !== 'planned') throw new Error(`expected a plan, got ${result.code}`);
  return result.plan;
}

/**
 * Walk a value and collect anything that could carry authority: a function, a
 * promise, a class instance, or a live handle. A publication request must be
 * plain data — the same property `authorityBoundary.test.ts` asserts for the V1
 * Studio artifacts.
 */
function authorityBearingPaths(value: unknown, path = '$', seen = new Set<unknown>()): string[] {
  if (value === null || value === undefined) return [];
  const type = typeof value;
  if (type === 'function') return [`${path}: function`];
  if (type !== 'object') return [];
  if (seen.has(value)) return [];
  seen.add(value);
  if (value instanceof Promise) return [`${path}: promise`];
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(value)) return [`${path}: typed array`];
  if (Array.isArray(value)) return value.flatMap((entry, index) => authorityBearingPaths(entry, `${path}[${index.toString()}]`, seen));
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return [`${path}: ${String((value as object).constructor?.name)}`];
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, entry]) => authorityBearingPaths(entry, `${path}.${key}`, seen));
}

describe('delivery publication request', () => {
  it('offers one item per planned deliverable and withholds the refused ones by name', async () => {
    const request = buildDeliveryPublicationRequestV1(await plan(['poster-a2-300', 'social-square', 'social-story']));
    expect(request.items.map((item) => item.classId)).toEqual(['social-square', 'social-story']);
    expect(request.withheld).toEqual([{ classId: 'poster-a2-300', reason: 'refused' }]);
  });

  it('does not widen the publication kind', async () => {
    const request = buildDeliveryPublicationRequestV1(await plan(['social-square']));
    expect(request.publicationKind).toBe('new-unsaved-editable-tab');
  });

  it('is inert data: no function, no promise, no handle, no pixels', async () => {
    const request = buildDeliveryPublicationRequestV1(await plan(['social-square', 'social-story']));
    expect(authorityBearingPaths(request)).toEqual([]);
    expect(JSON.parse(JSON.stringify(request))).toBeTruthy();
  });

  it('names each document after the direction and the class, so three tabs are distinguishable', async () => {
    const request = buildDeliveryPublicationRequestV1(await plan(['social-square', 'social-story']));
    const titles = request.items.map((item) => item.documentTitle);
    expect(new Set(titles).size).toBe(2);
    expect(titles[0]).toContain('Social square 1080');
    expect(titles[0]?.startsWith('Archive opened')).toBe(true);
  });

  it('truncates a long direction on a word boundary and never returns an empty title', () => {
    const long = 'A very long direction statement that keeps going well past any sensible tab width indeed';
    const title = deliveryDocumentTitleV1(long, 'Poster A3');
    expect(title.endsWith(' — Poster A3')).toBe(true);
    expect(title.length).toBeLessThan(long.length);
    expect(title).not.toContain('  ');
    expect(deliveryDocumentTitleV1('   ', 'Poster A3')).toBe('Poster A3');
  });

  it('breaks the title on a word, and falls back to a hard cut when there is no word to break on', () => {
    // A word boundary near the start would leave a stub, so the cut only honours
    // a space at or past the halfway mark. Both sides of that rule are exercised:
    // hard-truncating everything would pass a suffix-only assertion.
    const direction = 'Archive opened wide across the whole page with a quiet ground beneath';
    const spaced = deliveryDocumentTitleV1(direction, 'Poster');
    const body = spaced.slice(0, spaced.indexOf(' — '));
    // The kept text is a whole-word prefix of the direction: every word survives
    // intact, which a hard cut at 48 characters ('quie') would not manage.
    expect(direction.startsWith(body)).toBe(true);
    const words = body.split(' ');
    expect(direction.split(' ')).toContain(words[words.length - 1]!);
    expect(body.length).toBeLessThanOrEqual(48);
    expect(body.length).toBeGreaterThanOrEqual(24);

    // One 60-character word: there is no space at all, so it is cut at 48.
    const unbroken = deliveryDocumentTitleV1('x'.repeat(60), 'Poster');
    expect(unbroken).toBe(`${'x'.repeat(48)} — Poster`);

    // A space too early to be useful is ignored in favour of the hard cut.
    const earlySpace = deliveryDocumentTitleV1(`ab ${'y'.repeat(60)}`, 'Poster');
    expect(earlySpace).toBe(`ab ${'y'.repeat(45)} — Poster`);
  });

  it('carries each deliverable canvas, so a caller cannot publish one at the wrong size', async () => {
    const request = buildDeliveryPublicationRequestV1(await plan(['social-story']));
    const item = request.items[0]!;
    expect([item.canvasWidth, item.canvasHeight]).toEqual([1_080, 1_920]);
    expect([item.plan.canvasWidth, item.plan.canvasHeight]).toEqual([item.canvasWidth, item.canvasHeight]);
    expect(item.spec.canvas.width).toBe(item.canvasWidth);
  });
});
