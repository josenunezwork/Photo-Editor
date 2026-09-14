import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_FOOTER_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_SPLIT_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SURFACE_CLASS,
  DIALOG_TITLE_CLASS,
} from './dialogLayout';

/** Every product `.ts`/`.tsx` under `src/`, excluding this module and all tests. */
function productSources(directory: string, collected: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      productSources(path, collected);
      continue;
    }

    if (!/\.tsx?$/u.test(entry.name) || /\.test\.tsx?$/u.test(entry.name) || entry.name === 'dialogLayout.tsx') {
      continue;
    }

    collected.push(path);
  }

  return collected;
}

const PRODUCT_SOURCES = productSources(resolve(process.cwd(), 'src'));

function importersOf(constant: string): string[] {
  return PRODUCT_SOURCES.filter((path) => readFileSync(path, 'utf8').includes(constant));
}

describe('dialog layout classes', () => {
  it('keeps the shared dialog inside narrow and short viewports', () => {
    expect(DIALOG_SURFACE_CLASS).toContain('w-[min(420px,calc(100vw-24px))]');
    expect(DIALOG_SURFACE_CLASS).toContain('max-h-[calc(100vh-24px)]');
    expect(DIALOG_SURFACE_CLASS).toContain('overflow-hidden');
  });

  it('keeps dialog content scrollable without moving the header', () => {
    expect(DIALOG_SURFACE_CLASS).toContain('flex-col');
    expect(DIALOG_HEADER_CLASS).toContain('shrink-0');
    expect(DIALOG_HEADER_CLASS).toContain('min-h-11');
    expect(DIALOG_BODY_CLASS).toContain('min-h-0');
    expect(DIALOG_BODY_CLASS).toContain('overflow-y-auto');
  });

  it('keeps long dialog titles from crowding the close button', () => {
    expect(DIALOG_TITLE_CLASS).toContain('min-w-0');
    expect(DIALOG_TITLE_CLASS).toContain('flex-1');
    expect(DIALOG_TITLE_CLASS).toContain('truncate');
  });

  it('keeps dialog action rows sticky inside the scrollable body', () => {
    expect(DIALOG_BODY_CLASS).toContain('p-4');
    expect(DIALOG_FOOTER_CLASS).toContain('sticky');
    expect(DIALOG_FOOTER_CLASS).toContain('bottom-0');
    expect(DIALOG_FOOTER_CLASS).toContain('-mx-4');
    expect(DIALOG_FOOTER_CLASS).toContain('-mb-4');
    expect(DIALOG_FOOTER_CLASS).toContain('bg-panel');
    expect(DIALOG_FOOTER_CLASS).toContain('justify-end');
  });

  it('makes dialog actions pressable on a phone without changing desktop density', () => {
    // 44px below `md`, the shipped 32px above it. `md:min-h-8`, not `md:h-8`:
    // CSS resolves min-height after height, so `min-h-11 md:h-8` would render
    // 44px at every width and quietly change desktop density and every
    // docs screenshot with it.
    //
    // The coarse-pointer clause is third and last on purpose: Tailwind emits
    // arbitrary variants after the breakpoint variants, so it is the final
    // `min-height` declaration and it is what a tablet in landscape — a coarse
    // pointer at 1024-1366px, where `md:min-h-8` matches — resolves to. Spelled
    // `min-h` for the same cascade reason as the clause before it.
    expect(DIALOG_ACTION_HEIGHT_CLASS).toBe('min-h-11 md:min-h-8 [@media(pointer:coarse)]:min-h-11');
    expect(DIALOG_ACTION_HEIGHT_CLASS).not.toContain('md:h-8');
    expect(DIALOG_ACTION_HEIGHT_CLASS).not.toContain('[@media(pointer:coarse)]:h-11');

    for (const buttonClass of [DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS]) {
      expect(buttonClass).toContain('min-h-11');
      expect(buttonClass).toContain('md:min-h-8');
      expect(buttonClass).toContain('[@media(pointer:coarse)]:min-h-11');
      expect(buttonClass).toContain('focus-ring');
      // A fixed height would win nothing back and would clip the taller row.
      expect(buttonClass).not.toMatch(/(^| )h-8( |$)/);
    }
  });

  it('keeps the action constants in use, because a constant nobody imports fixes nothing', () => {
    // These two shipped with the round that raised the floor and were imported
    // by NOTHING outside this file: the round reached only the footers it edited
    // by hand, and nineteen further actions went on spelling their own `h-8`.
    // A constant with no importer is indistinguishable from a deleted one, and
    // the CHANGELOG claimed the floor for the whole product.
    for (const constant of [
      'DIALOG_ACTION_HEIGHT_CLASS',
      'DIALOG_CANCEL_BUTTON_CLASS',
      'DIALOG_SUBMIT_BUTTON_CLASS',
    ]) {
      expect(importersOf(constant).length).toBeGreaterThan(0);
    }
  });

  it('supports split dialog action rows with the same sticky contract', () => {
    expect(DIALOG_SPLIT_FOOTER_CLASS).toContain('sticky');
    expect(DIALOG_SPLIT_FOOTER_CLASS).toContain('bottom-0');
    expect(DIALOG_SPLIT_FOOTER_CLASS).toContain('justify-between');
    expect(DIALOG_SPLIT_FOOTER_CLASS).toContain('border-t');
  });
});
