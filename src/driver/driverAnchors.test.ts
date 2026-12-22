/**
 * The catalogue's guard: a renamed attribute breaks this test, not a scripted take. Every non-fragile
 * selector's attribute names and values must still appear together in some non-test source file under src/.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { DRIVER_ANCHORS, driverAnchorIds, driverAnchorSelector, type DriverAnchorEntry } from './driverAnchors';

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DRIVER_DIR = resolve(SRC_DIR, 'driver');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return path === DRIVER_DIR ? [] : sourceFiles(path);
    return /\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const SOURCES = sourceFiles(SRC_DIR).map((path) => readFileSync(path, 'utf8'));

interface Needle { readonly attribute: string; readonly value: string | null }

/** The attribute and id tokens a selector depends on: `[name]`, `[name="value"]`, `#id`. */
export function selectorNeedles(selector: string): Needle[] {
  const needles: Needle[] = [];
  for (const match of selector.matchAll(/\[([\w-]+)(?:=(["'])(.*?)\2)?\]/g)) needles.push({ attribute: match[1]!, value: match[3] ?? null });
  for (const match of selector.matchAll(/#([\w-]+)/g)) needles.push({ attribute: 'id', value: match[1]! });
  return needles;
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when some file WRITES the attribute (JSX or an object spread), not merely mentions it in a selector
 * string: the name must not follow `[`, and a value must be written next to it or, for `name={...}`, appear
 * as a quoted literal in the same file.
 */
function appearsIn(needle: Needle, texts: readonly string[]): boolean {
  const name = escapeRe(needle.attribute);
  const write = new RegExp(`(?<![\\[\\w-])${name}(?==|[\\s/>])`);
  const literal = needle.value === null ? null : new RegExp(`(?<![\\[\\w-])${name}=(["'])${escapeRe(needle.value)}\\1`);
  return texts.some((text) => {
    if (literal?.test(text)) return true;
    if (needle.value === null) return write.test(text);
    return new RegExp(`(?<![\\[\\w-])${name}=\\{`).test(text) && (text.includes(`'${needle.value}'`) || text.includes(`"${needle.value}"`));
  });
}

function appearsInSource(needle: Needle): boolean {
  return appearsIn(needle, SOURCES);
}

const entries = Object.entries(DRIVER_ANCHORS) as Array<[string, DriverAnchorEntry]>;
const stable = entries.filter(([, entry]) => entry.fragile !== true);

describe('rename guard on synthetic sources', () => {
  const queryOnly = "const el = document.querySelector('[data-document-state=\"ready\"]'); const s = 'ready';";
  const written = '<section data-document-state="ready" />';
  const dynamic = "<i data-x-state={row.state} /> const a = 'changed';";
  it('does not count a selector string as the attribute being written', () => {
    expect(appearsIn({ attribute: 'data-document-state', value: 'ready' }, [queryOnly])).toBe(false);
    expect(appearsIn({ attribute: 'data-project-method-result', value: null }, ["q('[data-project-method-result]')"])).toBe(false);
  });
  it('counts a written attribute, literal or dynamic with the value present', () => {
    expect(appearsIn({ attribute: 'data-document-state', value: 'ready' }, [queryOnly, written])).toBe(true);
    expect(appearsIn({ attribute: 'data-x-state', value: 'changed' }, [dynamic])).toBe(true);
    expect(appearsIn({ attribute: 'data-x-state', value: 'other' }, [dynamic])).toBe(false);
    expect(appearsIn({ attribute: 'data-y', value: null }, ['<b data-y />', '<b data-y="1" />'])).toBe(true);
  });
});

describe('driver anchors catalogue', () => {
  it('names every anchor with a selector and a note, and marks few as fragile', () => {
    expect(entries.length).toBeGreaterThan(20);
    for (const [id, entry] of entries) {
      expect(id, id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(entry.selector.trim(), id).not.toBe('');
      expect(entry.note.trim(), id).not.toBe('');
    }
    expect(entries.filter(([, entry]) => entry.fragile === true).length).toBeLessThanOrEqual(5);
  });

  it('keeps every non-fragile selector on attributes, never on copy or classes', () => {
    for (const [id, entry] of stable) {
      expect(entry.selector, id).not.toMatch(/aria-label|aria-labelledby|placeholder|title=|\.[a-z]/i);
      expect(selectorNeedles(entry.selector).length, id).toBeGreaterThan(0);
    }
  });

  it('finds every non-fragile selector attribute and value in src/ (a rename fails here)', () => {
    const missing = stable.flatMap(([id, entry]) => (
      selectorNeedles(entry.selector).filter((needle) => !appearsInSource(needle)).map((needle) => `${id}: ${needle.attribute}${needle.value === null ? '' : `="${needle.value}"`}`)
    ));
    expect(missing).toEqual([]);
  });

  it('would catch a renamed attribute', () => {
    expect(appearsInSource({ attribute: 'data-drive-never-written', value: null })).toBe(false);
    expect(appearsInSource({ attribute: 'data-testid', value: 'drive-ask-send-renamed' })).toBe(false);
    expect(appearsInSource({ attribute: 'data-testid', value: 'drive-ask-send' })).toBe(true);
  });

  it('prefixes every added test id with drive- and uses each at most once as an anchor', () => {
    const ids = stable.flatMap(([, entry]) => [...entry.selector.matchAll(/data-testid="([^"]+)"/g)].map((match) => match[1]!));
    expect(ids.every((value) => /^drive-[a-z]+-[a-z-]+$/.test(value))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('covers the controls the brief names, including hub nav, automation jobs and inspector add', () => {
    expect(driverAnchorIds()).toEqual(expect.arrayContaining(['hub-nav', 'automation-job', 'inspector-add', 'inspector-search', 'automation-sheet']));
    expect(DRIVER_ANCHORS['hub-nav'].selector).toBe('[data-hub-nav]');
    // The rows on Ask's empty state; `data-ask-starter` is only on the chips after a refusal.
    expect(DRIVER_ANCHORS['ask-starter'].selector).toBe('[data-ask-job-row]');
  });

  it('keeps the recorded sheet found without editing its file (that file is being redesigned elsewhere)', () => {
    expect(DRIVER_ANCHORS['automation-sheet'].selector).not.toContain('drive-automation-sheet');
    expect(SOURCES.some((text) => text.includes('drive-automation-sheet'))).toBe(false);
  });

  it('looks up selectors by name and refuses unknown names', () => {
    expect(driverAnchorSelector('ask-send')).toBe('[data-testid="drive-ask-send"]');
    expect(driverAnchorSelector('toString')).toBeNull();
    expect(driverAnchorSelector('nope')).toBeNull();
    expect(driverAnchorIds()).toEqual(Object.keys(DRIVER_ANCHORS));
  });
});
