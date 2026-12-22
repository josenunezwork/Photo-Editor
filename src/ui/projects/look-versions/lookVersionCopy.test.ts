import { describe, expect, it } from 'vitest';
import { DELETED_LOOKS_COPY, LOOK_CHANGE_COPY, LOOK_VERSION_FACTS, lookDeleteText, lookVersionDeleteText, type LookVersionFacts } from './lookVersionCopy';
import type { LookVersionUse } from './lookVersionUse';

const TRUE: LookVersionFacts = { undoStillWorks: true, draftsStillKeepable: true };
const FALSE: LookVersionFacts = { undoStillWorks: false, draftsStillKeepable: false };
const use = (kept: number, drafts: number, running = false): LookVersionUse => ({ kept, drafts, running });
const text = (u: LookVersionUse | null, facts = TRUE, newestContent = true) => lookVersionDeleteText('Catalogue White', 4, u, facts, newestContent).text;

describe('lookVersionDeleteText', () => {
  it('says what the tests of a hand delete showed', () => {
    expect(LOOK_VERSION_FACTS).toEqual({ undoStillWorks: true, draftsStillKeepable: true });
  });

  it('a version nothing was made with', () => {
    expect(text(use(0, 0))).toBe('Delete Catalogue White, version 4? No photo in this project was made with it. This cannot be undone.');
  });

  it('kept photos only', () => {
    expect(text(use(212, 0))).toBe('Delete Catalogue White, version 4? 212 kept photos were made with it. They stay as they are, and Undo '
      + 'works on them as before. You won’t be able to use this version again. This cannot be undone.');
    expect(text(use(1, 0))).toBe('Delete Catalogue White, version 4? 1 kept photo was made with it. It stays as it is, and Undo works on it as before. '
      + 'You won’t be able to use this version again. This cannot be undone.');
    expect(text(use(1472, 0))).toContain('1,472 kept photos were made with it.');
    expect(text(use(212, 0), FALSE)).toContain('They stay as they are. Undo will no longer work on them.');
    expect(text(use(1, 0), FALSE)).toContain('It stays as it is. Undo will no longer work on it.');
  });

  it('kept photos and drafts', () => {
    expect(text(use(212, 14))).toBe('Delete Catalogue White, version 4? 212 kept photos and 14 drafts were made with it. The kept photos stay as '
      + 'they are, and Undo works on them as before. The drafts can still be kept. You won’t be able to use this version again. This cannot be undone.');
    expect(text(use(1, 1))).toBe('Delete Catalogue White, version 4? 1 kept photo and 1 draft were made with it. The kept photo stays as it is, '
      + 'and Undo works on it as before. The draft can still be kept. You won’t be able to use this version again. This cannot be undone.');
    expect(text(use(212, 14), FALSE)).toContain('The kept photos stay as they are. Undo will no longer work on them. The drafts can no longer be kept.');
  });

  it('drafts only', () => {
    expect(text(use(0, 1))).toBe('Delete Catalogue White, version 4? 1 draft was made with it. It can still be kept. '
      + 'You won’t be able to use this version again. This cannot be undone.');
    expect(text(use(0, 14))).toContain('14 drafts were made with it. They can still be kept.');
    expect(text(use(0, 14), FALSE)).toContain('They can no longer be kept.');
  });

  it('says nothing about keeping drafts of a version a newer saved version of other content has replaced', () => {
    // Keep already refuses those drafts (stale-look), so "still" would be untrue whatever the delete does.
    expect(text(use(0, 3), TRUE, false)).toBe('Delete Catalogue White, version 4? 3 drafts were made with it. '
      + 'You won’t be able to use this version again. This cannot be undone.');
    expect(text(use(2, 1), TRUE, false)).toBe('Delete Catalogue White, version 4? 2 kept photos and 1 draft were made with it. The kept photos stay '
      + 'as they are, and Undo works on them as before. You won’t be able to use this version again. This cannot be undone.');
    expect(text(use(0, 3), FALSE, false)).toContain('They can no longer be kept.');
  });

  it('blocks only while a run uses the version', () => {
    expect(lookVersionDeleteText('Catalogue White', 4, use(212, 14, true), TRUE, true))
      .toEqual({ text: 'A run is using Catalogue White, version 4 now. Delete it after the run finishes.', blocked: true });
    for (const u of [use(0, 0), use(212, 0), use(212, 14), use(0, 3), null]) {
      expect(lookVersionDeleteText('Catalogue White', 4, u, TRUE, false).blocked).toBe(false);
    }
  });

  it('says so when the runs could not be read', () => {
    expect(text(null)).toBe('Delete Catalogue White, version 4? This device could not read which photos were made with it. This cannot be undone.');
  });
});

