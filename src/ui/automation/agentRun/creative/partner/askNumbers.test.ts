import { describe, expect, it } from 'vitest';
import { lightSaid, placeNamed } from '@/lib/automation/agent/creativePartner/hand/placeWords';
import { seatNumbers } from '@/ui/canvas/hand/numberSeats';

describe('Ask numbers the places it finds', () => {
  it.each([
    ['take out the stain', 'stain'], ['Remove the coffee stain on the lampshade, please', 'stain'], ['there is a spot on the wall', 'stain'], ['Somebody spilled wine on the rug. Clean it.', 'stain'],
    ['Remove the scratch on the wall', 'thin line'], ['there is a stray hair on the shirt. Remove it.', 'thin line'], ['her face is too dark', 'dark face'], ['brighten the dark face', 'dark face'], ['His face is in shadow, lighten it', 'dark face'],
    ['the shoe has no shadow', 'missing shadow'], ['add the missing shadow', 'missing shadow'], ['The cup floats. The light comes from the left.', 'missing shadow'],
  ])('%s', (words, fault) => { expect(placeNamed(words)).toBe(fault); });
  it.each([
    'make it warmer', 'keep the stain', 'take out the stain and make it warmer', 'make her face darker', 'remove the shadow', 'add a drop shadow to the text', 'remove the spot on her nose',
    'add a stain on the table', 'the stained glass is too dark', 'remove the stains from every photo', 'remove the watermark', 'put a mark on the wall', 'brighten the photo', 'no shadows please', 'start from scratch', 'remove the scratches', 'remove the scratch on her cheek', 'make the hair on her head darker',
  ])('leaves alone: %s', (words) => { expect(placeNamed(words)).toBeNull(); });
  it('hears where the light comes from', () => {
    expect(lightSaid('The cup floats. The light comes from the left.')).toBe('left');
    expect(lightSaid('the shoe on the left has no shadow')).toBeNull();
  });

  it('seats the numbers apart and in view at any zoom', () => {
    const ring = (x: number, y: number, r: number) => Array.from({ length: 24 }, (_, i) => ({ x: x + r * Math.cos(i / 12 * Math.PI), y: y + r * Math.sin(i / 12 * Math.PI) }));
    const places = [ring(400, 300, 30), ring(440, 310, 25), ring(405, 340, 20), ring(790, 10, 40), ring(420, 320, 200), ring(415, 325, 8)], view = { width: 800, height: 600 };
    for (const zoom of [0.05, 0.25, 1, 4]) {
      const lines = places.map((line) => line.map((p) => ({ x: 400 + (p.x - 420) * zoom, y: 300 + (p.y - 320) * zoom }))), seats = seatNumbers(lines, true, view);
      const seen = seats.filter((_, i) => lines[i]!.some((p) => p.x > 0 && p.y > 0 && p.x < 800 && p.y < 600));
      seen.forEach((p, i) => {
        expect(p.x >= 12 && p.y >= 12 && p.x <= 788 && p.y <= 588).toBe(true);
        for (const q of seen.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(24);
      });
    }
  });
});
