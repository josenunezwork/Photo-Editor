import { describe, expect, it } from 'vitest';

import { concatList, planCut, type TakeFrames } from './cut';

const take: TakeFrames = {
  dir: '/f',
  frames: [{ file: 'a', t: 10 }, { file: 'b', t: 11 }, { file: 'c', t: 14 }],
  marks: [{ label: 'start', t: 10.5 }, { label: 'run', t: 12 }, { label: 'end', t: 16 }],
};
const card = (name: string) => `/cards/${name}.png`;

describe('planCut', () => {
  it('starts on the frame already showing at the cut and holds the last one to the end', () => {
    const cut = planCut({ take }, [{ take: 'take', from: 'start', to: 'end' }], card);
    expect(cut.frames).toEqual([{ path: '/f/a', seconds: 0.5 }, { path: '/f/b', seconds: 3 }, { path: '/f/c', seconds: 2 }]);
    expect(cut.seconds).toBe(5.5);
  });

  it('puts frames that arrived out of order back in time order, so the picture stays with the captions', () => {
    const late: TakeFrames = { ...take, frames: [{ file: 'a', t: 10 }, { file: 'c', t: 14 }, { file: 'b', t: 11 }] };
    const cut = planCut({ take: late }, [{ take: 'take', from: 'start', to: 'end' }], card);
    expect(cut.frames).toEqual([{ path: '/f/a', seconds: 0.5 }, { path: '/f/b', seconds: 3 }, { path: '/f/c', seconds: 2 }]);
  });

  it('says on the caption when a stretch is sped up, and places it after what came before', () => {
    const cut = planCut({ take }, [{ card: 'title', seconds: 2 }, { take: 'take', from: 'run', to: 'end', speed: 4, caption: 'Run it' }], card);
    expect(cut.frames[0]).toEqual({ path: '/cards/title.png', seconds: 2 });
    expect(cut.captions).toEqual([{ text: 'Run it (4x)', from: 2, to: 3 }]);
  });

  it('joins one caption over neighbouring segments and reads offsets from marks', () => {
    const cut = planCut({ take }, [
      { take: 'take', from: 'start', to: 'run', caption: 'One' },
      { take: 'take', from: 'run+1', to: 'end-1', caption: 'One' },
    ], card);
    expect(cut.captions).toEqual([{ text: 'One', from: 0, to: 3.5 }]);
  });

  it('refuses an unknown mark, an unknown take and an empty stretch', () => {
    expect(() => planCut({ take }, [{ take: 'take', from: 'nope', to: 'end' }], card)).toThrow('no mark "nope"');
    expect(() => planCut({ take }, [{ take: 'other', from: 'start', to: 'end' }], card)).toThrow('No take "other"');
    expect(() => planCut({ take }, [{ take: 'take', from: 'end', to: 'start' }], card)).toThrow('is empty');
  });
});

describe('concatList', () => {
  it('escapes quotes and repeats the last file so its duration counts', () => {
    const list = concatList({ frames: [{ path: "/it's/a", seconds: 0.5 }], captions: [], seconds: 0.5 });
    expect(list).toBe("ffconcat version 1.0\nfile '/it'\\''s/a'\nduration 0.500000\nfile '/it'\\''s/a'\n");
  });
});
