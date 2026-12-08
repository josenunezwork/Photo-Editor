import { describe, expect, it } from 'vitest';
import { protectedNounsFromGoal, scatteredDefectRoute } from './scatteredSpecks';

describe('scattered small-defect routing', () => {
  it.each([
    ['crumbs on the table', 'crumbs', 'table'],
    ['crumbs', 'crumbs', null],
    ['bread crumbs', 'crumbs', null],
    ['the dust on the lens', 'dust', 'lens'],
    ['dust specks', 'dust', null],
    ['specks', 'specks', null],
    ['tiny white specks on the counter', 'specks', 'counter'],
    ['lint on the sweater', 'lint', 'sweater'],
    ['sawdust from the workbench', 'sawdust', 'workbench'],
    ['debris on the floor', 'debris', 'floor'],
    ['stray flecks', 'flecks', null],
    ['small particles', 'particles', null],
    ['grit', 'grit', null],
    ['crumb', 'crumb', null],
  ])('routes %j to the speck detector', (noun, head, surface) => {
    const route = scatteredDefectRoute(noun);
    expect(route).not.toBeNull();
    expect(route!.head).toBe(head);
    expect(route!.surface).toBe(surface);
  });

  it.each([
    'mug', 'green mug', 'white charging cable and its plugs', 'logo', 'watermark', 'dust jacket', 'dustpan', 'crumb cake',
    'scratches', 'stain', 'person', 'dust bag on the shelf', 'plate with crumbs',
  ])('keeps %j on the ordinary detector', noun => {
    expect(scatteredDefectRoute(noun)).toBeNull();
  });

  it('reads the polarity a person names', () => {
    expect(scatteredDefectRoute('white specks')!.polarity).toBe('light');
    expect(scatteredDefectRoute('dark specks on the counter')!.polarity).toBe('dark');
    expect(scatteredDefectRoute('crumbs')!.polarity).toBeNull();
  });

  it('knows singular from plural', () => {
    expect(scatteredDefectRoute('crumbs')!.plural).toBe(true);
    expect(scatteredDefectRoute('dust')!.plural).toBe(true);
    expect(scatteredDefectRoute('crumb')!.plural).toBe(false);
    expect(scatteredDefectRoute('speck on the lens')!.plural).toBe(false);
  });
});

describe('protected nouns in the goal', () => {
  it('reads the kept objects of the live mug request', () => {
    expect(protectedNounsFromGoal('Remove the crumbs from the table, keep the mug, spoon and plate exactly as they are.'))
      .toEqual(['mug', 'spoon', 'plate']);
  });

  it.each([
    ['Clean the dust off the desk but leave the keyboard alone', ['keyboard']],
    ['remove the lint except the buttons', ['buttons']],
    ['remove the crumbs without touching the knife or the fork', ['knife', 'fork']],
    ['remove the crumbs', []],
    ['remove the crumbs and keep it natural', []],
  ])('%j', (goal, nouns) => {
    expect(protectedNounsFromGoal(goal)).toEqual(nouns);
  });
});
