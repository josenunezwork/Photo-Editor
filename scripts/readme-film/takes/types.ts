import type { Segment } from '../cut';
import type { Stage } from '../stage';

/** One stretch of real work, played with a real pointer and keyboard. Nothing in a take may reach a model provider. */
export interface Take {
  readonly scheme: 'dark' | 'light';
  /** Copies the on-device models into the browser first; takes that cut out, mark or find something need it. */
  readonly models: boolean;
  /** Why `all` does not film it. Its clips are then cut from the frames that are there. */
  readonly off?: string | undefined;
  /** Runs off camera and leaves the first frame ready. */
  readonly prepare: (stage: Stage) => Promise<void>;
  readonly play: (stage: Stage) => Promise<void>;
}

export interface Still {
  /** File name under docs/readme. */
  readonly file: string;
  readonly models: boolean;
  readonly prepare: (stage: Stage) => Promise<void>;
}

export interface Clip {
  /** File name under docs/readme: .webp or .mp4. */
  readonly file: string;
  /** Picture width in pixels; its height follows from the page, or from `shape` (height / width). */
  readonly width: number;
  readonly shape?: number;
  readonly fps: number;
  /** 0 to 100, for a .webp clip. */
  readonly quality?: number;
  /** The app as a window with round corners on a soft backdrop. */
  readonly backdrop?: boolean;
  /** The camera travels from window to window and from view to view. For an .mp4: in a .webp every move costs. */
  readonly travels?: boolean;
  readonly segments: readonly Segment[];
}
