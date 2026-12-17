import { describe, expect, it } from 'vitest';
import { ASK_FOLLOW_UPS, ASK_STARTERS, askComposerLabel } from './askCopy';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { askStarterAvailableInArea } from './AskStartingPoints';
import { askComposerRestLines } from './askComposerRestLines';
import { ASK_COMPOSER_REST_COPY } from './askComposerRestCopy';

const served = new Set([...ASK_STARTERS, ...ASK_FOLLOW_UPS].map(starter => starter.text));

describe('askComposerRestLines', () => {
  it('starts with the field label and offers warmer, contrast and golden hour on a whole photo', () => {
    for (const continuation of [false, true]) {
      const lines = askComposerRestLines({ continuation, area: false, draft: false });
      expect(lines[0]).toEqual({ text: askComposerLabel(continuation), example: null });
      expect(lines.slice(1).map(line => line.example)).toEqual(['Make it warmer', 'Increase contrast', 'golden hour']);
    }
    expect(askComposerRestLines({ continuation: false, area: false, draft: false })[1]!.text).toBe('Try “make it warmer”');
  });

  it('asks the area question and offers only starters an area admits', () => {
    const lines = askComposerRestLines({ continuation: false, area: true, draft: false });
    expect(lines[0]).toEqual({ text: ASK_AREA_COPY.composerQuestion, example: null });
    const examples = lines.slice(1);
    expect(examples.length).toBe(3);
    for (const line of examples) {
      const starter = ASK_STARTERS.find(item => item.text === line.example)!;
      expect(starter).toBeDefined();
      expect(askStarterAvailableInArea(starter)).toBe(true);
    }
  });

  it('offers the draft follow-ups while a draft shows', () => {
    const lines = askComposerRestLines({ continuation: true, area: true, draft: true });
    expect(lines[0]!.text).toBe(ASK_AREA_COPY.composerQuestion);
    expect(lines.slice(1).map(line => line.example)).toEqual(['A bit more', 'A bit less', 'grain']);
  });

  it('never offers again a starter this thread already asked for, so a kept or discarded request is not suggested', () => {
    const afterWarmer = askComposerRestLines({ continuation: true, area: false, draft: false, asked: ['make it warmer'] });
    expect(afterWarmer.slice(1).map(line => line.example)).toEqual(['Increase contrast', 'golden hour', 'Make it brighter']);
    const afterContrast = askComposerRestLines({ continuation: true, area: false, draft: false, asked: ['make it warmer', ' increase contrast '] });
    expect(afterContrast.slice(1).map(line => line.example)).toEqual(['golden hour', 'Make it brighter', 'vignette']);
    const draft = askComposerRestLines({ continuation: true, area: false, draft: true, asked: ['grain'] });
    expect(draft.slice(1).map(line => line.example)).toEqual(['A bit more', 'A bit less', 'vignette']);
    for (const area of [false, true]) {
      const lines = askComposerRestLines({ continuation: true, area, draft: false, asked: ASK_STARTERS.slice(0, 3).map(item => item.text) });
      expect(lines.length).toBe(4);
      for (const line of lines.slice(1)) expect(ASK_STARTERS.slice(0, 3).map(item => item.text)).not.toContain(line.example);
    }
  });

  it('only ever offers words Ask serves on the device, shown with typographic quotes', () => {
    for (const continuation of [false, true]) for (const area of [false, true]) for (const draft of [false, true]) {
      for (const line of askComposerRestLines({ continuation, area, draft }).slice(1)) {
        expect(served.has(line.example!)).toBe(true);
        expect(line.text).toBe(ASK_COMPOSER_REST_COPY.tryExample(line.example!));
        expect(line.text).toMatch(/^Try “.+”$/u);
      }
    }
  });
});
