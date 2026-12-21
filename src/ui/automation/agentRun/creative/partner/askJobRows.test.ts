import { describe, expect, it } from 'vitest';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { ASK_MORE_MOODS, ASK_STARTERS, isOpenEndedStarter } from './askCopy';
import { askJobAdmittedInArea, askJobKinds, askJobList, askJobLooks, askJobMatch, askJobThumbnailStarters } from './askJobRows';
import { ASK_JOB_LIST_COPY, ASK_JOB_LOOKS, ASK_JOBS_DEFAULT, ASK_JOBS_MORE, ASK_JOBS_SET } from './askJobListCopy';

const names = (rows: ReturnType<typeof askJobList>) => rows?.map(row => row.name) ?? null;

describe('the job list for an empty box', () => {
  it('shows six jobs a shop owner recognises, Clean up first as the hero and one Looks row last', () => {
    const rows = askJobList({ text: '', engine: 'on' })!;
    expect(names(rows)).toEqual(['Clean up', 'White background', 'Remove something…', 'Blur background', 'Add a shadow', 'Styles']);
    expect(rows.length).toBeLessThanOrEqual(6);
    expect(rows.filter(row => row.action === 'open-looks')).toHaveLength(1);
    expect(rows.map(row => row.hero)).toEqual([true, false, false, false, false, false]);
    // The hero is drawn from the measured correction's own thumbnail; engine rows show the photo as it is.
    expect(rows[0]!.thumb).toBe('enhance');
    expect(rows.filter(row => row.engine).map(row => row.thumb)).toEqual([null, null]);
  });

  it('lists engine jobs with the engine off, tagged, and choosing one opens set-up instead of sending', () => {
    const rows = askJobList({ text: '', engine: 'off' })!;
    const engineRows = rows.filter(row => row.engine);
    expect(engineRows.map(row => row.name)).toEqual(['Remove something…', 'Add a shadow']);
    for (const row of engineRows) {
      expect(row.tag).toBe(ASK_JOB_LIST_COPY.needsEngine);
      expect(row.action).toBe('open-setup');
      expect(row.thumb).toBeNull();
    }
    expect(askJobList({ text: 'recolor', engine: 'off' })![0]!.action).toBe('open-setup');
    expect(rows.filter(row => !row.engine).every(row => row.tag === null)).toBe(true);
  });

  it('with the engine on, an open-ended job writes its words and a paid job keeps its badge', () => {
    const rows = askJobList({ text: '', engine: 'on' })!;
    const remove = rows.find(row => row.id === 'remove')!;
    expect(remove).toMatchObject({ action: 'write', paid: true, tag: ASK_JOB_LIST_COPY.paid });
    expect(isOpenEndedStarter(remove.text)).toBe(true);
    expect(rows.find(row => row.id === 'shadow')).toMatchObject({ action: 'send', paid: false, tag: null });
    expect(rows.find(row => row.id === 'white-background')).toMatchObject({ action: 'send', engine: false, previews: false });
    expect(rows[0]).toMatchObject({ action: 'send', previews: true });
  });

  it('drops a job that would repeat what was just kept, drafted, discarded or refused, and fills its place', () => {
    const rows = askJobList({ text: '', engine: 'on', recent: ['gaussian-blur', 'shadow'] })!;
    expect(names(rows)).toEqual(['Clean up', 'White background', 'Remove something…', 'Brighter', 'Warmer', 'Styles']);
    const measured = { operations: [{ kind: 'exposure' }] } as never;
    expect(askJobList({ text: '', engine: 'on', measuredEnhance: measured, recent: new Set(['exposure']) })!.map(row => row.id))
      .toEqual(['white-background', 'remove', 'blur-background', 'shadow', 'warmer', 'looks']);
    expect(askJobList({ text: 'blur', engine: 'on', recent: ['gaussian-blur'] })).toBeNull();
  });

  it('leaves out a job whose look cannot be made on this photo', () => {
    const rows = askJobList({ text: '', engine: 'on', looks: { enhance: null } })!;
    expect(rows[0]!.name).toBe('White background');
    expect(rows[0]!.hero).toBe(true);
  });
});

