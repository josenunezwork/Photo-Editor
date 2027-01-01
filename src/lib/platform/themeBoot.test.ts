// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAppearance, loadAppearance } from './appearance';

const repo = resolve(import.meta.dirname, '../../..');
const script = readFileSync(resolve(repo, 'public/theme.js'), 'utf8');
const page = readFileSync(resolve(repo, 'index.html'), 'utf8');

/** What a theme leaves on the document, after `run` on a clean one. */
function applied(run: () => void) {
  const root = document.documentElement;
  root.removeAttribute('data-theme');
  root.removeAttribute('data-theme-preference');
  root.style.colorScheme = '';
  document.head.innerHTML = '<meta name="theme-color" content="a"><meta name="theme-color" content="b">';
  run();
  return {
    theme: root.dataset.theme,
    preference: root.dataset.themePreference,
    colorScheme: root.style.colorScheme,
    chrome: [...document.querySelectorAll('meta[name="theme-color"]')].map((meta) => meta.getAttribute('content')),
  };
}

const boot = () => applied(() => { new Function(script)(); });
const app = () => applied(() => applyAppearance(loadAppearance()));

function systemIs(scheme: 'dark' | 'light') {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === `(prefers-color-scheme: ${scheme})` }));
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('public/theme.js', () => {
  it.each([
    ['dark', 'dark', 'dark'], ['dark', 'light', 'light'], ['dark', 'system', 'dark'],
    ['light', 'dark', 'dark'], ['light', 'light', 'light'], ['light', 'system', 'light'],
  ] as const)('on a %s system with %s saved, starts %s', (system, saved, theme) => {
    systemIs(system);
    localStorage.setItem('gimpshop:appearance', JSON.stringify({ version: 2, theme: saved, accent: 'graphite' }));
    const chrome = theme === 'light' ? '#ececec' : '#1c1c1e';
    expect(boot()).toEqual({ theme, preference: saved, colorScheme: theme, chrome: [chrome, chrome] });
    expect(app()).toEqual(boot());
  });

  it.each([null, '', '{', 'null', '"light"', '42', '[]', '{}', '{"theme":null}', '{"theme":"sepia"}', '{"theme":["light"]}'])(
    'follows the system, as the app does, when the save is %s',
    (raw) => {
      if (raw !== null) localStorage.setItem('gimpshop:appearance', raw);
      for (const system of ['dark', 'light'] as const) {
        systemIs(system);
        expect(boot()).toMatchObject({ theme: system, preference: 'system' });
        expect(app()).toEqual(boot());
      }
    },
  );

  it('follows the system when storage is blocked, whether reading it or naming it throws', () => {
    systemIs('light');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    expect(boot()).toMatchObject({ theme: 'light', preference: 'system' });
    const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
    try {
      expect(boot()).toMatchObject({ theme: 'light', preference: 'system' });
    } finally {
      if (own) Object.defineProperty(globalThis, 'localStorage', own);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('starts dark, as the app does, where the system scheme is unknown', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(boot()).toMatchObject({ theme: 'dark', preference: 'system' });
    expect(app()).toEqual(boot());
  });

  it('stays small enough not to hold the first paint', () => {
    // Plain bytes: packed, one unchanged script measured a few bytes apart between runs. The bundle budget counts it packed.
    expect(Buffer.byteLength(script)).toBeLessThan(1650);
  });
});

describe('index.html', () => {
  it('names theme.js as a blocking same-origin file after the tags it rewrites, and has no inline script', () => {
    const scripts = [...page.matchAll(/<script\b[^>]*>([^<]*)/g)];
    expect(scripts.map((match) => match[0])).toEqual(['<script src="/theme.js">', '<script type="module" src="/src/main.tsx">']);
    expect(page.indexOf('/theme.js')).toBeGreaterThan(page.lastIndexOf('name="theme-color"'));
    expect(page.indexOf('/theme.js')).toBeLessThan(page.indexOf('</head>'));
  });

  it('paints the page and the browser chrome in each theme\'s own --bg-app', () => {
    const [dark, light] = [...readFileSync(resolve(repo, 'src/theme/tokens.css'), 'utf8').matchAll(/--bg-app: (#\w+);/g)].map((match) => match[1]);
    const colours = (text: string) => [...new Set(text.match(/#\w{6}\b/g))].sort();
    expect(colours(script)).toEqual([dark, light].sort());
    expect(colours(page.slice(page.indexOf('<style>'), page.indexOf('</style>')))).toEqual([dark, light].sort());
  });
});
