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

/** True when one source file writes the attribute and, if there is a value, carries it as a quoted literal. */
function appearsInSource(needle: Needle): boolean {
  return SOURCES.some((text) => {
    if (needle.attribute === 'id') return text.includes(`id="${needle.value!}"`) || text.includes(`id='${needle.value!}'`);
    if (!text.includes(needle.attribute)) return false;
    return needle.value === null || text.includes(`"${needle.value}"`) || text.includes(`'${needle.value}'`);
  });
}

const entries = Object.entries(DRIVER_ANCHORS) as Array<[string, DriverAnchorEntry]>;
const stable = entries.filter(([, entry]) => entry.fragile !== true);

describe('driver anchors catalogue', () => {
  it('names every anchor with a selector and a note, and marks few as fragile', () => {
    expect(entries.length).toBeGreaterThan(20);
    for (const [id, entry] of entries) {
      expect(id, id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(entry.selector.trim(), id).not.toBe('');
      expect(entry.note.trim(), id).not.toBe('');
    }
    expect(entries.filter(([, entry]) => entry.fragile === true).length).toBeLessThanOrEqual(3);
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

  it('looks up selectors by name and refuses unknown names', () => {
    expect(driverAnchorSelector('ask-send')).toBe('[data-testid="drive-ask-send"]');
    expect(driverAnchorSelector('toString')).toBeNull();
    expect(driverAnchorSelector('nope')).toBeNull();
    expect(driverAnchorIds()).toEqual(Object.keys(DRIVER_ANCHORS));
  });
});