describe('LOOK_CHANGE_COPY', () => {
  it('the change line at 0, 1 and many', () => {
    expect(LOOK_CHANGE_COPY.line(0)).toBe('');
    expect(LOOK_CHANGE_COPY.line(1)).toBe('1 kept photo would be redone. It stays as it is until you keep the new result.');
    expect(LOOK_CHANGE_COPY.line(1472)).toBe('1,472 kept photos would be redone. They stay as they are until you keep the new results.');
    expect(LOOK_CHANGE_COPY.goBack).toBe('Go Back to the Previous Version');
  });
});

it('no string speaks of proofs, staleness, steps, rules, checks or per cents', () => {
  const all: string[] = [LOOK_CHANGE_COPY.line(1), LOOK_CHANGE_COPY.line(1472), LOOK_CHANGE_COPY.goBack];
  for (const facts of [TRUE, FALSE, { undoStillWorks: true, draftsStillKeepable: false }, { undoStillWorks: false, draftsStillKeepable: true }]) {
    for (const u of [use(0, 0), use(1, 0), use(5, 0), use(1, 1), use(5, 5), use(0, 1), use(0, 5), use(1, 1, true), null]) {
      for (const newest of [true, false]) all.push(lookVersionDeleteText('Catalogue White', 4, u, facts, newest).text);
    }
  }
  for (const line of all) expect(line).not.toMatch(/proof|proven|stale|step|rule|check|%|per ?cent/i);
});

describe('lookDeleteText', () => {
  const ask = (u: LookVersionUse | null, versions = 3, options = { unattended: false }) => lookDeleteText('Catalogue White', versions, u, options);

  const END = 'You can restore it until you delete it permanently.';

  it('says where the look goes, what stays, and that it can come back', () => {
    expect(ask(use(5, 1)).text).toBe('Move “Catalogue White” and all 3 of its versions to Recently deleted? 5 kept photos and 1 draft were made with it. The kept photos '
      + `stay as they are, and Undo works on them as before. The draft can still be kept. ${END}`);
    expect(ask(use(1, 0), 1).text).toBe(`Move “Catalogue White” to Recently deleted? 1 kept photo was made with it. The kept photo stays as it is, and Undo works on it as before. ${END}`);
    expect(ask(use(0, 0), 1).text).toBe(`Move “Catalogue White” to Recently deleted? No photo in this project was made with it. ${END}`);
    expect(ask(null, 1).text).toBe(`Move “Catalogue White” to Recently deleted? This device could not read which photos were made with it. ${END}`);
    for (const text of [ask(use(5, 1)).text, ask(null).text]) expect(text).not.toContain('cannot be undone');
  });

  it('names unattended runs where they exist', () => {
    expect(ask(use(0, 0), 1, { unattended: true }).text).toContain(`A watched folder or scheduled run set to use it will not run while it is there. ${END}`);
  });

  it('waits for a run that uses any version', () => {
    expect(ask(use(1, 0, true))).toEqual({ text: 'A run is using “Catalogue White” now. Delete it after the run finishes.', blocked: true });
  });
});

it('says the permanent delete is final, and uses the deleted projects’ words', () => {
  expect(DELETED_LOOKS_COPY.permanentBody('Catalogue White', 3)).toBe('Permanently delete “Catalogue White” and all 3 of its versions? This cannot be undone. '
    + 'Photos kept with it stay as they are, and Undo works on them as before.');
  expect(DELETED_LOOKS_COPY.permanentBody('Catalogue White', 1)).toContain('Permanently delete “Catalogue White”? This cannot be undone.');
  expect(DELETED_LOOKS_COPY.permanentFacts(3).map(fact => fact.label)).toContain('This cannot be undone');
  expect(DELETED_LOOKS_COPY.moved('Catalogue White')).toBe('“Catalogue White” moved to Recently deleted');
  expect(DELETED_LOOKS_COPY.meta(1, 'Just now')).toBe('1 version · Deleted just now');
  expect(DELETED_LOOKS_COPY.retained).toBe('Deleted looks stay here until you delete them permanently. Restore brings back every version.');
});
