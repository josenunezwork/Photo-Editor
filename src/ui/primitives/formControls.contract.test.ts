import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { choiceCard, choiceCardLabel } from './choiceCard';
import { FIELD_CLASS, TEXT_AREA_CLASS, TEXT_FIELD_CLASS } from './textFieldClass';

/** docs/DESIGN_SYSTEM.md, "Form controls": every field wears the shared face, and the marks stay visible in it. */
const sources = import.meta.glob<string>('/src/ui/**/*.tsx', { eager: true, import: 'default', query: '?raw' });

/**
 * Editors that open in place of the text they edit (a layer's name, a zoom figure, a project title), so they take that
 * text's own size; and the two composers, whose frame is the field.
 */
const IN_PLACE: Readonly<Record<string, number>> = {
  '/src/ui/automation/agentRun/creative/partner/AskComposer.tsx': 1,
  '/src/ui/canvas/overlay/CanvasViewBar.tsx': 1,
  '/src/ui/canvas/overlay/InlineTextInput.tsx': 1,
  '/src/ui/layout/CommandPalette.tsx': 1,
  '/src/ui/panels/AutomationPanel.tsx': 1,
  '/src/ui/panels/LayersPanel.tsx': 1,
  '/src/ui/panels/NavigatorPanel.tsx': 1,
  '/src/ui/panels/PropertiesPanel.tsx': 1,
  '/src/ui/panels/effect-settings-reuse-lazy/EffectSettingsReuse.tsx': 1,
  '/src/ui/panels/properties/custom/ChannelMixerMatrix.tsx': 1,
  '/src/ui/panels/properties/custom/FillBar.tsx': 1,
  '/src/ui/panels/recorded-lazy/RecordedAutomationSheet.tsx': 1,
  '/src/ui/projects/ProjectDetail.tsx': 1,
  '/src/ui/projects/project-methods-lazy/ProjectMethodRequest.tsx': 1,
};

/** A color swatch, whose picture is the choice, and Teach's cards, whose input is a sibling and not inside the label. */
const CHOSEN_EDGE_ELSEWHERE: readonly string[] = [
  '/src/ui/primitives/ColorSwatch.tsx',
  '/src/ui/projects/project-methods-lazy/ProjectMethodTeachStep.tsx',
];

/** The opening tag starting at `start`, with braces balanced so an arrow function's `>` does not end it. */
function openingTag(source: string, start: number): string {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const letter = source[index];
    if (letter === '{') depth += 1;
    else if (letter === '}') depth -= 1;
    else if (letter === '>' && depth === 0) return source.slice(start, index);
  }
  return source.slice(start);
}

/** Text-like fields whose `className` is spelled out at the call site instead of starting from the shared recipe. */
function handWrittenFields(source: string): number {
  let count = 0;
  for (const match of source.matchAll(/<(?:input|textarea|select)\s/g)) {
    const tag = openingTag(source, match.index);
    if (/type="(?:file|checkbox|radio|color|hidden|range)"/.test(tag)) continue;
    if (/className=(?:"|\{[`'])(?!\$\{[A-Za-z]*(?:FIELD|INPUT|field|input))/.test(tag)) count += 1;
  }
  return count;
}

describe('form controls', () => {
  it('has no hand-written field outside the primitives, except the in-place editors', () => {
    const found: Record<string, number> = {};
    for (const [path, source] of Object.entries(sources)) {
      if (path.includes('.test.') || path.startsWith('/src/ui/primitives/')) continue;
      const count = handWrittenFields(source);
      if (count > 0) found[path] = count;
    }
    expect(found).toEqual(IN_PLACE);
  });

  it('gives every field the same states', () => {
    for (const recipe of [FIELD_CLASS, TEXT_FIELD_CLASS, TEXT_AREA_CLASS]) {
      for (const size of ['dialog', 'panel'] as const) {
        const tokens = recipe[size].split(' ');
        for (const token of ['focus-ring', 'bg-control-fill', 'hover:bg-control-fill-hover', 'placeholder:text-muted',
          'aria-[invalid=true]:ring-danger', 'disabled:bg-[var(--button-disabled-fill)]']) expect(tokens).toContain(token);
      }
    }
  });

  it('draws every choice card from the one recipe: a fill at rest, an ink edge only when chosen', () => {
    const chosenEdge = 'shadow-[inset_0_0_0_1.5px_var(--accent)]';
    const spelledOut = Object.entries(sources)
      .filter(([path, source]) => !path.includes('.test.') && source.includes(chosenEdge)).map(([path]) => path);
    expect(spelledOut).toEqual(CHOSEN_EDGE_ELSEWHERE);
    for (const card of [choiceCard(false), choiceCardLabel(false)]) {
      expect(card.split(' ')).toContain('bg-control-fill');
      expect(card).not.toContain('var(--accent)');
    }
    for (const card of [choiceCard(true), choiceCardLabel(true)]) expect(card).toContain(chosenEdge);
  });

  it('starts the words of a dialog field and a panel field 8 px in, as a Select does', () => {
    for (const size of ['dialog', 'panel'] as const) for (const recipe of [FIELD_CLASS, TEXT_AREA_CLASS]) expect(recipe[size].split(' ')).toContain('px-2');
    expect(sources['/src/ui/primitives/Select.tsx']).toContain('px-2');
  });

  it('lets a check mark, a radio dot and a switch knob outrank the preflight reset', () => {
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).toMatch(/\n {2}input:where\(\[type='checkbox'\], \[type='radio'\]\) \{\s*color: var\(--on-accent\);/);
    expect(css).toMatch(/\n {2}input:where\(\[type='checkbox'\]\[role='switch'\]\) \{\s*padding: 2px;/);
    expect(css).toMatch(/\n {2}select:where\(:not\(\[multiple\], \[size\]\)\) \{\s*padding: 0 26px 0 8px;/);
  });

  it('keeps `ring-inset` a position and never a color', () => {
    // The palette has a color named `inset`; without this line Tailwind also paints every `ring-inset` with it.
    expect(readFileSync('tailwind.config.js', 'utf8')).toMatch(/ringColor: \{ inset: undefined \}/);
  });
});
