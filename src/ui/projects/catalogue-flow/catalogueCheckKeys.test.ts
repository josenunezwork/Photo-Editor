// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CATALOGUE_CHECK_KEYS, catalogueCheckKeyAction } from './catalogueCheckKeys';

const event = (key: string, init: Partial<KeyboardEvent> = {}, target: EventTarget | null = document.body) =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target, ...init });

describe('check strip keys', () => {
  it('gives every action its own keys', () => {
    const keys = Object.values(CATALOGUE_CHECK_KEYS).flat();
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('maps one key to one decision, in either case', () => {
    expect(catalogueCheckKeyAction(event('o'))).toBe('original');
    expect(catalogueCheckKeyAction(event('O'))).toBe('original');
    expect(catalogueCheckKeyAction(event('l'))).toBe('left-out');
    expect(catalogueCheckKeyAction(event('a'))).toBe('ask');
    expect(catalogueCheckKeyAction(event('ArrowRight'))).toBe('next');
    expect(catalogueCheckKeyAction(event('ArrowLeft'))).toBe('previous');
    expect(catalogueCheckKeyAction(event('u'))).toBe('undo');
    expect(catalogueCheckKeyAction(event('Escape'))).toBe('close');
  });
  it('ignores other keys, modified keys and typing in a field', () => {
    expect(catalogueCheckKeyAction(event('x'))).toBeNull();
    expect(catalogueCheckKeyAction(event('Enter'))).toBeNull();
    expect(catalogueCheckKeyAction(event(' '))).toBeNull();
    for (const modifier of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey'] as const) {
      expect(catalogueCheckKeyAction(event('o', { [modifier]: true }))).toBeNull();
    }
    expect(catalogueCheckKeyAction(event('o', {}, document.createElement('input')))).toBeNull();
  });
});
