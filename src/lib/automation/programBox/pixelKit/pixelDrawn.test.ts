import { describe, expect, it } from 'vitest';

import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import { DRAWN, DRAWN_ALSO } from './pixelDrawn';

const { arrow, canvas, circle, gradient, line, polygon, rect } = DRAWN;

/** An even gray ground, light enough that black on it shows every share of cover. */
const ground = (width: number, height: number, value = 200): Picture => ({ width, height, left: 0, top: 0, data: Uint8ClampedArray.from(Array.from({ length: width * height }, () => [value, value, value, 255]).flat()) });
/** One channel as rows of numbers, red when none is named. */
const rows = ({ data, height, width }: Picture, channel = 0): number[][] => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => data[(y * width + x) * 4 + channel]!));
const pixel = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

describe('canvas', () => {
  it('makes a picture of one color in each form a color has, and a clear one when none is given', () => {
    expect([...canvas(2, 1, '#f00').data]).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
    expect([...canvas(1, 1, '#2f6b46').data]).toEqual([47, 107, 70, 255]);
    expect([...canvas(1, 1, [10, 20, 30, 128]).data]).toEqual([10, 20, 30, 128]);
    expect([...canvas(1, 2).data, ...canvas(1, 1, 'transparent').data]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect([canvas(3, 2).width, canvas(3, 2).height, canvas(3, 2).left, canvas(3, 2).top]).toEqual([3, 2, 0, 0]);
  });
  // A rule is asked at the middle of each pixel: of two pixels across at x = 0.25 and 0.75.
  it('asks a rule for each pixel, x and y from 0 to 1, and takes its colors with their cover', () => {
    expect([...canvas(2, 1, (x, y) => [x * 200, y * 200, 0]).data]).toEqual([50, 100, 0, 255, 150, 100, 0, 255]);
    const made = canvas(4, 2, (x) => (x < 0.5 ? '#ff0000' : [0, 0, 255, 128]));
    expect(rows(made, 0)).toEqual([[255, 255, 0, 0], [255, 255, 0, 0]]);
    expect(rows(made, 3)).toEqual([[255, 255, 128, 128], [255, 255, 128, 128]]);
    expect(pixel(canvas(2, 1, (x) => (x < 0.5 ? 'transparent' : '#fff')), 0, 0)).toEqual([0, 0, 0, 0]);
  });
  it('refuses a size that no picture has and a word that is no color', () => {
    expect(() => canvas(0, 2)).toThrow('A picture of 0 by 2 pixels is not possible: use 1 to 30000.');
    expect(() => canvas(2, 2, 'red')).toThrow("The color of canvas is no color here: \"red\". Write it as '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] with numbers from 0 to 255, or 'transparent'.");
    expect(() => canvas(2, 2, () => 7 as never)).toThrow('What the rule of canvas gave is no color here: 7.');
  });
});

describe('gradient', () => {
  // Two pixels lie a quarter and three quarters of the way: 50 and 150 of 200.
  it('runs from the first color to the last: down at 180, to the right at 90, up at 0, and through those between', () => {
    expect(rows(gradient(1, 2, ['#000000', '#c8c8c8']))).toEqual([[50], [150]]);
    expect(rows(gradient(2, 1, ['#000000', '#c8c8c8'], { angle: 90 }))).toEqual([[50, 150]]);
    expect(rows(gradient(1, 2, ['#000000', '#c8c8c8'], { angle: 0 }))).toEqual([[150], [50]]);
    expect(rows(gradient(1, 4, ['#000000', '#c8c8c8', '#000000']))).toEqual([[50], [150], [150], [50]]);
  });
  // From the middle to a corner of 3 by 3 the middles of the corner pixels lie two thirds of the way: 160 of 240.
  it('runs from the middle outward when it is radial', () => {
    const made = rows(gradient(3, 3, ['#000000', '#f0f0f0'], { radial: true }));
    expect([made[1]![1], made[0]![0], made[0]![2], made[2]![0], made[2]![2]]).toEqual([0, 160, 160, 160, 160]);
  });
  it('runs into clear without turning gray on its way', () => {
    const made = gradient(1, 4, ['#ff0000', 'transparent']);
    for (let y = 0; y < 4; y += 1) {
      const cover = 255 * (1 - (y + 0.5) / 4), [r, g, b, a] = pixel(made, 0, y);
      expect([r, g, b]).toEqual([255, 0, 0]);
      expect([Math.floor(cover), Math.ceil(cover)]).toContain(a);
    }
  });
  it('refuses one color alone, an angle for a radial one and an option it does not know', () => {
    expect(() => gradient(2, 2, ['#fff'])).toThrow('needs a list of two colors or more, from the first to the last. One color alone is canvas(width, height, color).');
    expect(() => gradient(2, 2, ['#fff', '#000'], { radial: true, angle: 90 })).toThrow('a radial one runs from the middle outward and has no angle. Leave one of the two out.');
    expect(() => gradient(2, 2, ['#fff', '#000'], { direction: 90 } as never)).toThrow('knows no direction: it takes {angle, radial}.');
  });
});

describe('rect', () => {
  it('fills a box to the pixel, however the box is written, and leaves the picture it was given as it was', () => {
    const given = ground(6, 5), filled = [[200, 200, 200, 200, 200, 200], [200, 0, 0, 0, 0, 200], [200, 0, 0, 0, 0, 200], [200, 0, 0, 0, 0, 200], [200, 200, 200, 200, 200, 200]];
    expect(rows(rect(given, [1, 1, 5, 4], { color: '#000000' }))).toEqual(filled);
    expect(rows(rect(given, { left: 1, top: 1, right: 5, bottom: 4 }, { color: '#000' }))).toEqual(filled);
    expect(rows(rect(given, { x: 1, y: 1, width: 4, height: 3 } as never, { color: [0, 0, 0] }))).toEqual(filled);
    expect(rows(given)).toEqual(rows(ground(6, 5)));
  });
  // The middle of the corner pixel lies 2.121 from the middle of its round of 2: 0.379 of it is covered, and of the next one 0.919.
  it('rounds the corners by `radius`, with half a pixel of soft rim', () => {
    expect(rows(rect(ground(6, 6, 255), [1, 1, 5, 5], { color: '#000000', radius: 2 }))).toEqual([[255, 255, 255, 255, 255, 255], [255, 158, 21, 21, 158, 255], [255, 21, 0, 0, 21, 255], [255, 21, 0, 0, 21, 255], [255, 158, 21, 21, 158, 255], [255, 255, 255, 255, 255, 255]]);
  });
  it('draws the line of a stroke inside the box, alone when no color is given, and over the color when one is', () => {
    expect(rows(rect(ground(6, 6), [1, 1, 5, 5], { stroke: { color: '#000000', width: 1 } }))).toEqual([[200, 200, 200, 200, 200, 200], [200, 0, 0, 0, 0, 200], [200, 0, 200, 200, 0, 200], [200, 0, 200, 200, 0, 200], [200, 0, 0, 0, 0, 200], [200, 200, 200, 200, 200, 200]]);
    const both = rows(rect(ground(8, 8), [1, 1, 7, 7], { color: '#ffffff', stroke: { width: 2 } }));
    expect([both[0]![0], both[1]![1], both[2]![2], both[3]![3], both[4]![4], both[6]![6], both[7]![7]]).toEqual([200, 0, 0, 255, 255, 0, 200]);
  });
  // A color that covers 128 of 255 leaves 200 × 127 / 255 = 99.6 of the ground.
  it('lays a color that covers in part over what is there, and paints on clear ground', () => {
    expect(pixel(rect(ground(2, 2), [0, 0, 1, 1], { color: [0, 0, 0, 128] }), 0, 0)).toEqual([100, 100, 100, 255]);
    const made = rect(canvas(3, 1), [1, 0, 2, 1], { color: '#2f6b46' });
    expect([pixel(made, 0, 0), pixel(made, 1, 0)]).toEqual([[0, 0, 0, 0], [47, 107, 70, 255]]);
  });
  it('refuses a box with neither color nor stroke, one outside the picture, one without a size, and options it does not know', () => {
    expect(() => rect(ground(4, 4), [0, 0, 2, 2])).toThrow("needs a color to fill it with, a stroke for its line, or both: {color: '#2f6b46'} or {stroke: {color: '#111111', width: 2}}.");
    expect(() => rect(ground(4, 4), [9, 9, 12, 12], { color: '#000' })).toThrow('This box lies outside the picture, so nothing would be drawn. The picture is 4 by 4, and places count from its own upper left corner.');
    expect(() => rect(ground(4, 4), [2, 2, 1, 1], { color: '#000' })).toThrow('this box has no size');
    expect(() => rect(ground(4, 4), 'all' as never, { color: '#000' })).toThrow('needs a box as {left, top, right, bottom} or [left, top, right, bottom], in pixels of the picture.');
    expect(() => rect(ground(4, 4), [0, 0, 2, 2], { fill: '#000' } as never)).toThrow('knows no fill: it takes {color, radius, stroke}.');
    expect(() => rect(ground(4, 4), [0, 0, 2, 2], { color: 'transparent' })).toThrow("The color of rect cannot be 'transparent', for nothing would be painted.");
    expect(() => rect(ground(4, 4), [0, 0, 2, 2], { stroke: { size: 2 } } as never)).toThrow("stroke: {color: '#111111', width: 2} knows no size: it takes {color, width}.");
  });
});

describe('circle and polygon', () => {
  // A circle of 1.2 around the middle of 3 by 3: its neighbors lie 1 away and are covered by 0.7, the corners 1.414 away by 0.286.
  it('draws a circle with a soft rim, and an oval for two radii', () => {
    expect(rows(circle(ground(3, 3), [1.5, 1.5], 1.2, { color: '#000000' }))).toEqual([[143, 60, 143], [60, 0, 60], [143, 60, 143]]);
    const oval = rows(circle(ground(12, 6), [6, 3], [6, 3], { color: '#000000' }));
    expect([oval[2]![0], oval[2]![5], oval[0]![5], oval[0]![0]]).toEqual([22, 0, 2, 200]);
    expect(oval.map((row) => [...row].reverse())).toEqual(oval);
  });
  it('draws the stroke of a circle as a ring inside it', () => {
    const ring = rows(circle(ground(11, 11), { x: 5.5, y: 5.5 } as never, 5, { stroke: { color: '#000000', width: 2 } }));
    expect([ring[5]![0], ring[5]![1], ring[5]![2], ring[5]![3], ring[5]![5]]).toEqual([100, 0, 100, 200, 200]);
  });
  // The slanting side runs through the middles of the pixels on it: they are covered by half.
  it('fills a shape of straight sides, soft where a side slants, and draws its stroke inside', () => {
    expect(rows(polygon(ground(5, 5), [[0, 0], [4, 0], [0, 4]], { color: '#000000' }))).toEqual([[0, 0, 0, 100, 200], [0, 0, 100, 200, 200], [0, 100, 200, 200, 200], [100, 200, 200, 200, 200], [200, 200, 200, 200, 200]]);
    expect(rows(polygon(ground(6, 5), [[1, 1], [5, 1], [5, 4], [1, 4]], { color: '#000000' }))).toEqual(rows(rect(ground(6, 5), [1, 1, 5, 4], { color: '#000000' })));
    expect(rows(polygon(ground(6, 6), [[1, 1], [5, 1], [5, 5], [1, 5]], { stroke: { width: 1 } }))).toEqual(rows(rect(ground(6, 6), [1, 1, 5, 5], { stroke: { width: 1 } })));
  });
  it('refuses what a circle and a shape cannot be drawn from', () => {
    expect(() => circle(ground(4, 4), [1, 1], 1, { radius: 3 } as never)).toThrow('knows no radius: it takes {color, stroke}.');
    expect(() => circle(ground(4, 4), [1] as never, 1, { color: '#000' })).toThrow('the center is a point [x, y] in pixels of the picture, not [1].');
    expect(() => circle(ground(4, 4), [1, 1], 0, { color: '#000' })).toThrow('r goes from 0.5 to 30000, not 0. It is the radius in pixels, or [rx, ry] for an oval.');
    expect(() => polygon(ground(4, 4), [[0, 0], [1, 1]], { color: '#000' })).toThrow('needs three points or more, one after the other round the shape: [[x, y], [x, y], [x, y]].');
    expect(() => polygon(ground(4, 4), Array.from({ length: 50_000 }, (_, n) => [n % 4, n % 3] as const), { color: '#000' })).toThrow('this outline has 50000 points, and it takes 20000 at most. Take some of them: points.filter((_, n) => n % 3 === 0).');
    expect(() => polygon(ground(4, 4), [[10, 10], [14, 10], [10, 14]], { color: '#000' })).toThrow('This shape lies outside the picture, so nothing would be drawn.');
  });
});

describe('line and arrow', () => {
  it('draws a line of its width, black and two pixels wide when nothing is said', () => {
    expect(rows(line(ground(5, 3), [0, 1.5], [5, 1.5], { width: 1 }))).toEqual([[200, 200, 200, 200, 200], [0, 0, 0, 0, 0], [200, 200, 200, 200, 200]]);
    expect(rows(line(ground(5, 4), [0, 2], [5, 2]))).toEqual([[200, 200, 200, 200, 200], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [200, 200, 200, 200, 200]]);
    const wide = line(ground(1000, 1000), [0, 500], [1000, 500]);
    expect([497, 498, 501, 502].map((y) => pixel(wide, 500, y)[0])).toEqual([200, 0, 0, 200]);
    expect(pixel(line(ground(5, 3), [0, 1.5], [5, 1.5], { width: 1, color: '#e2702a' }), 2, 1)).toEqual([226, 112, 42, 255]);
  });
  // The head is a triangle from the point at [8, 4] back to [4, 2] and [4, 6]. The middle of the last pixel of the row above the point lies 0.224 outside
  // of its slanting side, and is covered by 0.276.
  it('draws an arrow as a line with a head at its end', () => {
    const made = rows(arrow(ground(8, 8), [0, 4], [8, 4], { width: 2, head: 4 }));
    expect(made[3]).toEqual([0, 0, 0, 0, 0, 0, 42, 145]);
    expect(made[4]).toEqual(made[3]);
    expect(made[2]).toEqual([200, 200, 200, 200, 55, 145, 200, 200]);
    expect(made[5]).toEqual(made[2]);
    expect(made[1]).toEqual([200, 200, 200, 200, 200, 200, 200, 200]);
  });
  it('refuses a point that is none, and an arrow that points nowhere', () => {
    expect(() => line(ground(4, 4), [0, 0], [3] as never)).toThrow('to is a point [x, y] in pixels of the picture, not [3].');
    expect(() => line(ground(4, 4), [0, 0], [3, 3], { thickness: 2 } as never)).toThrow('knows no thickness: it takes {color, width}.');
    expect(() => line(ground(4, 4), [20, 20], [30, 30])).toThrow('This line lies outside the picture, so nothing would be drawn.');
    expect(() => arrow(ground(4, 4), [1, 1], [1, 1])).toThrow('from and to are the same point, so the arrow points nowhere. Give two points.');
  });
});

describe('the names of what is drawn', () => {
  it('lead every second name to a first one, and no second name is a first one', () => {
    for (const [also, first] of Object.entries(DRAWN_ALSO)) { expect(DRAWN[first]).toBeTypeOf('function'); expect(also in DRAWN).toBe(false); }
  });
});
