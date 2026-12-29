import { expect, it } from 'vitest';

import { guideLayoutLines } from './guideLayout';
import { newGuideLines } from './guides';

const size = { height: 600, width: 1000 };
const layout = { columns: 1, gutter: 0, margin: 0, rows: 1 };
const at = (lines: ReturnType<typeof guideLayoutLines>, orientation: string) => lines?.filter((line) => line.orientation === orientation).map((line) => line.position);

it('cuts the photo into equal parts on whole pixels', () => {
  const lines = guideLayoutLines(size, { ...layout, columns: 3, rows: 2 });
  expect(at(lines, 'vertical')).toEqual([333, 667]);
  expect(at(lines, 'horizontal')).toEqual([300]);
  expect(guideLayoutLines(size, layout)).toEqual([]);
});

it('marks both sides of every gutter, inside the margin', () => {
  expect(at(guideLayoutLines(size, { columns: 2, gutter: 20, margin: 40, rows: 1 }), 'vertical')).toEqual([40, 490, 510, 960]);
  expect(at(guideLayoutLines(size, { columns: 2, gutter: 20, margin: 40, rows: 1 }), 'horizontal')).toEqual([40, 560]);
});

it('says there is no room rather than crossing the lines over', () => {
  expect(guideLayoutLines(size, { ...layout, margin: 300 })).toBeNull();
  expect(guideLayoutLines(size, { ...layout, columns: 3, gutter: 500 })).toBeNull();
});

it('leaves out lines a guide already marks', () => {
  const lines = guideLayoutLines(size, { ...layout, columns: 2, rows: 2 })!;
  expect(newGuideLines(lines, [{ orientation: 'vertical', position: 500 }])).toEqual([{ orientation: 'horizontal', position: 300 }]);
});
