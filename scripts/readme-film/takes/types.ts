import type { Segment } from '../cut';
import type { Stage } from '../stage';

export interface Take {
  readonly scheme: 'dark' | 'light';
  readonly models: boolean;
  /** The window it is filmed in, where it is not the usual one. All takes of a clip share one size. */
  readonly size?: { readonly width: number; readonly height: number };
  /** A page without the app: it needs no server. */
  readonly isPlain?: boolean;
  readonly prepare: (stage: Stage) => Promise<void>;
  readonly play: (stage: Stage) => Promise<void>;
}

export interface Still {
  readonly file: string;
  readonly models: boolean;
  readonly prepare: (stage: Stage) => Promise<void>;
}

export interface Clip {
  readonly file: string;
  /** Its last picture, for those who asked their computer for less motion. */
  readonly still?: string;
  readonly width: number;
  readonly shape?: number;
  readonly fps: number;
  readonly quality?: number;
  readonly backdrop?: boolean;
  readonly travels?: boolean;
  readonly segments: readonly Segment[];
}
