import { afterEach, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { pushCommand } from '@/state/history';
import type { PaletteCommand } from './commandPaletteCore';
import { forgetOfferedCommand, forgetPressedCommands, pressedCommandFor, readCommandFollowUp, rememberOfferedCommand, rememberPressedCommand } from './commandFollowUp';

const command = (group: string, title: string): PaletteCommand => ({ id: title, group, title, enabled: true, run: () => undefined });
const left = command('Image', 'Rotate 90° CCW'), right = command('Image', 'Rotate 90° CW'), flip = command('Image', 'Flip Horizontal');
const addStep = (label: string) => useEditorStore.setState(({ history }) => ({ history: pushCommand(history, { label, do: () => undefined, undo: () => undefined }) }));
const press = (pressed: PaletteCommand, words: string) => {
  rememberPressedCommand(pressed, words);
  addStep(pressed.title);
};
afterEach(forgetPressedCommands);

it('goes on from the last command that still stands: Undo makes it the one before, Redo brings it back', () => {
  useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Photo'));
  expect(pressedCommandFor('first')).toBeNull();
  press(flip, 'flip it');
  press(left, 'rotate left');
  expect(pressedCommandFor('second')?.id).toBe(left.id);
  useEditorStore.getState().undo();
  expect(pressedCommandFor('third')?.id).toBe(flip.id);
  // What a message goes on from stays, or its button would change once it is pressed.
  expect(pressedCommandFor('second')?.id).toBe(left.id);
  useEditorStore.getState().redo();
  expect(pressedCommandFor('fourth')?.id).toBe(left.id);
  useEditorStore.getState().undo();
  // A step from the menus takes the way back to it for good.
  addStep('Paint');
  expect(pressedCommandFor('fifth')?.id).toBe(flip.id);
  useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Other'));
  expect(pressedCommandFor('sixth')).toBeNull();
});

it('goes on from a button nobody pressed yet, and only for the photo it was shown for', () => {
  useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Photo'));
  press(flip, 'flip it');
  rememberOfferedCommand('one', left, 'rotate it left');
  rememberOfferedCommand('one', right, 'rotate it right');
  expect(pressedCommandFor('next')).toMatchObject({ id: right.id, words: 'rotate it right' });
  // "Never mind" takes that button away, and the one that was pressed is the last again.
  forgetOfferedCommand(pressedCommandFor('next')!);
  expect(pressedCommandFor('after never mind')?.id).toBe(flip.id);
  useEditorStore.getState().setDocument(createBlankDocument(10, 10, 'Other'));
  expect(pressedCommandFor('elsewhere')).toBeNull();
});

it('finds the opposite command by its name, and leaves a wish of its own alone', () => {
  const last = { ...left, words: 'rotate 90 degrees left' };
  const read = (words: string) => readCommandFollowUp([left, right, flip], words, last, () => []);
  expect(read('once more')?.commands).toEqual([left]);
  expect(read('the other way')).toEqual({ commands: [right], words: 'rotate 90 degrees right' });
  expect(read('make the sky blue')).toBeNull();
});
