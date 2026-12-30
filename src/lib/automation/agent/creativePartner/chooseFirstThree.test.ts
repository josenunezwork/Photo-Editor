import { describe, expect, it } from 'vitest';
import { chooseFirstThree, SHOW_THREE_FROM, type SmallPicture } from './chooseFirstThree';

type Color = readonly [number, number, number];

/** A product block on a backdrop, 32 pixels square; `noise` makes the backdrop uneven. */
function picture(id: string, back: Color, product: Color, noise = 0): SmallPicture {
  const size = 32, rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    const x = i % size, y = (i - x) / size, inside = x > 9 && x < 22 && y > 9 && y < 22;
    const shift = inside ? 0 : ((x * 7 + y * 13) % 5 - 2) * noise;
    (inside ? product : back).forEach((value, at) => { rgba[i * 4 + at] = value + shift; });
    rgba[i * 4 + 3] = 255;
  }
  return { id, width: size, height: size, rgba };
}

const easy = Array.from({ length: 12 }, (_, i) => picture(`easy-${i}`, [236, 236, 236], [120 + i, 60, 50]));

describe('the first three of a large set', () => {
  it('starts with the photo a new background is hardest on', () => {
    const three = chooseFirstThree([...easy.slice(0, 7), picture('busy', [120, 100, 80], [130, 105, 82], 34), ...easy.slice(7)], 'background');
    expect(three).toHaveLength(3);
    expect(three[0]).toMatchObject({ id: 'busy', hardest: true });
    expect(three.filter(({ hardest }) => hardest)).toHaveLength(1);
    expect(new Set(three.map(({ id }) => id)).size).toBe(3);
  });
  it('ends a new background with an easy photo, so that one of the three shows the wish', () => {
    const hard = Array.from({ length: 10 }, (_, i) => picture(`hard-${i}`, [120 - i * 6, 100, 80], [130, 105 + i * 5, 82], 30 + i));
    const three = chooseFirstThree([...hard, easy[0]!], 'background');
    expect(three[2]).toEqual({ id: 'easy-0', reason: 'easy', hardest: false });
    expect(chooseFirstThree([...hard, easy[0]!], 'other').some(({ reason }) => reason === 'easy')).toBe(false);
    // A photo without a small picture is shown too, but not in the easy one's place.
    const withUnread = chooseFirstThree([...hard, easy[0]!, { id: 'unread', width: 0, height: 0, rgba: null }], 'background');
    expect(withUnread.map(({ reason }) => reason).slice(1)).toEqual(['unread', 'easy']);
    expect(withUnread[0]!.hardest).toBe(true);
  });
  it('starts with the photo that burns out first where the wish is brighter', () => {
    expect(chooseFirstThree([...easy.map((_, i) => picture(`mid-${i}`, [120, 120, 120], [90 + i, 60, 50])), picture('pale', [228, 228, 226], [210, 208, 204])], 'brighter')[0]!.id).toBe('pale');
  });
  it('chooses the same three again, and takes a photo it cannot read for a hard one', () => {
    const set = [...easy, { id: 'unread', width: 0, height: 0, rgba: null }];
    expect(chooseFirstThree(set, 'background')).toEqual(chooseFirstThree(set, 'background'));
    expect(chooseFirstThree(set, 'background').map(({ id }) => id)).toContain('unread');
  });
  it('shows photos that are all alike without failing, and starts at ten', () => {
    expect(new Set(chooseFirstThree(Array.from({ length: SHOW_THREE_FROM }, (_, i) => picture(`same-${i}`, [200, 200, 200], [90, 60, 50])), 'other').map(({ id }) => id)).size).toBe(3);
    expect(SHOW_THREE_FROM).toBe(10);
  });
});
