import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getPlatformHost, installPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { createBlankDocument } from '@/model/Document';

const looked = vi.hoisted(() => ({ stands: true, names: [] as string[] }));
vi.mock('@/ui/automation/agentRun/creative/partner/namedThingOnPhoto', () => ({ standsInPhoto: async (_document: unknown, name: string) => { looked.names.push(name); return looked.stands; } }));
const { namedThingFirstV1, namedWishWaitsV1 } = await import('./creativePartnerNamedObject');

const web = getPlatformHost(), WAITS = 'waits';
const withFinder = (available: string[]): PlatformHost => ({ ...web, models: { status: async () => ({ ok: true, value: { available } }), segment: vi.fn() } as unknown as PlatformHost['models'] });
type Read = Awaited<ReturnType<Parameters<typeof namedThingFirstV1>[0]['step']>>;
const drafted = (support: string, kind: string | null): Read => ({ code: 'interpreted', graph: {}, submittedClauseIds: ['a'],
  brief: { clauses: [{ clauseId: 'a', support, scope: { kind: 'whole-photo' }, operation: kind && { kind } }] } } as unknown as Read);
/** What the wish became: the words it waits with, or the draft it was before. */
async function first(text: string, before: Read) {
  const waiting: string[] = [], wish = { request: { text, scope: { kind: 'whole-photo' as const }, attempt: { origin: 'local' } }, document: createBlankDocument(40, 30, 'Photo') };
  const own = await namedWishWaitsV1(wish);
  if (own) return own;
  const result = await namedThingFirstV1({ ...wish, signal: new AbortController().signal,
    step: async words => { if (words) { waiting.push(words); return WAITS as unknown as Read; } return before; } });
  return (result as unknown) === WAITS ? waiting.join() : 'as before';
}

beforeEach(() => { looked.stands = true; looked.names = []; installPlatformHost(withFinder(['sam31'])); });
afterEach(() => { installPlatformHost(web); });

it.each(['make the box darker', 'make the bottle less yellow', 'make the dog warmer', 'make the person darker', 'make the shoe red'])('looks for the thing before it takes the main subject for it: %s', async text => {
  expect(await first(text, drafted('executable', 'exposure'))).toBe(text);
});

it.each([['make the mug more vivid', 'make this more vivid'], ['make the bottle less yellow', 'make the bottle less yellow']])('also where the draft would lie on the main subject: %s', async (text, waits) => {
  expect(await first(text, drafted('executable', 'vibrance'))).toBe(waits);
});

it('leaves a take-out to its own card', async () => {
  expect(await first('take the spoon away', drafted('needs-target', null))).toBe('as before');
});

it('looks before it brightens all of the photo, and brightens it where no such thing stands there', async () => {
  expect(await first('brighten the cushion a bit', drafted('executable', 'exposure'))).toBe('brighten the cushion a bit');
  looked.stands = false;
  expect(await first('brighten the hall', drafted('executable', 'exposure'))).toBe('as before');
  expect(looked.names).toEqual(['the cushion', 'the hall']);
});

it.each([
  ['make the sky darker', 'color-range'], ['make the subject brighter', 'exposure'], ['make the product pop', 'vibrance'], ['make it brighter', 'exposure'], ['make the whole photo brighter', 'exposure'],
])('leaves what the app itself serves as it is: %s', async (text, kind) => {
  expect(await first(text, drafted('executable', kind))).toBe('as before');
  expect(looked.names).toEqual([]);
});

it('waits with words that can be drafted at a place', async () => {
  expect(await first('brighten the glasses on the desk', drafted('needs-target', null))).toBe('brighten this');
});

it('changes nothing where the app finds nothing by name', async () => {
  for (const host of [web, withFinder([])]) {
    installPlatformHost(host);
    expect(await first('make the box darker', drafted('executable', 'exposure'))).toBe('as before');
    expect(await first('brighten the spoon', drafted('executable', 'exposure'))).toBe('as before');
  }
  expect(looked.names).toEqual([]);
});