describe('typing filters the same list', () => {
  it('matches word prefixes of the name first, then synonyms', () => {
    expect(names(askJobList({ text: 'whi', engine: 'on' }))![0]).toBe('White background');
    expect(names(askJobList({ text: 'white', engine: 'on' }))).toEqual(['White background']);
    expect(names(askJobList({ text: 'bg', engine: 'on' }))).toEqual(['White background', 'Blur background', 'Darken background']);
    expect(names(askJobList({ text: 'plain', engine: 'on' }))).toEqual(['White background']);
    for (const word of ['erase', 'delete']) expect(names(askJobList({ text: word, engine: 'on' }))).toEqual(['Remove something…']);
    // A name match outranks a synonym match: "b" starts Blur, Brighter and both backgrounds before anything else.
    expect(names(askJobList({ text: 'bl', engine: 'on' }))![0]).toBe('Blur background');
    expect(askJobList({ text: '  whi ', engine: 'on' })!.every(row => !row.hero)).toBe(true);
  });

  it('finds a look by its name without opening Looks', () => {
    expect(names(askJobList({ text: 'noir', engine: 'on' }))).toEqual(['Noir']);
    // The row is named Styles; typing "look" still finds it by synonym, after the look whose name holds the word.
    expect(names(askJobList({ text: 'look', engine: 'on' }))!.slice(0, 2)).toEqual(['Night look', 'Styles']);
  });

  it('returns null when nothing fits, so Enter sends the words', () => {
    expect(askJobList({ text: 'make the label read SALE', engine: 'on' })).toBeNull();
    expect(askJobList({ text: 'ite', engine: 'on' })).toBeNull();
    expect(askJobMatch(ASK_JOBS_DEFAULT[1]!, 'white back')).toBe(0);
    expect(askJobMatch(ASK_JOBS_DEFAULT[1]!, 'background white')).toBe(1);
    expect(askJobMatch(ASK_JOBS_DEFAULT[1]!, 'plain bg')).toBe(2);
  });

  it('never shows more than six rows', () => {
    for (const text of ['', 'b', 'c', 'look', 'mood']) expect((askJobList({ text, engine: 'on' }) ?? []).length).toBeLessThanOrEqual(6);
  });
});

describe('with an area marked', () => {
  it('holds only jobs admitted for an area, Remove first', () => {
    const rows = askJobList({ text: '', engine: 'on', area: true })!;
    expect(rows[0]!.id).toBe('remove');
    expect(rows.map(row => row.id)).toEqual(['remove', 'recolor', 'brighter', 'warmer', 'contrast']);
    expect(rows.some(row => row.hero || row.previews || row.action === 'open-looks')).toBe(false);
    const admitted: readonly string[] = CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1;
    for (const job of [...ASK_JOBS_DEFAULT, ...ASK_JOBS_MORE, ...ASK_JOB_LOOKS]) {
      const kinds = askJobKinds(job);
      const expected = job.area === true || (job.route === 'device' && !job.subject && kinds.length > 0 && kinds.every(kind => admitted.includes(kind)));
      expect(askJobAdmittedInArea(job), job.id).toBe(expected);
      const typed = askJobList({ text: job.name, engine: 'on', area: true });
      expect((typed ?? []).some(row => row.id === job.id), job.id).toBe(expected);
    }
    for (const id of ['white-background', 'blur-background', 'shadow', 'looks']) {
      expect(askJobAdmittedInArea(ASK_JOBS_DEFAULT.find(job => job.id === id)!), id).toBe(false);
    }
  });

  it('offers Clean up there only when the measured correction is all regional', () => {
    const regional = { operations: [{ kind: 'exposure' }] } as never;
    const whole = { operations: [{ kind: 'exposure' }, { kind: 'crop' }] } as never;
    expect(askJobList({ text: '', engine: 'on', area: true, measuredEnhance: regional })!.at(-1)!.id).toBe('clean-up');
    expect(askJobList({ text: '', engine: 'on', area: true, measuredEnhance: whole })!.some(row => row.id === 'clean-up')).toBe(false);
  });
});

