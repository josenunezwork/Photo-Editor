import { expect, it } from 'vitest';
import { inOrder } from './inOrder';

it('puts each picture where the words name it, one that they do not name in front, and each turn is a piece', () => {
  expect(inOrder('## What is asked\nA mug\n[picture 1]\nin red\n\n## You\n{"tool": "look"}\n\n## The desk\n[picture 3]\nas it is\n[picture 9]\n[picture 1]', 3)).toEqual([1, '## What is asked\nA mug', 0, 'in red', '## You\n{"tool": "look"}', '## The desk', 2, 'as it is\n[picture 9]\n[picture 1]']);
});
it('a question that grew at its end keeps all its pieces', () => {
  const short = '## What is asked\nA mug\n[picture 1]\n\n## You\nlook\n\n## The desk\nresult:\n[picture 2]', long = `${short}\n\n## You\nfinish\n\n## The desk\nNot yet.`;
  expect(inOrder(long, 2).slice(0, inOrder(short, 2).length)).toEqual(inOrder(short, 2));
});
