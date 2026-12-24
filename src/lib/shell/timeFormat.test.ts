import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockTimeText, exactTimeText, shortDateText, upcomingTimeText, weekdayText } from './timeFormat';

const RealFormat = Intl.DateTimeFormat;
const WINTER_NOW = Date.UTC(2026, 0, 15, 20, 0);
const SUMMER = Date.UTC(2025, 6, 1, 19, 5);
let built = 0;
let deviceLocale = 'en-US';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(WINTER_NOW);
  vi.stubEnv('TZ', 'America/Denver');
  deviceLocale = 'en-US';
  vi.stubGlobal('Intl', new Proxy(Intl, {
    get: (target, name) => name !== 'DateTimeFormat' ? Reflect.get(target, name) as unknown
      : function DateTimeFormat(locale?: string, options?: Intl.DateTimeFormatOptions) {
        built += 1;
        return new RealFormat(locale ?? deviceLocale, options);
      },
  }));
  // Each test starts past the last one's kept formatters.
  vi.setSystemTime(WINTER_NOW + 60_000);
  exactTimeText(0);
  vi.setSystemTime(WINTER_NOW);
  built = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('time formatter reuse', () => {
  it('builds one formatter for a long list of times', () => {
    const texts = Array.from({ length: 150 }, (_, row) => clockTimeText(SUMMER + row * 60_000));
    expect(new Set(texts).size).toBe(150);
    expect(built).toBe(1);
  });

  it('never answers one shape or language with another', () => {
    const shapes: readonly (readonly [(locale: string) => string, Intl.DateTimeFormatOptions])[] = [
      [locale => clockTimeText(SUMMER, { locale }), { hour: 'numeric', minute: '2-digit' }],
      [locale => clockTimeText(SUMMER, { locale, seconds: true }), { second: '2-digit', minute: '2-digit', hour: 'numeric' }],
      [locale => upcomingTimeText(SUMMER, 0, locale), { minute: '2-digit', hour: 'numeric', weekday: 'short' }],
      [locale => weekdayText(SUMMER, locale), { weekday: 'long' }],
      [locale => shortDateText(SUMMER, SUMMER, locale), { day: 'numeric', month: 'short' }],
      [locale => shortDateText(SUMMER, WINTER_NOW, locale), { year: 'numeric', day: 'numeric', month: 'short' }],
      [locale => exactTimeText(SUMMER, { locale }), { timeStyle: 'short', dateStyle: 'medium' }],
      [locale => exactTimeText(SUMMER, { locale, seconds: true }), { timeStyle: 'medium', dateStyle: 'medium' }],
    ];
    for (let pass = 0; pass < 2; pass += 1) for (const locale of ['en-US', 'de-DE', 'ja-JP']) for (const [text, options] of shapes) {
      expect(text(locale)).toBe(new RealFormat(locale, options).format(SUMMER));
    }
    expect(built).toBe(shapes.length * 3);
  });

  it('keeps a bounded number of formatters', () => {
    const calendars = ['gregory', 'buddhist', 'japanese', 'roc'];
    const locales = calendars.flatMap(ca => ['en', 'de', 'fr', 'es', 'it', 'ja', 'ko', 'sv', 'da', 'fi'].map(language => `${language}-u-ca-${ca}`));
    for (const locale of locales) weekdayText(SUMMER, locale);
    expect(built).toBe(40);
    // The first was let go to make room, so asking again builds it again.
    weekdayText(SUMMER, locales[0]);
    expect(built).toBe(41);
  });
});

describe('a change while the app is open', () => {
  it('shows a new time zone at once', () => {
    expect(clockTimeText(SUMMER)).toMatch(/^1:05/u);
    vi.stubEnv('TZ', 'Asia/Tokyo');
    expect(clockTimeText(SUMMER)).toMatch(/^4:05/u);
  });

  it('shows a new time zone within a second when its offset today is the same', () => {
    expect(clockTimeText(SUMMER)).toMatch(/^1:05/u);
    // Phoenix and Denver agree in January and differ in July.
    vi.stubEnv('TZ', 'America/Phoenix');
    vi.setSystemTime(WINTER_NOW + 1_000);
    expect(clockTimeText(SUMMER)).toMatch(/^12:05/u);
  });

  it('shows a new device language within a second, and at once after the clock is set back', () => {
    expect(weekdayText(SUMMER)).toBe('Tuesday');
    deviceLocale = 'de-DE';
    vi.setSystemTime(WINTER_NOW + 1_000);
    expect(weekdayText(SUMMER)).toBe('Dienstag');
    deviceLocale = 'fr-FR';
    vi.setSystemTime(WINTER_NOW - 3_600_000);
    expect(weekdayText(SUMMER)).toBe('mardi');
  });
});