describe('project mode', () => {
  it('shows the four set jobs, filtered the same way', () => {
    const rows = askJobList({ text: '', engine: 'off', jobs: 'set' })!;
    expect(names(rows)).toEqual(['Make these consistent', 'White background', 'Even out the lighting', 'Sharper']);
    expect(rows.every(row => row.thumb === null && !row.hero && !row.previews && row.action === 'send')).toBe(true);
    expect(names(askJobList({ text: 'sharp', engine: 'off', jobs: 'set' }))).toEqual(['Sharper']);
    expect(askJobList({ text: 'noir', engine: 'off', jobs: 'set' })).toBeNull();
    expect(ASK_JOBS_SET).toHaveLength(4);
  });

  it('drops Make these consistent for a set of one photo only', () => {
    expect(names(askJobList({ text: '', engine: 'off', jobs: 'set', setSize: 1 }))).toEqual(['White background', 'Even out the lighting', 'Sharper']);
    expect(names(askJobList({ text: '', engine: 'off', jobs: 'set', setSize: 2 }))?.[0]).toBe('Make these consistent');
    expect(askJobList({ text: 'consistent', engine: 'off', jobs: 'set', setSize: 1 })).toBeNull();
  });
});

describe('the catalogue', () => {
  it('takes the words of each hover-preview job from the starter catalogue, and no two jobs share an id', () => {
    for (const job of [...ASK_JOBS_DEFAULT, ...ASK_JOBS_MORE, ...ASK_JOB_LOOKS].filter(item => item.route === 'device' && !item.subject)) {
      const source = [...ASK_STARTERS, ...ASK_MORE_MOODS].find(starter => starter.text === job.text);
      expect(source, job.id).toBeTruthy();
    }
    const ids = [...ASK_JOBS_DEFAULT, ...ASK_JOBS_MORE, ...ASK_JOB_LOOKS].map(job => job.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts every mood look in the filmstrip, minus any that cannot be made on this photo', () => {
    expect(askJobLooks({ engine: 'on' }).map(row => row.name)).toEqual(ASK_JOB_LOOKS.map(job => job.name));
    expect(askJobLooks({ engine: 'on' }).map(row => row.name)).toContain('Noir');
    expect(askJobLooks({ engine: 'on', looks: { noir: null } }).map(row => row.name)).not.toContain('Noir');
    expect(askJobLooks({ engine: 'on' }).every(row => row.action === 'send' && row.previews)).toBe(true);
  });

  it('asks the thumbnail renderer for three pictures on arrival and every look only once the filmstrip opens', () => {
    const closed = askJobThumbnailStarters({ area: false, looksOpen: false });
    expect(closed.starters.map(starter => starter.text)).toEqual(['enhance', ASK_JOB_LOOKS[0]!.text]);
    expect(closed.subjectStarters.map(starter => starter.id)).toEqual(['white-background', 'blur-background']);
    const open = askJobThumbnailStarters({ area: false, looksOpen: true });
    expect(open.starters.map(starter => starter.text)).toEqual(['enhance', ...ASK_JOB_LOOKS.map(job => job.text)]);
    const area = askJobThumbnailStarters({ area: true, looksOpen: false });
    expect(area.subjectStarters).toEqual([]);
    expect(area.starters.map(starter => starter.id)).toEqual(expect.arrayContaining(['brighter', 'warmer', 'contrast']));
    expect(area.starters.some(starter => starter.id === 'clean-up')).toBe(false);
    expect(askJobThumbnailStarters({ area: true, looksOpen: false, cleanUpInArea: true }).starters[0]!.id).toBe('clean-up');
  });
});
