import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import * as styles from './projectButtonStyles';

const recipes = Object.entries(styles) as Array<[string, string]>;
const classes = (recipe: string) => recipe.split(' ');

/** Every export that is a whole button. `FOCUS_CARD` is a tile; the rest of the exports are lines, labels and links. */
const BUTTONS = ['PRIMARY', 'TINTED', 'SECONDARY', 'SECONDARY_LIFTED', 'GHOST', 'TOOLBAR_GHOST', 'ASK', 'GHOST_TOGGLE', 'DANGER_GHOST',
  'ICON_GHOST', 'CARD_KEEP', 'CHIP', 'ON_PHOTO_CHIP'] as const;

describe('section heading', () => {
  it('is the dialog section label, so a project page and a dialog share one heading look', () => {
    expect(styles.SECTION_HEADING).toBe(DIALOG_SECTION_LABEL_CLASS);
  });
});

describe('project button recipes', () => {
  it('exports only class strings, with no class twice', () => {
    expect(recipes.length).toBeGreaterThanOrEqual(BUTTONS.length + 6);
    for (const [name, recipe] of recipes) {
      expect(typeof recipe, name).toBe('string');
      expect(recipe, name).toBe(recipe.trim().replace(/\s+/g, ' '));
      expect(new Set(classes(recipe)).size, name).toBe(classes(recipe).length);
    }
  });

  it('gives every button the focus ring and the press response, and keeps its own colour transition', () => {
    for (const name of BUTTONS) {
      const recipe = styles[name];
      expect(classes(recipe), name).toContain('focus-ring');
      expect(classes(recipe), name).toContain('mo-press');
      // A surface drawn without `motion.css` still eases its hover.
      expect(recipe, name).toContain('transition-colors duration-150 ease-pro');
    }
  });

  it('leaves the press response off the review card, which is a whole tile', () => {
    expect(classes(styles.FOCUS_CARD)).not.toContain('mo-press');
  });

  it('gives the band line no side padding or margin: the seat it sits in has it', () => {
    expect(classes(styles.BAND_LINE)).toContain('min-h-7');
    for (const name of classes(styles.BAND_LINE)) expect(name).not.toMatch(/(?:^|:)(?:px|pl|pr|mx)-/);
  });

  it('packs the left-packed band line exactly as the band line, less `justify-between`', () => {
    expect(classes(styles.BAND_LINE_PACKED)).toEqual(classes(styles.BAND_LINE).filter(name => name !== 'justify-between'));
  });

  it('reserves a label\'s other width from `data-reserve`', () => {
    expect(classes(styles.RESERVE_LABEL)).toEqual(expect.arrayContaining(['inline-grid', 'after:invisible', 'after:h-0', 'after:content-[attr(data-reserve)]']));
  });

  it('leaves pressed, disabled and busy to `.btn`, where a busy button is exempt from the rule that greys a refused one', () => {
    const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
    // The refused look excludes `aria-busy`, so a button that is busy with its own press keeps its fill and its ring reads.
    expect(css).toContain(":root .btn.btn:is(:disabled, [aria-disabled='true']):not([aria-busy='true'], [data-swap-held]) {");
    expect(css).toContain(":root .btn.btn[aria-busy='true'] {");
    expect(styles.BUSY_FULL).toBe('aria-busy:aria-disabled:opacity-100');
    for (const name of BUTTONS.filter(button => !['CHIP', 'ON_PHOTO_CHIP'].includes(button))) {
      expect(classes(styles[name]), name).toContain('btn');
      expect(styles[name], name).not.toMatch(/disabled:(?:opacity|cursor)/);
    }
  });

  it('greys a disabled text link, which has no `.btn` to draw it', () => {
    expect(classes(styles.TEXT_LINK)).not.toContain('btn');
    expect(classes(styles.TEXT_LINK)).toEqual(expect.arrayContaining(['disabled:text-[var(--button-disabled-text)]', 'disabled:no-underline']));
    // A held link stays focusable (aria-disabled, busyRefusal) and must still look held.
    expect(classes(styles.TEXT_LINK)).toEqual(expect.arrayContaining(['aria-disabled:text-[var(--button-disabled-text)]', 'aria-disabled:no-underline']));
  });

  it('uses the bare radius and never an opacity modifier on a colour token', () => {
    for (const [name, recipe] of recipes) {
      expect(recipe, name).not.toContain('rounded-md');
      expect(recipe, name).not.toMatch(/\b(?:bg|text|border)-[a-z-]+\/\d/);
    }
  });
});
