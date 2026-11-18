// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { stepAskSetTiles } from './askSetTileKeys';

afterEach(cleanup);

function Review() {
  return <div onKeyDown={stepAskSetTiles}>
    <section data-ask-set-review="true">
      <article data-ask-set-tile="1"><button type="button">Keep 1</button></article>
      <article data-ask-set-tile="2"><button type="button" disabled>Keep 2</button></article>
      <article data-ask-set-tile="3"><input type="checkbox" aria-label="Include 3" /><button type="button">Keep 3</button></article>
      <input aria-label="Note" />
    </section>
    <button type="button">Elsewhere</button>
  </div>;
}

describe('stepAskSetTiles', () => {
  it('moves focus to the next or previous photo with a control, wrapping, and skipping a photo with none', () => {
    render(<Review />);
    const first = screen.getByRole('button', { name: 'Keep 1' });
    first.focus();
    fireEvent.keyDown(first, { key: ']' });
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Include 3' }));
    fireEvent.keyDown(document.activeElement!, { key: ']' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: '[' });
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Include 3' }));
  });

  it('leaves typing, chords and keys outside the set review alone', () => {
    render(<Review />);
    const note = screen.getByRole('textbox', { name: 'Note' });
    note.focus();
    expect(fireEvent.keyDown(note, { key: ']' })).toBe(true);
    expect(document.activeElement).toBe(note);
    const first = screen.getByRole('button', { name: 'Keep 1' });
    first.focus();
    fireEvent.keyDown(first, { key: ']', metaKey: true });
    expect(document.activeElement).toBe(first);
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    expect(fireEvent.keyDown(elsewhere, { key: ']' })).toBe(true);
    expect(document.activeElement).toBe(elsewhere);
  });
});
