import { expect, it } from 'vitest';

import { WentWhere } from './keepInProject';
import type { MadePicture } from './projectFiles';

it('promises one Undo only for one press of Keep that put pictures into the project', () => {
  const went = new WentWhere(), made = (title: string): MadePicture => ({ title, of: null, picture: () => Promise.reject(new Error('unused')) });
  went.press();
  went.picture(made('a'), { is: 'photo' });
  went.picture(made('b'), { is: 'photo' });
  expect(went.words).toContain('One Undo takes back what is in the project.');
  // Nothing new went into the project by this one.
  went.press();
  expect(went.words).toContain('One Undo');
  went.press();
  went.picture(made('c'), { is: 'photo' });
  expect(went.words).toContain('Undo takes back what is in the project, one Keep at a time.');
  expect(went.words).not.toContain('One Undo');
});
