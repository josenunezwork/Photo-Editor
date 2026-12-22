import { describe, expect, it } from 'vitest';
import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { readAskPhotoFacts, type AskPhotoFacts } from '@/ui/canvas/agent/partner/askPhotoFacts';
import { ASK_JOB_LIST_COPY, ASK_JOB_LOOKS, ASK_JOBS_DEFAULT, ASK_JOBS_MORE } from './askJobListCopy';
import { askJobList } from './askJobRows';
import { fitAskStarters, readAskProjectWants } from './askStarterFit';

type Rgba = readonly [number, number, number, number];
/** A brown product on one backdrop, drawn in memory and read the way the plain thumbnail is. */
const factsOn = (backdrop: Rgba): AskPhotoFacts => {
  const width = 64, height = 48, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    data.set(x >= 20 && x < 44 && y >= 12 && y < 36 ? [150, 60, 40, 255] : backdrop, (y * width + x) * 4);
  }
  return readAskPhotoFacts({ width, height, data });
};
const WHITE = factsOn([255, 255, 255, 255]), GREY = factsOn([232, 232, 232, 255]), SCENE = factsOn([40, 90, 50, 255]), CUTOUT = factsOn([0, 0, 0, 0]);
const NO_WANTS = { background: null, shadow: null } as const;
const brief = (parts: Partial<Record<'keep' | 'avoid' | 'successChecks', string[]>> & { objective?: string }) =>
  mapProjectBriefRules({ objective: '', keep: [], avoid: [], successChecks: [], ...parts } as unknown as Parameters<typeof mapProjectBriefRules>[0]);
const fit = (over: Partial<Parameters<typeof fitAskStarters>[0]> = {}) =>
  fitAskStarters({ photoId: 'p', facts: SCENE, subjectStatus: 'ready', rules: brief({}), wants: NO_WANTS, ...over });
const ids = (over: Partial<Parameters<typeof fitAskStarters>[0]> = {}) => askJobList({ text: '', engine: 'on', fit: fit(over) })!.map(row => row.id);

describe('the photo chooses the starters', () => {
  it('keeps the catalogue order for an ordinary scene, and while nothing is known', () => {
    const usual = ['clean-up', 'white-background', 'remove', 'blur-background', 'shadow', 'looks'];
    expect(ids()).toEqual(usual);
    expect(ids({ facts: null, subjectStatus: null })).toEqual(usual);
  });

  it('offers neither White background nor Blur background on a photo already on white', () => {
    expect(ids({ facts: WHITE })).toEqual(['clean-up', 'remove', 'shadow', 'brighter', 'warmer', 'looks']);
  });

  it('leads with White background on a light sweep that is not white, and has nothing to blur there', () => {
    expect(ids({ facts: GREY })).toEqual(['white-background', 'clean-up', 'remove', 'shadow', 'brighter', 'looks']);
  });

  it('leads with White background on a cutout', () => {
    expect(ids({ facts: CUTOUT })).toEqual(['white-background', 'clean-up', 'remove', 'shadow', 'brighter', 'looks']);
  });

  it('leaves Add a shadow out where no subject was found, but not on a product backdrop or before the search ends', () => {
    expect(ids({ subjectStatus: 'no-subject' })).not.toContain('shadow');
    expect(ids({ subjectStatus: 'no-subject', facts: GREY })).toContain('shadow');
    expect(ids({ subjectStatus: 'unavailable' })).toContain('shadow');
  });
});

describe('the project chooses the starters', () => {
  it('leads with White background when the instructions or the Look ask for white, unless the photo has it', () => {
    const wants = readAskProjectWants(brief({ objective: 'White background, no harsh light' }).noted, null);
    expect(wants).toEqual({ background: 'white', shadow: null });
    expect(ids({ wants })[0]).toBe('white-background');
    expect(ids({ wants, facts: WHITE })).not.toContain('white-background');
    expect(readAskProjectWants([], 'White · Square · Roomy framing').background).toBe('white');
  });

  it('puts White background behind the other jobs when the Look is another colour', () => {
    const wants = readAskProjectWants(['White background'], 'Light grey · Square');
    expect(wants.background).toBe('other');
    expect(ids({ wants, facts: GREY }).slice(0, 3)).toEqual(['clean-up', 'remove', 'shadow']);
    expect(ids({ wants, facts: GREY })).not.toContain('white-background');
  });

  it('raises Add a shadow for a Look with one and lowers it for a Look that takes shadows off', () => {
    expect(ids({ wants: readAskProjectWants([], 'White · Square · soft shadow') }).slice(0, 2)).toEqual(['white-background', 'shadow']);
    expect(ids({ wants: readAskProjectWants(['Add a natural shadow'], null) }).slice(0, 2)).toEqual(['clean-up', 'shadow']);
    expect(ids({ wants: readAskProjectWants([], 'White · Square · shadow removed'), facts: WHITE })).not.toContain('shadow');
  });

  it('reads no wish into words that refuse it or only mention it', () => {
    for (const line of ['Avoid white backgrounds', 'Do not use a white background', 'Never on white', 'White mugs with blue labels', 'Avoid soft shadows']) {
      expect(readAskProjectWants([line], null), line).toEqual(NO_WANTS);
    }
    expect(readAskProjectWants([], 'White mugs')).toEqual(NO_WANTS);
  });

  it('leaves out every job the instructions would refuse', () => {
    expect(ids({ rules: brief({ keep: ['Never change label colours'] }) })).toEqual(['remove', 'shadow']);
    const keepWhite = brief({ keep: ['Keep the background white'] });
    // On a light backdrop the edit is confined to the product; elsewhere every colour change is refused.
    expect(ids({ rules: keepWhite, facts: WHITE })).toEqual(['clean-up', 'remove', 'shadow', 'brighter', 'warmer', 'looks']);
    expect(ids({ rules: keepWhite, facts: SCENE })).toEqual(['remove', 'shadow']);
  });
});

describe('what the fit never changes', () => {
  const every = [WHITE, GREY, SCENE, CUTOUT].flatMap(facts => [NO_WANTS, { background: 'white', shadow: 'add' }, { background: 'other', shadow: 'remove' }]
    .map(wants => fit({ facts, wants: wants as Parameters<typeof fitAskStarters>[0]['wants'] })));

  it('sends each job’s own words, and Remove keeps its Paid badge', () => {
    const catalogue = [...ASK_JOBS_DEFAULT, ...ASK_JOBS_MORE];
    for (const value of every) {
      const rows = askJobList({ text: '', engine: 'on', fit: value })!;
      for (const row of rows) expect(row.text).toBe(catalogue.find(job => job.id === row.id)!.text);
      expect(rows.find(row => row.id === 'remove')).toMatchObject({ paid: true, tag: ASK_JOB_LIST_COPY.paid, action: 'write' });
      expect(rows.length).toBeLessThanOrEqual(6);
      expect(rows.at(-1)!.id).toBe('looks');
    }
  });

  it('lists the same rows for typed words and for a marked area on every photo', () => {
    for (const text of ['w', 'white', 'bg', 'shadow', 'blur', ASK_JOB_LOOKS[0]!.name]) {
      for (const value of every) expect(askJobList({ text, engine: 'on', fit: value })).toEqual(askJobList({ text, engine: 'on' }));
    }
    for (const value of every) expect(askJobList({ text: '', engine: 'on', area: true, fit: value })).toEqual(askJobList({ text: '', engine: 'on', area: true }));
  });
});
