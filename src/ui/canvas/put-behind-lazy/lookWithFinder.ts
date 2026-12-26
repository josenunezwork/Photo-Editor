import { askForModel, type ModelQuestion } from '@/lib/shell/modelQuestion';

import type { FinderDownload, FinderUse } from './thingInPicture';

/** After Not Now the question stays away until the page is loaded again; a press then takes what the photo's colors suggest. */
let declined = false;

export interface LookOptions {
  /** Without the object finder: take what the photo's colors suggest. */
  readonly guess: boolean;
  readonly onDownload: (progress: FinderDownload) => void;
}

/**
 * Looks for a pressed thing, and asks for the finder's download where nothing was found without it. `again` is the same
 * look once more, after the person has answered. Null when it was stopped, as by the next press, or by `signal`.
 */
export async function lookWithFinder<Answer extends { readonly found: boolean; readonly finder: FinderUse }>(
  look: (options: LookOptions) => Promise<Answer | null>, again: () => void, signal: AbortSignal, over?: HTMLElement,
): Promise<Answer | null> {
  askForModel(null);
  const ask = (now: Pick<ModelQuestion, 'progress' | 'stage'>) => {
    if (!signal.aborted) askForModel({ ...now, model: 'finder', ...(over ? { over } : {}), onDownload: again, onStop: () => { declined = true; again(); } });
  };
  // A finder that is on this device already reports every byte as loaded at once: nothing is downloaded then.
  let downloads = false;
  const answer = await look({
    guess: declined,
    onDownload: (progress) => {
      downloads ||= progress.loaded < progress.total;
      if (downloads) ask({ stage: 'downloading', progress });
    },
  }).catch((error: unknown) => { askForModel(null); throw error; });
  if (!answer || signal.aborted) return null;
  askForModel(null);
  const { finder, found } = answer;
  if (!found && finder !== 'used' && finder !== 'cannot-run' && !declined) ask({ stage: finder === 'not-here' ? 'ask' : finder });
  return answer;
}
