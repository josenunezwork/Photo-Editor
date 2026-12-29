import { photoshopSupportCopy } from './photoshopCopy';

type PhotoshopModule = typeof import('./photoshop');

export class PhotoshopSupportUnavailableError extends Error {
  constructor(cause: unknown) {
    super(photoshopSupportCopy.unavailable, { cause });
    this.name = 'PhotoshopSupportUnavailableError';
  }
}

/** Keep fetch failures separate from decode errors, and never retain a rejected load. */
export function createPhotoshopLoader(importModule: () => Promise<PhotoshopModule>) {
  return async (): Promise<PhotoshopModule> => {
    try {
      const [module, { withAiMark }, { withWorkingRoom }] = await Promise.all([importModule(), import('./photoshopAiMark'), import('./photoshopRoom')]);
      if (!module) throw new TypeError('Photoshop module preload returned no module.');
      return withWorkingRoom(withAiMark(module));
    } catch (error) {
      throw new PhotoshopSupportUnavailableError(error);
    }
  };
}

export const loadPhotoshop = createPhotoshopLoader(() => import('./photoshop'));
