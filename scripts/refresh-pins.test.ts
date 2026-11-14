import { describe, expect, it } from 'vitest';
import { isSourceFile, menuCheckEnvironment, pinRevision, sourcePaths, sourceRow } from './refresh-pins.mjs';

describe('mechanical source pin planning', () => {
  it('includes new source files and excludes tests and files outside src', () => {
    expect(isSourceFile('src/editor.ts')).toBe(true);
    expect(isSourceFile('src/editor.test.ts')).toBe(false);
    expect(isSourceFile('src/editor.spec.ts')).toBe(false);
    expect(isSourceFile('src/editor.testFixture.ts')).toBe(false);
    expect(isSourceFile('src/test/setup.ts')).toBe(false);
    expect(isSourceFile('scripts/editor.ts')).toBe(false);
    expect(sourcePaths(['index.html', 'src/removed.ts'], ['src/new.ts', 'src/new.test.ts'], path => path !== 'src/removed.ts'))
      .toEqual(['index.html', 'src/new.ts']);
  });

  it('records HEAD on refresh and accepts only matching valid prior revisions on check', () => {
    const previous = 'a'.repeat(40), head = 'b'.repeat(40);
    expect(pinRevision({ qualifiedBase: previous, editorRevision: previous }, head, false)).toBe(head);
    expect(pinRevision({ qualifiedBase: previous, editorRevision: previous }, head, true)).toBe(previous);
    expect(pinRevision({ qualifiedBase: head, editorRevision: previous }, head, true)).toBe(head);
    expect(pinRevision({ qualifiedBase: 'bad', editorRevision: 'bad' }, head, true)).toBe(head);
  });

  it('hashes exact bytes and projects package scripts before recording metadata', () => {
    const first = Buffer.from('{"name":"editor","scripts":{"test":"one"}}');
    const second = Buffer.from('{"name":"editor","scripts":{"test":"two"}}');
    const projected = sourceRow('package.json', first, { projection: 'ordered-non-scripts-v1' });
    expect(sourceRow('package.json', second, { projection: 'ordered-non-scripts-v1' })).toEqual(projected);
    expect(projected.projection).toBe('ordered-non-scripts-v1');
    expect(sourceRow('src/editor.ts', first).sha256).not.toBe(sourceRow('src/editor.ts', second).sha256);
    expect(sourceRow('src/editor.ts', first).bytes).toBe(first.length);
  });


  it('disables inherited menu update mode in checks while preserving other environment', () => {
    expect(menuCheckEnvironment({ UPDATE_MENU_TREE_PIN: '1', PATH: '/bin' }))
      .toEqual({ UPDATE_MENU_TREE_PIN: '0', PATH: '/bin' });
    expect(menuCheckEnvironment({}).UPDATE_MENU_TREE_PIN).toBe('0');
  });

});
