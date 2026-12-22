import { afterEach, expect, it, vi } from 'vitest';
import { catalogueStage, type CatalogueStageInputs } from './catalogue-flow/catalogueStage';
import { askProjectStanding, askProjectStandingKey, publishAskProjectStandingLook, publishAskProjectStandingNeedYou, publishAskProjectStandingPage, resetAskProjectStanding }
  from './askProjectStanding';

const band: CatalogueStageInputs = { photoCount: 6, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true, canKeepReady: true };
const ready: CatalogueStageInputs = { ...band, waiting: { label: '6 ready to keep', readyCount: 6, destination: { kind: 'review', jobId: 'run', section: 'ready' } } };
const look = { summary: 'White · Square · Roomy framing', settings: { name: '', request: '', margin: 0.25, background: '#ffffff', shadow: 'keep' as const },
  photoCount: 6, ready: true, apply: vi.fn() };

afterEach(resetAskProjectStanding);

it('holds where a project stands only while its page publishes it, one project at a time', () => {
  expect(askProjectStanding('shop')).toBeNull();
  const actions = { onExport: vi.fn() };
  publishAskProjectStandingPage('shop', { key: 'a', band, actions });
  expect(askProjectStanding('shop')).toEqual({ band, actions, look: null });
  expect(askProjectStanding('other')).toBeNull();
  expect(askProjectStanding(null)).toBeNull();
  publishAskProjectStandingLook('shop', look);
  expect(askProjectStanding('shop')?.look).toBe(look);
  // The look leaves with its strip; the band stays until the page goes.
  publishAskProjectStandingLook('shop', null);
  expect(askProjectStanding('shop')).toEqual({ band, actions, look: null });
  publishAskProjectStandingPage('shop', null);
  expect(askProjectStanding('shop')).toBeNull();
});

it('keeps one snapshot while nothing Ask reads has changed, and a new one when the band moves on', () => {
  publishAskProjectStandingPage('shop', { key: askProjectStandingKey(band, catalogueStage(band)), band, actions: {} });
  const first = askProjectStanding('shop');
  // A re-render of the page with the same stage and counts publishes the same key.
  publishAskProjectStandingPage('shop', { key: askProjectStandingKey({ ...band }, catalogueStage({ ...band })), band: { ...band }, actions: {} });
  publishAskProjectStandingLook('shop', null);
  expect(askProjectStanding('shop')).toBe(first);
  publishAskProjectStandingLook('shop', look);
  const withLook = askProjectStanding('shop');
  publishAskProjectStandingLook('shop', { ...look, apply: vi.fn() });
  expect(askProjectStanding('shop')).toBe(withLook);
  expect(askProjectStandingKey(ready, catalogueStage(ready))).not.toBe(askProjectStandingKey(band, catalogueStage(band)));
  expect(askProjectStandingKey({ ...band, withLook: 6 }, catalogueStage({ ...band, withLook: 6 }))).not.toBe(askProjectStandingKey(band, catalogueStage(band)));
  publishAskProjectStandingPage('shop', { key: askProjectStandingKey(ready, catalogueStage(ready)), band: ready, actions: {} });
  expect(askProjectStanding('shop')).not.toBe(withLook);
  expect(askProjectStanding('shop')?.band).toBe(ready);
});

it('names the photos that need the person only while there are some, with a stable snapshot', () => {
  publishAskProjectStandingNeedYou('shop', ['a', 'b']);
  const first = askProjectStanding('shop');
  expect(first?.needYou).toEqual(['a', 'b']);
  publishAskProjectStandingNeedYou('shop', ['a', 'b']);
  expect(askProjectStanding('shop')).toBe(first);
  publishAskProjectStandingNeedYou('shop', []);
  expect(askProjectStanding('shop')).toBeNull();
});
