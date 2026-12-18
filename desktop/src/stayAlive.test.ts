import { describe, expect, it } from 'vitest';

import { aliveReason, closeAction, hiddenNotice, quitSheet, unsavedChangesMessage, type AliveReason } from './stayAlive';

const section = (answer: AliveReason | null) => ({ keepsAppAlive: () => answer });

describe('aliveReason', () => {
  it('is null with no hold and no watch, work with a hold, watch with a watch, and work when both', () => {
    expect(aliveReason([])).toBeNull();
    expect(aliveReason([{}, section(null)])).toBeNull();
    expect(aliveReason([section('work'), section(null)])).toBe('work');
    expect(aliveReason([section(null), section('watch')])).toBe('watch');
    expect(aliveReason([section('watch'), section('work')])).toBe('work');
    expect(aliveReason([section('work'), section('watch')])).toBe('work');
  });
});

describe('closeAction', () => {
  it('hides for work or a watch when not quitting', () => {
    expect(closeAction({ reason: 'work', quitting: false })).toBe('hide');
    expect(closeAction({ reason: 'watch', quitting: false })).toBe('hide');
  });

  it('closes when quitting, whatever keeps the app alive', () => {
    expect(closeAction({ reason: 'work', quitting: true })).toBe('close');
    expect(closeAction({ reason: 'watch', quitting: true })).toBe('close');
  });

  it('closes when nothing keeps the app alive', () => {
    expect(closeAction({ reason: null, quitting: false })).toBe('close');
    expect(closeAction({ reason: null, quitting: true })).toBe('close');
  });
});

describe('quitSheet', () => {
  it('a quit with work on asks in run words, Cancel the default and the Escape answer', () => {
    expect(quitSheet({ reason: 'work', kind: 'quit' })).toEqual({
      type: 'warning',
      message: 'Photos are still being worked on',
      detail: 'If you quit now, the work stops where it is. What has been made so far stays on this device.',
      buttons: ['Quit Anyway', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
  });

  it('promises no pause or resume, since the hold may be an export, which is cut', () => {
    expect(quitSheet({ reason: 'work', kind: 'quit' }).detail).not.toMatch(/pause|wait|resume|run/iu);
  });

  it('keeps the unsaved-changes sheet when no work is on, and for a close or reload', () => {
    for (const kind of ['quit', 'close', 'reload'] as const) {
      expect(quitSheet({ reason: null, kind })).toEqual(unsavedChangesMessage(kind));
      expect(quitSheet({ reason: 'watch', kind })).toEqual(unsavedChangesMessage(kind));
    }
    expect(quitSheet({ reason: 'work', kind: 'reload' })).toEqual(unsavedChangesMessage('reload'));
  });
});

describe('hiddenNotice', () => {
  it('says the app is still working, or still watching the folder by its granted name', () => {
    expect(hiddenNotice('work', 'Incoming')).toEqual({
      title: 'GIMPshop is still working',
      body: 'Closing the window doesn’t stop it. Click the Dock icon to see how it’s going.',
    });
    expect(hiddenNotice('watch', 'Incoming')).toEqual({
      title: 'GIMPshop is still watching “Incoming”',
      body: 'New photos are added while the window is closed. Click the Dock icon to open it.',
    });
    expect(hiddenNotice('watch', null).title).toBe('GIMPshop is still watching a folder');
  });

  it('uses none of the words the app never shows', () => {
    const text = JSON.stringify([hiddenNotice('work', null), hiddenNotice('watch', 'Incoming'), quitSheet({ reason: 'work', kind: 'quit' })]);
    expect(text).not.toMatch(/\b(kind|rule|taught|learned|proof|proven|held|brief|delivery|step|tool|computed|generated|free|confidence|shelf|stale|check)\b|%/iu);
  });
});
